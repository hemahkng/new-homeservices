/**
 * End-to-end: the real API against real PostgreSQL (with row-level security) and Redis.
 * Walks the full flow — browse in Tamil, book, auto-assign, vendor job with OTP, extra item, cash, ledger —
 * plus phone booking, prepaid webhook, order override approvals, org isolation, masking, feature limits and org blocking.
 */
process.env.OTP_MAX_SENDS_PER_IP_PER_HOUR = '1000';
process.env.OTP_MAX_SENDS_PER_HOUR = '50';

import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import Redis from 'ioredis';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { cashCountsAtOnce } from './helpers';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';
import { hmacSha256Hex } from '../src/core/crypto';
import { istParts, istToUtc } from '../src/core/geo';
import { env } from '../src/config';

jest.setTimeout(60000);

let app: INestApplication;
type Http = Record<'get' | 'post' | 'put' | 'patch' | 'delete', (url: string) => request.Test>;
let http: Http;
let S: Record<string, any>;
const tokens: Record<string, string> = {};
const day = (n: number) => istParts(new Date(Date.now() + n * 86400000)).ymd;
const slot = (n: number, hour: number) => istToUtc(day(n), hour).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function login(mobile: string, appKind: 'customer' | 'vendor' | 'staff'): Promise<string> {
  const sent = await http.post('/api/v1/auth/otp/send').send({ mobile }).expect(201);
  const res = await http
    .post('/api/v1/auth/otp/verify')
    .send({ mobile, code: sent.body.devCode, app: appKind, deviceId: `test-${mobile}` })
    .expect(201);
  return res.body.accessToken;
}
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

beforeAll(async () => {
  await migrate(env.databaseOwnerUrl, false);
  S = await seed(env.databaseOwnerUrl, false);
  await cashCountsAtOnce(env.databaseOwnerUrl);
  const r = new Redis(env.redisUrl);
  await r.flushdb();
  r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false }));
  await app.init();
  const srv = app.getHttpServer();
  http = { get: (u) => request(srv).get(u), post: (u) => request(srv).post(u), put: (u) => request(srv).put(u), patch: (u) => request(srv).patch(u), delete: (u) => request(srv).delete(u) };

  tokens.customer = await login(SEED.customer, 'customer');
  tokens.v0 = await login(SEED.vendors[0], 'vendor');
  tokens.v1 = await login(SEED.vendors[1], 'vendor');
  tokens.v2 = await login(SEED.vendors[2], 'vendor');
  tokens.hq = await login(SEED.hqAdmin, 'staff');
  tokens.chnAdmin = await login(SEED.chnAdmin, 'staff');
  tokens.chnExec = await login(SEED.chnExec, 'staff');
  tokens.tptAdmin = await login(SEED.tptAdmin, 'staff');
  tokens.hqFin = await login(SEED.hqFinance, 'staff');
});

afterAll(async () => {
  await app?.close();
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const photo = (orderId: string, who: string, kind: string, lat = 13.0419, lng = 80.2342) =>
  http.post(`/api/v1/vendor/jobs/${orderId}/photos`).set(as(who)).field('kind', kind).field('lat', String(lat)).field('lng', String(lng)).field('takenAt', new Date().toISOString()).attach('file', PNG, 'job.png');

/** Which vendor got the offer for this order? */
async function offerFor(orderId: string): Promise<{ who: string; offerId: string } | null> {
  for (const who of ['v0', 'v1', 'v2']) {
    const res = await http.get('/api/v1/vendor/offers').set(as(who)).expect(200);
    const o = res.body.find((x: any) => x.orderId === orderId);
    if (o) return { who, offerId: o.offerId };
  }
  return null;
}

describe('customer → vendor → money, end to end', () => {
  const st: Record<string, any> = {};

  it('rejects wrong OTP and protects routes', async () => {
    await http.post('/api/v1/auth/otp/send').send({ mobile: '9811111111' }).expect(201);
    const bad = await http.post('/api/v1/auth/otp/verify').send({ mobile: '9811111111', code: '000000', app: 'customer', deviceId: 'x' });
    expect([401]).toContain(bad.status);
    expect(bad.body.code).toBe('OTP_WRONG');
    await http.get('/api/v1/orders').expect(401);
    // a vendor token cannot use customer routes
    await http.get('/api/v1/orders').set(as('v0')).expect(403);
  });

  it('browses the catalog in Tamil with the Chennai local price', async () => {
    const where = await http.get(`/api/v1/serviceability?lat=${SEED.chennai.lat}&lng=${SEED.chennai.lng}`).expect(200);
    expect(where.body).toMatchObject({ served: true, orgCode: 'CHN', defaultLang: 'ta' });
    const cats = await http.get(`/api/v1/catalog/categories?orgId=${S.orgs.CHN}&lang=ta`).expect(200);
    expect(cats.body.map((c: any) => c.name)).toContain('மின்சார வேலை');
    const svc = await http.get(`/api/v1/catalog/services/${S.catalog.fanInstall.id}?orgId=${S.orgs.CHN}&lang=ta`).expect(200);
    const ceiling = svc.body.variants.find((v: any) => v.code === 'ceiling-fan-install');
    expect(ceiling).toMatchObject({ name: 'சீலிங் ஃபேன்', pricePaise: 22900 });
    // Tirupati switched exhaust fans off: hidden there
    const tpt = await http.get(`/api/v1/catalog/services/${S.catalog.fanInstall.id}?orgId=${S.orgs.TPT}&lang=te`).expect(200);
    expect(tpt.body.variants.map((v: any) => v.code)).not.toContain('exhaust-fan-install');
  });

  it('quotes, shows slots and books (pay after service)', async () => {
    const addr = await http
      .post('/api/v1/addresses')
      .set(as('customer'))
      .send({ line1: '12, 3rd Street', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.0418, lng: 80.2341 })
      .expect(201);
    expect(addr.body.serviceability.orgCode).toBe('CHN');
    st.addressId = addr.body.id;

    const q = await http
      .post('/api/v1/quotes')
      .set(as('customer'))
      .send({ addressId: st.addressId, items: [{ variantId: S.catalog.fanInstall.variants['ceiling-fan-install'], qty: 2 }] })
      .expect(201);
    expect(q.body.totalPaise).toBe(45800);

    const slots = await http.get(`/api/v1/slots?addressId=${st.addressId}&serviceIds=${S.catalog.fanInstall.id}&date=${day(1)}`).set(as('customer')).expect(200);
    expect(slots.body.filter((x: any) => x.available).length).toBeGreaterThan(0);

    const res = await http
      .post('/api/v1/orders')
      .set(as('customer'))
      .send({ quoteId: q.body.quoteId, addressId: st.addressId, slotStart: slot(1, 10), paymentMode: 'PAY_AFTER' })
      .expect(201);
    expect(res.body.order.status).toBe('BOOKED');
    expect(res.body.order.orderNo).toMatch(/^CHN-\d{4}-000001$/);
    expect(res.body.order.startOtp).toMatch(/^\d{4}$/);
    st.orderId = res.body.order.id;
    st.otp = res.body.order.startOtp;

    // the same quote cannot be used twice
    const again = await http.post('/api/v1/orders').set(as('customer')).send({ quoteId: q.body.quoteId, addressId: st.addressId, slotStart: slot(1, 12), paymentMode: 'PAY_AFTER' });
    expect(again.body.code).toBe('QUOTE_USED');
  });

  it('offers the job to one vendor, who accepts; the customer sees the vendor', async () => {
    const offer = await offerFor(st.orderId);
    expect(offer).not.toBeNull();
    st.vendor = offer!.who;
    const offers = await http.get('/api/v1/vendor/offers').set(as(st.vendor)).expect(200);
    const mine = offers.body.find((x: any) => x.orderId === st.orderId);
    expect(mine.area).toEqual({ area: 'T Nagar', city: 'Chennai', pincode: '600017' }); // no street before accepting
    expect(mine.earningsPaise).toBe(45800 - 9160);

    await http.post(`/api/v1/vendor/offers/${offer!.offerId}/accept`).set(as(st.vendor)).expect(201);
    const view = await http.get(`/api/v1/orders/${st.orderId}`).set(as('customer')).expect(200);
    expect(view.body.status).toBe('ASSIGNED');
    expect(view.body.vendor.name).toBeTruthy();
    expect(view.body.vendor.mobile).toBeUndefined(); // customers never get the vendor's number

    const job = await http.get(`/api/v1/vendor/jobs/${st.orderId}`).set(as(st.vendor)).expect(200);
    expect(job.body.address.line1).toBe('12, 3rd Street');
    expect(job.body.startOtp).toBeUndefined(); // vendor never sees the start code
  });

  it('runs the job: GPS arrival check, OTP start, extra item approval, completion', async () => {
    const v = as(st.vendor);
    await http.post(`/api/v1/vendor/jobs/${st.orderId}/on-the-way`).set(v).expect(201);
    expect((await http.post(`/api/v1/vendor/jobs/${st.orderId}/location`).set(v).send({ lat: 13.05, lng: 80.24 })).body.tracking).toBe(true);
    expect((await http.get(`/api/v1/orders/${st.orderId}`).set(as('customer'))).body.vendorLocation).toMatchObject({ lat: 13.05, lng: 80.24 });
    const far = await http.post(`/api/v1/vendor/jobs/${st.orderId}/arrived`).set(v).send({ lat: 13.06, lng: 80.25 });
    expect(far.body.code).toBe('TOO_FAR');
    await http.post(`/api/v1/vendor/jobs/${st.orderId}/arrived`).set(v).send({ lat: 13.0419, lng: 80.2342 }).expect(201);
    const wrong = await http.post(`/api/v1/vendor/jobs/${st.orderId}/start`).set(v).send({ otp: st.otp === '0000' ? '1111' : '0000' });
    expect(wrong.body.code).toBe('OTP_WRONG');
    await http.post(`/api/v1/vendor/jobs/${st.orderId}/start`).set(v).send({ otp: st.otp }).expect(201);

    const withExtra = await http
      .post(`/api/v1/vendor/jobs/${st.orderId}/extra-items`)
      .set(v)
      .send({ variantId: S.catalog.fanRepair.variants['regulator-replace'], qty: 1 })
      .expect(201);
    const extra = withExtra.body.items.find((i: any) => i.isExtra);
    expect(extra.state).toBe('WAITING_APPROVAL');
    expect(withExtra.body.totalPaise).toBe(45800); // not charged until approved

    const blocked = await http.post(`/api/v1/vendor/jobs/${st.orderId}/complete`).set(v);
    expect(blocked.body.code).toBe('EXTRA_PENDING');

    const approved = await http.post(`/api/v1/orders/${st.orderId}/extra-items/${extra.id}/decision`).set(as('customer')).send({ approve: true }).expect(201);
    expect(approved.body.totalPaise).toBe(60700);
    const early = await http.post(`/api/v1/vendor/jobs/${st.orderId}/complete`).set(v);
    expect(early.body).toMatchObject({ code: 'PHOTOS_MISSING', details: ['BEFORE', 'AFTER'] });
    const far2 = await photo(st.orderId, st.vendor, 'BEFORE', 13.06, 80.25);
    expect(far2.body.code).toBe('TOO_FAR');
    expect((await photo(st.orderId, st.vendor, 'BEFORE')).status).toBe(201);
    const after = await photo(st.orderId, st.vendor, 'AFTER');
    expect(after.body.photos).toEqual({ BEFORE: 1, PROGRESS: 0, AFTER: 1 });
    await http.post(`/api/v1/vendor/jobs/${st.orderId}/complete`).set(v).expect(201);
    const shots = await http.get(`/api/v1/staff/orders/${st.orderId}/photos`).set(as('chnExec')).expect(200);
    expect(shots.body).toHaveLength(2);
    const file = await http.get(`/api/v1/staff/order-photos/${shots.body[0].id}/file`).set(as('chnExec')).expect(200);
    expect(file.headers['content-type']).toContain('image/png');
    expect(Buffer.from(file.body).equals(PNG)).toBe(true);
    await http.get(`/api/v1/staff/order-photos/${shots.body[0].id}/file`).set(as('tptAdmin')).expect(404);
  });

  it('collects cash and posts balanced ledger entries with HQ’s 30% share', async () => {
    const v = as(st.vendor);
    const wrong = await http.post(`/api/v1/vendor/jobs/${st.orderId}/collect`).set(v).send({ amountPaise: 50000, method: 'CASH' });
    expect(wrong.body.code).toBe('AMOUNT_MISMATCH');
    const paid = await http.post(`/api/v1/vendor/jobs/${st.orderId}/collect`).set(v).send({ amountPaise: 60700, method: 'CASH' }).expect(201);
    expect(paid.body.status).toBe('PAID');

    const b = await http.get(`/api/v1/staff/finance/balances?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200);
    // commission 20% of 607.00 = 121.40; HQ share 30% of that = 36.42; vendor earns 485.60 but holds 607.00 cash
    expect(b.body).toMatchObject({ vendorPayablePaise: 48560, vendorCashHeldPaise: 60700, hqPayablePaise: 3642, orgCommissionPaise: 12140 - 3642, unearnedAdvancesPaise: 0 });
  });

  it('masks phone numbers for staff; full number only through an audited reveal by an admin', async () => {
    const exec = await http.get(`/api/v1/staff/orders/${st.orderId}`).set(as('chnExec')).expect(200);
    expect(exec.body.customer.mobile).toBe('98XXX XX001');
    const admin = await http.get(`/api/v1/staff/orders/${st.orderId}`).set(as('chnAdmin')).expect(200);
    expect(admin.body.customer.mobile).toBe('98XXX XX001');

    await http.post('/api/v1/staff/pii/reveal').set(as('chnExec')).send({ userId: S.customer, field: 'mobile', orgId: S.orgs.CHN, reason: 'call back' }).expect(403);
    const rev = await http.post('/api/v1/staff/pii/reveal').set(as('chnAdmin')).send({ userId: S.customer, field: 'mobile', orgId: S.orgs.CHN, reason: 'Customer asked for a call back' }).expect(201);
    expect(rev.body.value).toBe(SEED.customer);
    // Tirupati admin cannot reveal a Chennai customer
    await http.post('/api/v1/staff/pii/reveal').set(as('tptAdmin')).send({ userId: S.customer, field: 'mobile', orgId: S.orgs.CHN, reason: 'x x x' }).expect(403);
  });

  it('keeps orgs apart: Tirupati staff cannot see Chennai orders, even in the database', async () => {
    await http.get(`/api/v1/staff/orders/${st.orderId}`).set(as('tptAdmin')).expect(404);
    const list = await http.get('/api/v1/staff/orders').set(as('tptAdmin')).expect(200);
    expect(list.body.find((o: any) => o.id === st.orderId)).toBeUndefined();
    const hq = await http.get('/api/v1/staff/orders').set(as('hq')).expect(200);
    expect(hq.body.find((o: any) => o.id === st.orderId)).toBeDefined();

    // Row-level security, straight in PostgreSQL as the application role
    const pg = new Client({ connectionString: env.databaseUrl });
    await pg.connect();
    await pg.query('BEGIN');
    await pg.query(`select set_config('app.org_ids', $1, true)`, [S.orgs.TPT]);
    const leak = await pg.query('select count(*)::int as n from orders where id = $1', [st.orderId]);
    await pg.query(`select set_config('app.org_ids', '', true)`);
    const none = await pg.query('select count(*)::int as n from orders');
    await pg.query('ROLLBACK');
    await pg.end();
    expect(leak.rows[0].n).toBe(0);
    expect(none.rows[0].n).toBe(0);
  });

  it('order override: executive requests, org admin approves; earnings already posted → refund due', async () => {
    const req = await http
      .post(`/api/v1/staff/orders/${st.orderId}/overrides`)
      .set(as('chnExec'))
      .send({ changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 5000 }], reasonCode: 'GOODWILL', note: 'Vendor was 30 minutes late', fundedBy: 'ORG' })
      .expect(201);
    expect(req.body.status).toBe('PENDING_APPROVAL');
    await http.post(`/api/v1/staff/order-overrides/${req.body.overrideId}/decision`).set(as('chnExec')).send({ approve: true }).expect(403);
    const ok = await http.post(`/api/v1/staff/order-overrides/${req.body.overrideId}/decision`).set(as('chnAdmin')).send({ approve: true }).expect(201);
    expect(ok.body).toMatchObject({ status: 'APPLIED', newTotalPaise: 55700 });

    const b = await http.get(`/api/v1/staff/finance/balances?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200);
    // ORG-funded: vendor keeps ₹485.60; commission 71.40; HQ 30% → 21.42; ₹50 refund due to the customer
    expect(b.body).toMatchObject({ vendorPayablePaise: 48560, refundsDuePaise: 5000, hqPayablePaise: 2142, orgCommissionPaise: 7140 - 2142 });
  });

  it('org admin above the 20% limit needs HQ; HQ can approve', async () => {
    const big = await http
      .post(`/api/v1/staff/orders/${st.orderId}/overrides`)
      .set(as('chnAdmin'))
      .send({ changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 30000 }], reasonCode: 'DISPUTE_SETTLEMENT', note: 'Fan wobbles after installation', fundedBy: 'SHARED' })
      .expect(201);
    expect(big.body.status).toBe('PENDING_APPROVAL');
    const no = await http.post(`/api/v1/staff/order-overrides/${big.body.overrideId}/decision`).set(as('chnAdmin')).send({ approve: true });
    expect(no.body.code).toBe('NEEDS_HQ');
    const yes = await http.post(`/api/v1/staff/order-overrides/${big.body.overrideId}/decision`).set(as('hq')).send({ approve: true }).expect(201);
    expect(yes.body.newTotalPaise).toBe(30700);
    // only HQ may touch commission
    const items = (await http.get(`/api/v1/staff/orders/${st.orderId}`).set(as('chnAdmin'))).body.items;
    const c = await http
      .post(`/api/v1/staff/orders/${st.orderId}/overrides`)
      .set(as('chnAdmin'))
      .send({ changes: [{ action: 'SET_COMMISSION', itemId: items[0].id, commissionPct: 10 }], reasonCode: 'OTHER', note: 'test', fundedBy: 'ORG' });
    expect(c.body.code).toBe('HQ_ONLY');
  });
});

describe('phone booking, prepaid webhook, feature limits, org blocking, assignment fallback', () => {
  const st: Record<string, any> = {};

  it('"Call me back" lead → executive converts and assigns a chosen vendor in one step', async () => {
    const lead = await http.post('/api/v1/leads/call-me-back').send({ mobile: '9876543210', name: 'Ravi', lang: 'ta', lat: 13.05, lng: 80.24, context: { screen: 'fan-repair' } }).expect(201);
    const leads = await http.get('/api/v1/staff/leads?status=NEW').set(as('chnExec')).expect(200);
    expect(leads.body.find((l: any) => l.id === lead.body.leadId).mobile).toBe('98XXX XX210');

    const cands = S.vendors[1].membershipId as string; // the executive picks Selvam from the vendor finder
    const res = await http
      .post(`/api/v1/staff/leads/${lead.body.leadId}/convert`)
      .set(as('chnExec'))
      .send({
        name: 'Ravi',
        address: { line1: '5, Lake View Road', area: 'West Mambalam', city: 'Chennai', pincode: '600033', lat: 13.04, lng: 80.22 },
        items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }],
        slotStart: slot(2, 10),
        membershipId: cands,
      })
      .expect(201);
    expect(res.body).toMatchObject({ status: 'ASSIGNED', channel: 'PHONE' });
    expect(res.body.vendor.membershipId).toBe(cands);
    st.phoneOrder = res.body.id;

    const list = await http.get(`/api/v1/staff/orders/${st.phoneOrder}/candidates`).set(as('chnExec')).expect(200);
    expect(Array.isArray(list.body)).toBe(true);
  });

  it('prepaid booking waits for the org’s payment webhook; bad signatures and repeats are rejected', async () => {
    const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId: (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id, items: [{ variantId: S.catalog.switchSvc.variants['switch-replace'], qty: 3 }] }).expect(201);
    const res = await http
      .post('/api/v1/orders')
      .set(as('customer'))
      .send({ quoteId: q.body.quoteId, addressId: (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id, slotStart: slot(2, 14), paymentMode: 'ONLINE_PREPAID' })
      .expect(201);
    expect(res.body.order.status).toBe('PENDING_PAYMENT');
    expect(res.body.payment).toMatchObject({ provider: 'RAZORPAY', keyId: 'rzp_test_CHN', amountPaise: 23700 });

    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_test_1', amount: 23700, status: 'captured', notes: { order_id: res.body.order.id } } } } });
    await http.post('/api/v1/payments/webhook/CHN').set('content-type', 'application/json').set('x-razorpay-signature', 'bad').send(body).expect(401);
    // Tirupati's secret must not work for a Chennai webhook
    await http.post('/api/v1/payments/webhook/CHN').set('content-type', 'application/json').set('x-razorpay-signature', hmacSha256Hex(SEED.webhookSecrets.TPT, body)).send(body).expect(401);
    const sig = hmacSha256Hex(SEED.webhookSecrets.CHN, body);
    const ok = await http.post('/api/v1/payments/webhook/CHN').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(body).expect(201);
    expect(ok.body.duplicate).toBe(false);
    const dup = await http.post('/api/v1/payments/webhook/CHN').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(body).expect(201);
    expect(dup.body.duplicate).toBe(true);
    const view = await http.get(`/api/v1/orders/${res.body.order.id}`).set(as('customer')).expect(200);
    expect(['BOOKED', 'ASSIGNED']).toContain(view.body.status);
    expect(view.body.paidPaise).toBe(23700);
  });

  it('feature switches: org admin only within HQ limits; HQ can change anything', async () => {
    const out = await http.put('/api/v1/staff/features/NO_SHOW').set(as('chnAdmin')).send({ orgId: S.orgs.CHN, config: { feePaise: 20000 } });
    expect(out.body.code).toBe('OUT_OF_LIMIT');
    const ok = await http.put('/api/v1/staff/features/NO_SHOW').set(as('chnAdmin')).send({ orgId: S.orgs.CHN, config: { feePaise: 12000 } }).expect(200);
    expect(ok.body.config.feePaise).toBe(12000);
    const off = await http.put('/api/v1/staff/features/NO_SHOW').set(as('chnAdmin')).send({ orgId: S.orgs.CHN, enabled: false });
    expect(off.body.code).toBe('FEATURE_LOCKED');
    const locked = await http.put('/api/v1/staff/features/NO_SHOW').set(as('chnAdmin')).send({ orgId: S.orgs.CHN, config: { waitMinutes: 5 } });
    expect(locked.body.code).toBe('FEATURE_LOCKED');
    // another org's settings are out of reach
    await http.put('/api/v1/staff/features/NO_SHOW').set(as('tptAdmin')).send({ orgId: S.orgs.CHN, config: { feePaise: 12000 } }).expect(403);
    const cfg = await http.get(`/api/v1/config?orgId=${S.orgs.PTR}`).expect(200);
    expect(cfg.body.features.NO_SHOW.enabled).toBe(false); // Puttur override
    expect(cfg.body.features.CASH_PAYMENT.enabled).toBe(true);
  });

  it('auto-assignment falls back to executives when vendors reject or time out', async () => {
    // Too short for anyone to answer: refused, so assignment cannot be broken from the settings page
    expect((await http.put('/api/v1/staff/features/ASSIGNMENT').set(as('hq')).send({ orgId: S.orgs.CHN, config: { acceptSeconds: 2 } })).body.code).toBe('OUT_OF_LIMIT');
    await http.put('/api/v1/staff/features/ASSIGNMENT').set(as('hq')).send({ orgId: S.orgs.CHN, config: { acceptSeconds: 15, maxOffers: 2 } }).expect(200);
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: S.catalog.fanRepair.variants['regulator-replace'], qty: 1 }] }).expect(201);
    const res = await http.post('/api/v1/orders').set(as('customer')).send({ quoteId: q.body.quoteId, addressId, slotStart: slot(3, 16), paymentMode: 'PAY_AFTER' }).expect(201);
    const id = res.body.order.id;
    const first = await offerFor(id);
    await http.post(`/api/v1/vendor/offers/${first!.offerId}/reject`).set(as(first!.who)).expect(201);
    const second = await offerFor(id);
    expect(second!.who).not.toBe(first!.who);
    await sleep(17000); // second offer times out → max offers reached
    const v = await http.get(`/api/v1/staff/orders/${id}`).set(as('chnExec')).expect(200);
    expect(v.body.status).toBe('ESCALATED');
    expect(v.body.timeline.at(-1).note).toBe('No vendor accepted in time');
    const late = await http.post(`/api/v1/vendor/offers/${second!.offerId}/accept`).set(as(second!.who));
    expect(late.body.code).toBe('OFFER_EXPIRED');
  }, 40000);

  it('catalog tree: one call, everyday search words, same prices as the quote; areas in the user’s language', async () => {
    const tree = await http.get(`/api/v1/catalog/tree?orgId=${S.orgs.CHN}&lang=kn`).expect(200);
    const services = tree.body.flatMap((c: any) => c.subcategories.flatMap((s: any) => s.services));
    const repair = services.find((s: any) => s.code === 'fan-repair');
    expect(repair.name).toBe('ಫ್ಯಾನ್ ರಿಪೇರಿ');
    expect(repair.search).toContain('fan odala');
    const install = services.find((s: any) => s.code === 'fan-installation');
    expect(install.variants.find((v: any) => v.code === 'ceiling-fan-install').pricePaise).toBe(22900);
    const areas = await http.get('/api/v1/areas?lang=hi').expect(200);
    expect(areas.body).toContainEqual(expect.objectContaining({ name: 'चेन्नई', nameEn: 'Chennai' }));
  });

  it('one vendor cannot hold two jobs at the same time, even with two open offers', async () => {
    await http.put('/api/v1/staff/features/ASSIGNMENT').set(as('hq')).send({ orgId: S.orgs.CHN, config: { mode: 'BROADCAST', acceptSeconds: 30 } }).expect(200);
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const ids: string[] = [];
    for (let k = 0; k < 2; k++) {
      const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: S.catalog.fanRepair.variants['regulator-replace'], qty: 1 }] }).expect(201);
      const r = await http.post('/api/v1/orders').set(as('customer')).send({ quoteId: q.body.quoteId, addressId, slotStart: slot(4, 10), paymentMode: 'PAY_AFTER' }).expect(201);
      ids.push(r.body.order.id);
    }
    const offers = (await http.get('/api/v1/vendor/offers').set(as('v0'))).body.filter((o: any) => ids.includes(o.orderId));
    expect(offers).toHaveLength(2);
    await http.post(`/api/v1/vendor/offers/${offers[0].offerId}/accept`).set(as('v0')).expect(201);
    const second = await http.post(`/api/v1/vendor/offers/${offers[1].offerId}/accept`).set(as('v0'));
    expect(second.body.code).toBe('TIME_CLASH');
  });

  it('paying online: only the owner, only what is due, and never twice', async () => {
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: S.catalog.switchSvc.variants['switch-replace'], qty: 1 }] }).expect(201);
    const r = await http.post('/api/v1/orders').set(as('customer')).send({ quoteId: q.body.quoteId, addressId, slotStart: slot(5, 10), paymentMode: 'ONLINE_PREPAID' }).expect(201);
    const id = r.body.order.id;
    const other = await login('9822222222', 'customer');
    await http.post(`/api/v1/orders/${id}/pay`).set({ Authorization: `Bearer ${other}` }).expect(404);
    await http.post(`/api/v1/orders/${id}/test-pay`).set({ Authorization: `Bearer ${other}` }).expect(404);
    const p = await http.post(`/api/v1/orders/${id}/pay`).set(as('customer')).expect(201);
    expect(p.body).toMatchObject({ amountPaise: 7900, test: true });
    await http.post(`/api/v1/orders/${id}/test-pay`).set(as('customer')).expect(201);
    const again = await http.post(`/api/v1/orders/${id}/pay`).set(as('customer'));
    expect(again.body.code).toBe('NOTHING_TO_PAY');
  });

  it('a new vendor registers, sends papers, is corrected, and is approved', async () => {
    tokens.nv = await login('9133333333', 'vendor');
    const svc = [S.catalog.tapSvc.id];
    await http.get('/api/v1/vendor/schedule').set(as('nv')).expect(409); // nothing to see before registering
    const reg = await http.post('/api/v1/vendor/register').set(as('nv')).send({ name: 'Bala T', orgId: S.orgs.CHN, baseLat: 13.05, baseLng: 80.24, radiusKm: 10, serviceIds: svc }).expect(201);
    expect(reg.body).toMatchObject({ kycStatus: 'PENDING', membership: { status: 'PENDING' }, missing: ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS', 'AADHAAR_LAST4', 'PAYOUT'] });
    tokens.nv = await login('9133333333', 'vendor'); // the token now carries the branch
    const doc = (type: string, body: Buffer = PNG) => {
      const r = http.post('/api/v1/vendor/documents').set(as('nv')).field('type', type);
      if (type === 'AADHAAR') r.field('aadhaarLast4', '4321');
      return r.attach('file', body, 'x.png');
    };
    expect((await doc('PAN', Buffer.from('<script>not a photo</script>'))).body.code).toBe('BAD_FILE');
    for (const d of ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS']) expect((await doc(d)).status).toBe(201);
    expect((await http.post('/api/v1/vendor/submit').set(as('nv')).send({ termsVersion: reg.body.termsVersion })).body).toMatchObject({ code: 'PAPERS_MISSING', details: ['PAYOUT'] });
    expect((await http.put('/api/v1/vendor/payout').set(as('nv')).send({ kind: 'BANK', holder: 'Bala T', account: '123456789012', ifsc: 'WRONG' })).body.code).toBe('BAD_BANK');
    const pay = await http.put('/api/v1/vendor/payout').set(as('nv')).send({ kind: 'BANK', holder: 'Bala T', account: '123456789012', ifsc: 'SBIN0001234' }).expect(200);
    expect(pay.body.payout.hint).toBe('XXXX9012');
    await http.post('/api/v1/vendor/submit').set(as('nv')).send({ termsVersion: reg.body.termsVersion }).expect(201);

    const mid = reg.body.membership.id;
    const queue = await http.get('/api/v1/staff/vendors?kycStatus=SUBMITTED').set(as('chnAdmin')).expect(200);
    expect(queue.body).toEqual([expect.objectContaining({ membershipId: mid, mobile: '91XXX XX333' })]);
    await http.get(`/api/v1/staff/vendors/${mid}`).set(as('tptAdmin')).expect(404);
    await http.post(`/api/v1/staff/vendors/${mid}/decision`).set(as('chnExec')).send({ approve: true }).expect(403);
    const view = await http.get(`/api/v1/staff/vendors/${mid}`).set(as('chnAdmin')).expect(200);
    const pan = view.body.documents.find((d: any) => d.type === 'PAN');
    await http.get(`/api/v1/staff/vendor-documents/${pan.id}/file`).set(as('chnExec')).expect(403);
    await http.get(`/api/v1/staff/vendor-documents/${pan.id}/file`).set(as('chnAdmin')).expect(200);
    await http.post(`/api/v1/staff/vendors/${mid}/decision`).set(as('chnAdmin')).send({ approve: false, reason: 'PAN photo is not clear', rejectDocumentIds: [pan.id] }).expect(201);
    const back = await http.get('/api/v1/vendor/me').set(as('nv')).expect(200);
    expect(back.body).toMatchObject({ kycStatus: 'CHANGES_NEEDED', missing: ['PAN'] });
    await http.post(`/api/v1/staff/vendors/${mid}/decision`).set(as('chnAdmin')).send({ approve: true }).expect(409);
    await doc('PAN');
    await http.post('/api/v1/vendor/submit').set(as('nv')).send({ termsVersion: reg.body.termsVersion }).expect(201);
    await http.post(`/api/v1/staff/vendors/${mid}/decision`).set(as('chnAdmin')).send({ approve: true }).expect(201);
    expect((await http.get('/api/v1/vendor/me').set(as('nv'))).body).toMatchObject({ kycStatus: 'APPROVED', membership: { status: 'ACTIVE' }, skills: [{ approved: true }] });
  });

  it('leave gives booked jobs to someone else only after the vendor confirms; earnings come from the ledger', async () => {
    const mine = (await http.get('/api/v1/vendor/jobs?status=ASSIGNED').set(as('v0'))).body;
    expect(mine.length).toBeGreaterThan(0);
    const date = istParts(new Date(mine[0].slotStart)).ymd;
    const ask = await http.post('/api/v1/vendor/leaves').set(as('v0')).send({ from: date, to: date });
    expect(ask.body).toMatchObject({ code: 'JOBS_ON_LEAVE', details: { jobs: 1 } });
    const ok = await http.post('/api/v1/vendor/leaves').set(as('v0')).send({ from: date, to: date, giveUpJobs: true }).expect(201);
    expect(ok.body.leaves[0]).toMatchObject({ from: date, to: date, emergency: true });
    await http.get(`/api/v1/vendor/jobs/${mine[0].id}`).set(as('v0')).expect(404);
    const after = await http.get(`/api/v1/staff/orders/${mine[0].id}`).set(as('chnExec')).expect(200);
    expect(['BOOKED', 'ASSIGNED', 'ESCALATED']).toContain(after.body.status);
    expect(after.body.vendor).toBeNull();
    await http.delete(`/api/v1/vendor/leaves/${ok.body.leaves[0].id}`).set(as('v1')).expect(404);
    await http.delete(`/api/v1/vendor/leaves/${ok.body.leaves[0].id}`).set(as('v0')).expect(200);

    const all = await Promise.all(['v0', 'v1', 'v2'].map(async (w) => (await http.get('/api/v1/vendor/earnings').set(as(w)).expect(200)).body));
    const e = all.find((x) => x.jobs.length)!;
    expect(e.balancePaise).toBe(e.earnedPaise - e.cashHeldPaise);
    expect(e.cashHeldPaise).toBe(60700);
    expect(e.today.jobs).toBe(1);
  });

  it('staff panel: dashboard, prices, approvals and staff stay inside the caller’s own branch', async () => {
    const d = await http.get('/api/v1/staff/dashboard').set(as('chnExec')).expect(200);
    expect(d.body.money).toBeNull(); // executives do not see money
    const da = await http.get('/api/v1/staff/dashboard').set(as('chnAdmin')).expect(200);
    expect(da.body.money.jobs).toBeGreaterThan(0);
    const tpt = await http.get('/api/v1/staff/dashboard').set(as('hq')).set('x-org-id', S.orgs.TPT).expect(200);
    expect(tpt.body.money.jobs).toBe(0);

    const v = S.catalog.fanInstall.variants['wall-fan-install'];
    await http.get(`/api/v1/staff/prices?orgId=${S.orgs.CHN}`).set(as('chnExec')).expect(403);
    await http.put(`/api/v1/staff/prices/${v}`).set(as('tptAdmin')).send({ orgId: S.orgs.CHN, pricePaise: 19900, active: true }).expect(403);
    expect((await http.put(`/api/v1/staff/prices/${v}`).set(as('chnAdmin')).send({ orgId: S.orgs.CHN, pricePaise: 99900, active: true })).body.code).toBe('OUT_OF_LIMIT');
    await http.put(`/api/v1/staff/prices/${v}`).set(as('chnAdmin')).send({ orgId: S.orgs.CHN, pricePaise: 21000, active: true }).expect(200);
    const svc = await http.get(`/api/v1/catalog/services/${S.catalog.fanInstall.id}?orgId=${S.orgs.CHN}&lang=en`);
    expect(svc.body.variants.find((x: any) => x.id === v).pricePaise).toBe(21000);

    expect((await http.put('/api/v1/staff/features/NO_SHOW').set(as('hq')).send({ orgId: S.orgs.CHN, config: { waitMinutes: 'ten' } })).body.code).toBe('WRONG_TYPE');
    await http.get(`/api/v1/staff/features?orgId=${S.orgs.CHN}`).set(as('tptAdmin')).expect(403);

    // staff accounts
    await http.post('/api/v1/staff/users').set(as('chnAdmin')).send({ name: 'Too High', mobile: '9000000099', roleKey: 'ORG_ADMIN', orgId: S.orgs.CHN }).expect(403);
    await http.post('/api/v1/staff/users').set(as('chnAdmin')).send({ name: 'Other Branch', mobile: '9000000099', roleKey: 'ORG_EXECUTIVE', orgId: S.orgs.TPT }).expect(403);
    await http.post('/api/v1/staff/users').set(as('chnAdmin')).send({ name: 'Head Office', mobile: '9000000099', roleKey: 'HQ_OPS' }).expect(403);
    expect((await http.post('/api/v1/staff/users').set(as('chnAdmin')).send({ name: 'Is Vendor', mobile: SEED.vendors[0], roleKey: 'ORG_EXECUTIVE', orgId: S.orgs.CHN })).body.code).toBe('NUMBER_IN_USE');
    const added = await http.post('/api/v1/staff/users').set(as('chnAdmin')).send({ name: 'Divya', mobile: '9000000099', roleKey: 'ORG_EXECUTIVE', orgId: S.orgs.CHN }).expect(201);
    tokens.divya = await login('9000000099', 'staff');
    await http.get('/api/v1/staff/orders').set(as('divya')).expect(200);
    await http.delete(`/api/v1/staff/users/${added.body.id}`).set(as('tptAdmin')).expect(403);
    await http.delete(`/api/v1/staff/users/${added.body.id}`).set(as('chnAdmin')).expect(200);
    await http.get('/api/v1/staff/orders').set(as('divya')).expect(401);

    const act = await http.get('/api/v1/staff/activity').set(as('chnAdmin')).expect(200);
    expect(act.body.map((a: any) => a.action)).toEqual(expect.arrayContaining(['STAFF_REMOVED', 'PRICE_CHANGED', 'PII_VIEWED']));
    expect(new Set(act.body.map((a: any) => a.org))).toEqual(new Set(['CHN']));
    await http.get('/api/v1/staff/activity').set(as('chnExec')).expect(403);
  });

  it('phone booking helpers and lead numbers', async () => {
    const q = `lat=13.04&lng=80.22&serviceIds=${S.catalog.fanRepair.id}`;
    const s = await http.get(`/api/v1/staff/slots?${q}&date=${day(6)}`).set(as('chnExec')).expect(200);
    const free = s.body.slots.find((x: any) => x.vendors > 0);
    const vs = await http.get(`/api/v1/staff/available-vendors?${q}&slotStart=${free.start}`).set(as('chnExec')).expect(200);
    expect(vs.body).toHaveLength(free.vendors);
    await http.get(`/api/v1/staff/slots?${q}&date=${day(6)}`).set(as('tptAdmin')).expect(403);
    const lead = (await http.get('/api/v1/staff/leads').set(as('chnAdmin'))).body[0];
    await http.post(`/api/v1/staff/leads/${lead.id}/reveal`).set(as('chnExec')).send({ reason: 'call back' }).expect(403);
    expect((await http.post(`/api/v1/staff/leads/${lead.id}/reveal`).set(as('chnAdmin')).send({ reason: 'call back' }).expect(201)).body.value).toMatch(/^\d{10}$/);
  });

  it('HQ opens a new branch: draft, then live only with a payment account and an admin', async () => {
    const b = { code: 'VLR', name: 'Vellore', localName: 'வேலூர்', type: 'FRANCHISE', lang: 'ta', shareModel: 'COMMISSION_SHARE', sharePct: 25, pincodes: ['632001'], lat: 12.9165, lng: 79.1325, radiusKm: 8 };
    await http.post('/api/v1/staff/branches').set(as('chnAdmin')).send(b).expect(403);
    expect((await http.post('/api/v1/staff/branches').set(as('hq')).send({ ...b, code: 'TNG', lat: 13.04, lng: 80.23 })).body.code).toBe('AREA_TAKEN');
    const { id } = (await http.post('/api/v1/staff/branches').set(as('hq')).send(b).expect(201)).body;
    expect((await http.get('/api/v1/serviceability?lat=12.92&lng=79.13')).body.served).toBe(false);
    const go = () => http.put(`/api/v1/staff/orgs/${id}/status`).set(as('hq')).send({ status: 'LIVE', reason: 'Checklist done' });
    expect((await go()).body).toMatchObject({ code: 'NOT_READY', details: ['PAYMENT_ACCOUNT', 'ADMIN'] });
    await http.put(`/api/v1/staff/branches/${id}/payment-account`).set(as('hq')).send({ keyId: 'rzp_test_VLR', keySecret: 'secret_vellore', webhookSecret: 'whsec_vellore' }).expect(200);
    await http.post('/api/v1/staff/users').set(as('hq')).send({ name: 'Vellore Admin', mobile: '9000000031', roleKey: 'ORG_ADMIN', orgId: id }).expect(201);
    await go().expect(200);
    expect((await http.get('/api/v1/serviceability?lat=12.92&lng=79.13')).body).toMatchObject({ served: true, orgCode: 'VLR' });
    expect((await http.get('/api/v1/areas?lang=ta')).body.map((a: any) => a.name)).toContain('வேலூர்');
  });

  it('vendor payout and cash hand-in: never more than the balance, recorded once, reversible, visible to the vendor', async () => {
    const list = async () => (await http.get(`/api/v1/staff/finance/vendors?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200)).body as any[];
    const pay = (body: any, who = 'chnAdmin') => http.post('/api/v1/staff/finance/transfers').set(as(who)).send({ id: randomUUID(), orgId: S.orgs.CHN, party: 'VENDOR', method: 'UPI', paidOn: day(0), ...body });
    const before = await list();
    expect(before.length).toBeGreaterThan(0);
    for (const v of before.filter((x) => x.balancePaise !== 0)) {
      const base = { membershipId: v.membershipId, direction: v.balancePaise > 0 ? 'OUT' : 'IN' };
      const owe = Math.abs(v.balancePaise);
      expect((await pay({ ...base, amountPaise: owe + 1, reference: 'UTR0001' })).body.code).toBe('MORE_THAN_DUE');
      expect((await pay({ ...base, direction: base.direction === 'OUT' ? 'IN' : 'OUT', amountPaise: 100, reference: 'UTR0001' })).body.code).toBe('MORE_THAN_DUE');
      expect((await pay({ ...base, amountPaise: owe })).body.code).toBe('REFERENCE_REQUIRED');
      expect((await pay({ ...base, amountPaise: owe, reference: 'UTR0001', paidOn: day(1) })).body.code).toBe('BAD_DATES');
      await pay({ ...base, amountPaise: owe, reference: 'UTR0001' }, 'chnExec').expect(403);
      await pay({ ...base, amountPaise: owe, reference: 'UTR0001' }, 'tptAdmin').expect(403);
      // a double tap sends the same id twice: one record
      const id = randomUUID();
      const ref = `UTR-${v.membershipId.slice(0, 8)}`;
      const [a, b] = await Promise.all([pay({ ...base, id, amountPaise: owe - 100, reference: ref }), pay({ ...base, id, amountPaise: owe - 100, reference: ref })]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(Math.abs((await list()).find((x) => x.membershipId === v.membershipId).balancePaise)).toBe(100);
      expect((await pay({ ...base, amountPaise: 100, reference: ref })).body.code).toBe('REFERENCE_USED');
      await http.post(`/api/v1/staff/finance/transfers/${id}/reverse`).set(as('tptAdmin')).send({ reason: 'not mine' }).expect(404);
      await http.post(`/api/v1/staff/finance/transfers/${id}/reverse`).set(as('chnAdmin')).send({ reason: 'typed for the wrong person' }).expect(201);
      expect((await list()).find((x) => x.membershipId === v.membershipId)).toMatchObject({ earnedPaise: v.earnedPaise, cashPaise: v.cashPaise });
      expect((await http.post(`/api/v1/staff/finance/transfers/${id}/reverse`).set(as('chnAdmin')).send({ reason: 'again' })).body.code).toBe('ALREADY_DECIDED');
      await pay({ ...base, amountPaise: owe, reference: ref }).expect(201); // the reference is free again
    }
    expect(await list()).toEqual([]); // both sides cleared to zero
    const who = before.findIndex((x) => x.balancePaise !== 0);
    const vendor = ['v0', 'v1', 'v2'][S.vendors.findIndex((v: any) => v.membershipId === before[who].membershipId)];
    const mine = (await http.get('/api/v1/vendor/earnings').set(as(vendor)).expect(200)).body;
    expect(mine.balancePaise).toBe(0);
    expect(mine.transfers).toHaveLength(1);

    const m = S.vendors[0].membershipId;
    await http.post(`/api/v1/staff/finance/payout-account/${m}`).set(as('chnExec')).expect(403);
    await http.post(`/api/v1/staff/finance/payout-account/${m}`).set(as('tptAdmin')).expect(404);
    expect((await http.post(`/api/v1/staff/finance/payout-account/${m}`).set(as('chnAdmin')).expect(201)).body.account).toBe(`${SEED.vendors[0]}@demo`);
  });

  it('refunds and unpaid amounts are settled per order', async () => {
    const due = async () => (await http.get(`/api/v1/staff/finance/orders-due?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200)).body as any[];
    const all = await due();
    expect(all.length).toBeGreaterThan(0);
    for (const o of all) {
      const paid = (await http.get(`/api/v1/staff/orders/${o.orderId}`).set(as('chnAdmin'))).body.paidPaise;
      await http.post('/api/v1/staff/finance/transfers').set(as('chnAdmin')).send({ id: randomUUID(), orgId: S.orgs.CHN, party: 'CUSTOMER', orderId: o.orderId, direction: o.balancePaise > 0 ? 'OUT' : 'IN', amountPaise: Math.abs(o.balancePaise), method: 'CASH', paidOn: day(0) }).expect(201);
      expect((await http.get(`/api/v1/staff/orders/${o.orderId}`).set(as('chnAdmin'))).body.paidPaise).toBe(paid - o.balancePaise);
    }
    expect(await due()).toEqual([]);
    const b = (await http.get(`/api/v1/staff/finance/balances?orgId=${S.orgs.CHN}`).set(as('chnAdmin'))).body;
    expect([b.refundsDuePaise, b.customerReceivablePaise]).toEqual([0, 0]);
  });

  it('HQ share: the branch says it paid, HQ confirms; overdue is counted; the share can change', async () => {
    const get = async () => (await http.get(`/api/v1/staff/finance/settlement?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200)).body;
    // Earlier discounts brought the share to zero; book the share of one more job
    const books = new Client({ connectionString: env.databaseOwnerUrl });
    await books.connect();
    await books.query(
      `with j as (select gen_random_uuid() id) insert into ledger_entries (org_id, journal_id, account, debit_paise, credit_paise, ref_type, ref_id)
       select $1::uuid, j.id, x.a, x.d, x.c, 'HQ_SHARE', j.id from j, (values ('ORG_COMMISSION', 3642, 0), ('HQ_PAYABLE', 0, 3642)) x(a, d, c)`,
      [S.orgs.CHN],
    );
    await books.end();
    const due = (await get()).duePaise;
    expect(due).toBe(3642);
    const pay = (amountPaise: number, reference: string, who = 'chnAdmin') => http.post('/api/v1/staff/finance/transfers').set(as(who)).send({ id: randomUUID(), orgId: S.orgs.CHN, party: 'HQ', direction: 'OUT', amountPaise, method: 'BANK', reference, paidOn: day(0) });
    const first = await pay(due - 100, 'NEFT1').expect(201);
    expect(first.body.status).toBe('WAITING');
    expect(await get()).toMatchObject({ duePaise: due, waitingPaise: due - 100 });
    expect((await pay(200, 'NEFT2')).body.code).toBe('MORE_THAN_DUE'); // waiting money counts
    expect((await http.get('/api/v1/staff/dashboard').set(as('hqFin'))).body.attention.settlements).toBe(1);
    await http.post(`/api/v1/staff/finance/transfers/${first.body.id}/decision`).set(as('chnAdmin')).send({ approve: true }).expect(403);
    expect((await http.post(`/api/v1/staff/finance/transfers/${first.body.id}/decision`).set(as('hqFin')).send({ approve: false })).body.code).toBe('REASON_REQUIRED');
    await http.post(`/api/v1/staff/finance/transfers/${first.body.id}/decision`).set(as('hqFin')).send({ approve: true }).expect(201);
    expect(await get()).toMatchObject({ duePaise: 100, waitingPaise: 0, overduePaise: 0 });
    expect((await http.post(`/api/v1/staff/finance/transfers/${first.body.id}/reverse`).set(as('chnAdmin')).send({ reason: 'try' })).body.code).toBe('HQ_ONLY');

    // ten days later the last rupee is overdue
    const c = new Client({ connectionString: env.databaseOwnerUrl });
    await c.connect();
    await c.query(`update ledger_entries set created_at = created_at - interval '10 days' where org_id = $1 and ref_type <> 'MONEY_TRANSFER'`, [S.orgs.CHN]);
    await c.end();
    expect((await get()).overduePaise).toBe(100);
    expect((await http.get('/api/v1/staff/branches').set(as('hq'))).body.find((x: any) => x.code === 'CHN')).toMatchObject({ overduePaise: 100, hqDuePaise: 100 });
    expect((await pay(100, 'NEFT3', 'hqFin').expect(201)).body.status).toBe('DONE');
    expect(await get()).toMatchObject({ duePaise: 0, overduePaise: 0 });

    await http.put(`/api/v1/staff/finance/agreement/${S.orgs.CHN}`).set(as('chnAdmin')).send({ shareModel: 'COMMISSION_SHARE', sharePct: 1, dueDays: 90 }).expect(403);
    await http.put(`/api/v1/staff/finance/agreement/${S.orgs.CHN}`).set(as('hq')).send({ shareModel: 'COMMISSION_SHARE', sharePct: 25, dueDays: 5 }).expect(200);
    expect(await get()).toMatchObject({ sharePct: 25, dueDays: 5 });
    expect((await http.put(`/api/v1/staff/finance/agreement/${S.orgs.PTR}`).set(as('hq')).send({ shareModel: 'GMV_SHARE', sharePct: 5, dueDays: 5 })).body.code).toBe('HQ_OWNED');
  });

  it('HQ adds a new trade and its commission; customers see it at once, in their language', async () => {
    const make = (l: string, body: any, who = 'hq') => http.post(`/api/v1/staff/catalog/${l}`).set(as(who)).send(body);
    await make('category', { names: { en: 'Painting' } }, 'chnAdmin').expect(403);
    expect((await make('category', { names: { ta: 'பெயிண்டிங்' } })).body.code).toBe('NAME_REQUIRED');
    const cat = (await make('category', { names: { en: 'Painting', ta: 'பெயிண்டிங்' } }).expect(201)).body;
    const sub = (await make('subcategory', { parentId: cat.id, names: { en: 'Wall painting' } }).expect(201)).body;
    const svc = (await make('service', { parentId: sub.id, names: { en: 'Room painting' }, keywords: 'suvaru paint' }).expect(201)).body;
    const price = { basePricePaise: 300000, minPricePaise: 250000, maxPricePaise: 350000, durationMin: 240, warrantyDays: 90, gstRate: 18 };
    expect((await make('variant', { parentId: svc.id, names: { en: 'One wall' }, variant: { ...price, minPricePaise: 310000 } })).body.code).toBe('PRICE_ORDER');
    await make('variant', { parentId: randomUUID(), names: { en: 'One wall' }, variant: price }).expect(404);
    const v = (await make('variant', { parentId: svc.id, names: { en: 'One wall', ta: 'ஒரு சுவர்' }, variant: price }).expect(201)).body;
    expect([cat.code, v.code]).toEqual(['painting-2', 'one-wall']);
    const tree = async () => (await http.get(`/api/v1/catalog/tree?orgId=${S.orgs.CHN}&lang=ta`)).body.find((x: any) => x.id === cat.id);
    expect(await tree()).toMatchObject({ name: 'பெயிண்டிங்', subcategories: [{ name: 'Wall painting', services: [{ variants: [{ name: 'ஒரு சுவர்', pricePaise: 300000 }] }] }] });

    const rule = (body: any) => http.put('/api/v1/staff/commission').set(as('hq')).send(body);
    await rule({ scopeType: 'CATEGORY', scopeId: cat.id, type: 'PERCENT', value: 12 }).expect(200);
    await rule({ scopeType: 'CATEGORY', scopeId: cat.id, type: 'PERCENT', value: 10 }).expect(200); // replaces
    expect((await rule({ scopeType: 'CATEGORY', scopeId: cat.id, type: 'PERCENT', value: 3 })).body.code).toBe('BELOW_HQ_SHARE'); // Tirupati pays 4% of sales
    const rules = (await http.get('/api/v1/staff/commission').set(as('hq'))).body.filter((r: any) => r.scopeId === cat.id);
    expect(rules).toEqual([expect.objectContaining({ value: 10, name: 'Painting' })]);
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const quote = () => http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: v.id, qty: 1 }] });
    const q = await quote().expect(201);
    const c = new Client({ connectionString: env.databaseOwnerUrl });
    await c.connect();
    expect((await c.query('select lines from quotes where id = $1', [q.body.quoteId])).rows[0].lines[0].commissionPaise).toBe(30000);
    await c.end();
    const def = (await http.get('/api/v1/staff/commission').set(as('hq'))).body.find((r: any) => r.scopeType === 'DEFAULT');
    expect((await http.delete(`/api/v1/staff/commission/${def.id}`).set(as('hq'))).body.code).toBe('DEFAULT_NEEDED');

    // switched off as a whole: gone from the app, and an old cart cannot book it
    await http.put(`/api/v1/staff/catalog/category/${cat.id}`).set(as('hq')).send({ names: { en: 'Painting', ta: 'பெயிண்டிங்' }, active: false }).expect(200);
    expect(await tree()).toBeUndefined();
    expect((await quote()).body.code).toBe('SERVICE_UNAVAILABLE');
  });

  /* A booking made and assigned through the office; times are moved in the database where a test needs it */
  const sqlRun = async (q: string, v: unknown[]) => {
    const c = new Client({ connectionString: env.databaseOwnerUrl });
    await c.connect();
    const r = await c.query(q, v);
    await c.end();
    return r.rows;
  };
  async function assigned(n: number, hour: number, who = 0): Promise<{ id: string; otp: string }> {
    const lead = await http.post('/api/v1/staff/leads').set(as('chnAdmin')).send({ orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
    const o = await http.post(`/api/v1/staff/leads/${lead.body.id}/convert`).set(as('chnAdmin')).send({
      address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.0418, lng: 80.2341 },
      items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }], slotStart: slot(n, hour), membershipId: S.vendors[who].membershipId,
    }).expect(201);
    return { id: o.body.id, otp: (await http.get(`/api/v1/orders/${o.body.id}`).set(as('customer'))).body.startOtp };
  }
  const books = async () => (await http.get(`/api/v1/staff/finance/balances?orgId=${S.orgs.CHN}`).set(as('chnAdmin')).expect(200)).body;
  const bookDiff = (a: any, b: any) => Object.fromEntries(Object.keys(a).filter((k) => k.endsWith('Paise') && a[k] !== b[k]).map((k) => [k, b[k] - a[k]]));

  it('cancellation fee: free early, seen before it is charged, earned only when paid, undone with the payment, waived by an admin', async () => {
    const free = await assigned(8, 10);
    expect((await http.post(`/api/v1/orders/${free.id}/cancel`).set(as('customer')).send({}).expect(201)).body).toMatchObject({ status: 'CANCELLED', fee: null });

    const o = await assigned(8, 12);
    await http.post(`/api/v1/vendor/jobs/${o.id}/on-the-way`).set(as('v0')).expect(201);
    expect((await http.get(`/api/v1/orders/${o.id}`).set(as('customer'))).body.cancelFeePaise).toBe(10000);
    expect((await http.post(`/api/v1/orders/${o.id}/cancel`).set(as('customer')).send({})).body).toMatchObject({ code: 'FEE_CHANGED', details: { feePaise: 10000 } });
    const b0 = await books();
    const done = await http.post(`/api/v1/orders/${o.id}/cancel`).set(as('customer')).send({ feePaise: 10000 }).expect(201);
    expect(done.body.fee).toEqual({ status: 'DUE', feePaise: 10000, duePaise: 10000 });
    expect(bookDiff(b0, await books())).toEqual({ customerReceivablePaise: 10000 }); // nothing earned yet
    expect((await http.get('/api/v1/orders').set(as('customer'))).body.find((x: any) => x.id === o.id).feeDue).toBe(true);

    // paid online: ₹50 to the vendor, ₹50 to the branch, of which HQ gets 25%
    const p = await http.post(`/api/v1/orders/${o.id}/pay`).set(as('customer')).expect(201);
    expect(p.body.amountPaise).toBe(10000);
    await http.post(`/api/v1/orders/${o.id}/test-pay`).set(as('customer')).expect(201);
    expect(bookDiff(b0, await books())).toEqual({ gatewayPaise: 10000, vendorPayablePaise: 5000, orgCommissionPaise: 3750, hqPayablePaise: 1250 });
    const paid = (await http.get(`/api/v1/orders/${o.id}`).set(as('customer'))).body;
    expect(paid.fee).toEqual({ status: 'PAID', feePaise: 10000, duePaise: 0 });
    expect(paid.invoices).toEqual([expect.objectContaining({ kind: 'INVOICE', totalPaise: 10000 })]);
    expect((await http.post(`/api/v1/orders/${o.id}/pay`).set(as('customer'))).body.code).toBe('NOTHING_TO_PAY');
    expect((await http.get('/api/v1/vendor/earnings').set(as('v0'))).body.fees[0]).toMatchObject({ orderId: o.id, paise: 5000 });

    // waived after payment: the branch gives it back, the vendor keeps their part, the bill is credited
    await http.post(`/api/v1/staff/orders/${o.id}/fee/waive`).set(as('chnExec')).send({ reason: 'hospital' }).expect(403);
    const w = await http.post(`/api/v1/staff/orders/${o.id}/fee/waive`).set(as('chnAdmin')).send({ reason: 'Family emergency' }).expect(201);
    expect(w.body.invoices.map((x: any) => x.kind)).toEqual(['INVOICE', 'CREDIT_NOTE']);
    expect(bookDiff(b0, await books())).toEqual({ gatewayPaise: 10000, vendorPayablePaise: 5000, orgCommissionPaise: -5000, refundsDuePaise: 10000 });
    expect((await http.post(`/api/v1/staff/orders/${o.id}/fee/waive`).set(as('chnAdmin')).send({ reason: 'again' })).body.code).toBe('ALREADY_DECIDED');

    // phone cancellation by an executive; cash recorded in the office, then found wrong
    const x = await assigned(8, 14);
    await http.post(`/api/v1/vendor/jobs/${x.id}/on-the-way`).set(as('v0')).expect(201);
    const b1 = await books();
    expect((await http.post(`/api/v1/staff/orders/${x.id}/cancel`).set(as('chnExec')).send({ reason: 'Customer called', byCustomer: true }).expect(201)).body.fee.status).toBe('DUE');
    const id = randomUUID();
    await http.post('/api/v1/staff/finance/transfers').set(as('chnAdmin')).send({ id, orgId: S.orgs.CHN, party: 'CUSTOMER', orderId: x.id, direction: 'IN', amountPaise: 10000, method: 'CASH', paidOn: day(0) }).expect(201);
    expect(bookDiff(b1, await books())).toMatchObject({ gatewayPaise: 10000, vendorPayablePaise: 5000 });
    await http.post(`/api/v1/staff/finance/transfers/${id}/reverse`).set(as('chnAdmin')).send({ reason: 'wrong order' }).expect(201);
    expect(bookDiff(b1, await books())).toEqual({ customerReceivablePaise: 10000 });
    await http.post(`/api/v1/staff/orders/${x.id}/fee/waive`).set(as('chnAdmin')).send({ reason: 'Goodwill' }).expect(201);
    expect(bookDiff(b1, await books())).toEqual({});

    // our own cancellation never costs the customer
    const y = await assigned(8, 16);
    await http.post(`/api/v1/vendor/jobs/${y.id}/on-the-way`).set(as('v0')).expect(201);
    expect((await http.post(`/api/v1/staff/orders/${y.id}/cancel`).set(as('chnExec')).send({ reason: 'Vendor bike broke' }).expect(201)).body.fee).toBeNull();
  });

  it('nobody at home on a prepaid booking: the fee is kept, the rest is owed back; HQ can block new bookings until a fee is paid', async () => {
    const o = await assigned(9, 10);
    await sqlRun(`update orders set payment_mode = 'ONLINE_PREPAID', status = 'PENDING_PAYMENT' where id = $1`, [o.id]);
    const b0 = await books();
    await http.post(`/api/v1/orders/${o.id}/test-pay`).set(as('customer')).expect(201);
    await sleep(300);
    await sqlRun(`update orders set status = 'ARRIVED', vendor_membership_id = $2 where id = $1`, [o.id, S.vendors[0].membershipId]);
    await sqlRun(`insert into order_status_history (org_id, order_id, to_status, actor_kind, created_at) values ($1, $2, 'ARRIVED', 'VENDOR', now() - interval '20 minutes')`, [S.orgs.CHN, o.id]);
    await http.post(`/api/v1/vendor/jobs/${o.id}/no-show`).set(as('v0')).expect(201);
    // the branch admin set the visit fee to ₹120 in an earlier test
    expect(bookDiff(b0, await books())).toEqual({ gatewayPaise: 19900, refundsDuePaise: 7900, vendorPayablePaise: 5000, orgCommissionPaise: 5250, hqPayablePaise: 1750 });

    await http.put('/api/v1/staff/features/CANCEL_FEE').set(as('hq')).send({ orgId: S.orgs.CHN, config: { blockUntilPaid: true } }).expect(200);
    const d = await assigned(9, 12);
    await http.post(`/api/v1/vendor/jobs/${d.id}/on-the-way`).set(as('v0')).expect(201);
    await http.post(`/api/v1/orders/${d.id}/cancel`).set(as('customer')).send({ feePaise: 10000 }).expect(201);
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const book = async () => {
      const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: S.catalog.switchSvc.variants['switch-replace'], qty: 1 }] }).expect(201);
      return http.post('/api/v1/orders').set(as('customer')).send({ quoteId: q.body.quoteId, addressId, slotStart: slot(9, 14), paymentMode: 'PAY_AFTER' });
    };
    expect((await book()).body).toMatchObject({ code: 'FEE_DUE', details: { id: d.id } });
    await http.post(`/api/v1/orders/${d.id}/test-pay`).set(as('customer')).expect(201);
    const ok = await book();
    expect(ok.status).toBe(201);
    await http.post(`/api/v1/orders/${ok.body.order.id}/cancel`).set(as('customer')).send({}).expect(201);
  });

  it('bill, rating and complaint after a job; the vendor can be stopped', async () => {
    const o = await assigned(10, 10);
    const v = as('v0');
    await http.post(`/api/v1/vendor/jobs/${o.id}/on-the-way`).set(v).expect(201);
    await http.post(`/api/v1/vendor/jobs/${o.id}/arrived`).set(v).send({ lat: 13.0419, lng: 80.2342 }).expect(201);
    await http.post(`/api/v1/vendor/jobs/${o.id}/start`).set(v).send({ otp: o.otp }).expect(201);
    for (const k of ['BEFORE', 'AFTER']) await photo(o.id, 'v0', k).expect(201);
    expect((await http.post(`/api/v1/orders/${o.id}/rating`).set(as('customer')).send({ stars: 5 })).body.code).toBe('CANNOT_RATE'); // not finished
    await http.post(`/api/v1/vendor/jobs/${o.id}/complete`).set(v).expect(201);
    await http.post(`/api/v1/vendor/jobs/${o.id}/collect`).set(v).send({ amountPaise: 19900, method: 'CASH' }).expect(201);
    const mine = async () => (await http.get(`/api/v1/orders/${o.id}`).set(as('customer')).expect(200)).body;
    const bill = (await mine()).invoices[0];
    expect(bill).toMatchObject({ kind: 'INVOICE', totalPaise: 19900 });
    expect(bill.number).toMatch(/^CHN\d{4}-\d{5}$/);
    const pdf = await http.get(`/api/v1/invoices/${bill.id}/file`).set(as('customer')).buffer(true).parse((r, cb) => { const d: Buffer[] = []; r.on('data', (b: Buffer) => d.push(b)); r.on('end', () => cb(null, Buffer.concat(d))); }).expect(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    await http.get(`/api/v1/invoices/${bill.id}/file`).set(as('chnExec')).expect(200);
    await http.get(`/api/v1/invoices/${bill.id}/file`).set(as('tptAdmin')).expect(404);
    await http.get(`/api/v1/invoices/${bill.id}/file`).set(v).expect(403);
    const [stored] = await sqlRun('select snapshot from invoices where id = $1', [bill.id]);
    expect(stored.snapshot).toMatchObject({ totalPaise: 19900, taxablePaise: 16864, taxPaise: 3036, seller: { gstin: '33AAAAA0000A1Z5' } });
    // a later discount gives a credit note for exactly the difference
    await http.post(`/api/v1/staff/orders/${o.id}/overrides`).set(as('hq')).send({ changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 2000 }], reasonCode: 'GOODWILL', note: 'late', fundedBy: 'ORG' }).expect(201);
    expect((await mine()).invoices[1]).toMatchObject({ kind: 'CREDIT_NOTE', totalPaise: 2000 });
    // numbers of one series have no gaps
    const nos = (await sqlRun(`select number from invoices where org_id = $1 and kind = 'INVOICE' order by number`, [S.orgs.CHN])).map((r: any) => Number(r.number.slice(-5)));
    expect(nos).toEqual(nos.map((_: number, n: number) => n + 1));

    const rec = async () => (await http.get(`/api/v1/staff/vendors/${S.vendors[0].membershipId}/record`).set(as('chnExec')).expect(200)).body;
    const r0 = await rec();
    await http.post(`/api/v1/orders/${o.id}/rating`).set(as('customer')).send({ stars: 6 }).expect(400);
    await http.post(`/api/v1/orders/${o.id}/rating`).set(as('customer')).send({ stars: 2, tags: ['LATE', 'POLITE', 'x'], comment: 'Came late' }).expect(201);
    expect((await http.post(`/api/v1/orders/${o.id}/rating`).set(as('customer')).send({ stars: 5 })).body.code).toBe('ALREADY_RATED');
    const r1 = await rec();
    expect(r1.ratingCount).toBe(r0.ratingCount + 1);
    expect(r1.rating).toBeCloseTo((r0.rating * r0.ratingCount + 2) / (r0.ratingCount + 1), 2);
    expect(r1.ratings[0]).toMatchObject({ stars: 2, tags: ['LATE'], comment: 'Came late' });

    const c = (await http.post(`/api/v1/orders/${o.id}/complaints`).set(as('customer')).send({ kind: 'THEFT', text: 'My ring is missing' }).expect(201)).body.id;
    expect((await http.post(`/api/v1/orders/${o.id}/complaints`).set(as('customer')).send({ kind: 'LATE' })).body.code).toBe('COMPLAINT_OPEN');
    await http.post(`/api/v1/complaints/${c}/photos`).set(as('customer')).attach('file', PNG, 'a.png').expect(201);
    expect((await http.post(`/api/v1/complaints/${c}/photos`).set(as('customer')).attach('file', Buffer.from('not a photo at all'), 'a.png')).body.code).toBe('BAD_FILE');
    const list = (await http.get('/api/v1/staff/complaints').set(as('chnExec')).expect(200)).body;
    expect(list[0]).toMatchObject({ id: c, urgent: true, photos: 1, status: 'OPEN', late: false });
    expect((await http.get('/api/v1/staff/complaints').set(as('tptAdmin')).expect(200)).body).toEqual([]);
    expect((await http.get('/api/v1/staff/dashboard').set(as('chnExec'))).body.attention).toMatchObject({ complaints: 1, urgent: 1 });
    await http.get(`/api/v1/staff/complaints/${c}/photos/0`).set(as('chnExec')).expect(200);
    await http.get(`/api/v1/staff/complaints/${c}/photos/0`).set(as('tptAdmin')).expect(404);
    await http.post(`/api/v1/staff/complaints/${c}/notes`).set(as('chnExec')).send({ text: 'Called the vendor' }).expect(201);
    expect((await mine()).complaints[0]).toEqual(expect.not.objectContaining({ notes: expect.anything() })); // office notes stay in the office

    const stop = await http.post(`/api/v1/staff/vendors/${S.vendors[0].membershipId}/active`).set(as('chnAdmin')).send({ active: false, reason: 'Theft complaint' }).expect(201);
    expect(stop.body.status).toBe('BLOCKED');
    const vs = await http.get(`/api/v1/staff/available-vendors?lat=13.04&lng=80.22&serviceIds=${S.catalog.fanRepair.id}&slotStart=${slot(11, 10)}`).set(as('chnExec')).expect(200);
    expect(vs.body.map((x: any) => x.membershipId)).not.toContain(S.vendors[0].membershipId);
    await http.post(`/api/v1/staff/vendors/${S.vendors[0].membershipId}/active`).set(as('chnAdmin')).send({ active: true, reason: 'Ring was found' }).expect(201);

    await http.post(`/api/v1/staff/complaints/${c}/resolve`).set(as('chnExec')).send({ text: 'The ring was found at home' }).expect(201);
    expect(await mine()).toMatchObject({ canComplain: true, complaints: [{ status: 'RESOLVED', resolution: 'The ring was found at home' }] });
    await sqlRun(`update orders set slot_end = now() - interval '40 days' where id = $1`, [o.id]);
    expect((await http.post(`/api/v1/orders/${o.id}/complaints`).set(as('customer')).send({ kind: 'LATE' })).body.code).toBe('TOO_LATE');
  });

  it('HQ pauses an org: no new bookings there; only HQ may do it; suspension logs org staff out', async () => {
    await http.put(`/api/v1/staff/orgs/${S.orgs.CHN}/status`).set(as('chnAdmin')).send({ status: 'PAUSED', reason: 'try' }).expect(403);
    await http.put(`/api/v1/staff/orgs/${S.orgs.CHN}/status`).set(as('hq')).send({ status: 'PAUSED', reason: 'Settlement overdue 35 days' }).expect(200);
    const addressId = (await http.get('/api/v1/addresses').set(as('customer'))).body[0].id;
    const q = await http.post('/api/v1/quotes').set(as('customer')).send({ addressId, items: [{ variantId: S.catalog.switchSvc.variants['switch-replace'], qty: 1 }] });
    expect(q.body.code).toBe('NOT_SERVED');
    await http.put(`/api/v1/staff/orgs/${S.orgs.CHN}/status`).set(as('hq')).send({ status: 'LIVE', reason: 'Dues paid' }).expect(200);

    await http.put(`/api/v1/staff/orgs/${S.orgs.TPT}/status`).set(as('hq')).send({ status: 'SUSPENDED', reason: 'Agreement breach' }).expect(200);
    const kicked = await http.get('/api/v1/staff/orders').set(as('tptAdmin'));
    expect(kicked.status).toBe(401);
    expect(kicked.body.code).toBe('TOKEN_REVOKED');
    // and cannot simply log in again
    const sent = await http.post('/api/v1/auth/otp/send').send({ mobile: SEED.tptAdmin });
    const back = await http.post('/api/v1/auth/otp/verify').send({ mobile: SEED.tptAdmin, code: sent.body.devCode, app: 'staff', deviceId: 'again' });
    expect(back.body.code).toBe('NO_ACCESS');
  });
});
