process.env.OTP_MAX_SENDS_PER_IP_PER_HOUR = '1000';
process.env.OTP_MAX_SENDS_PER_HOUR = '50';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import Redis from 'ioredis';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';
import { istParts, istToUtc } from '../src/core/geo';
import { env } from '../src/config';
import { PaymentsService } from '../src/modules/orders/payments.service';
import { UpkeepService } from '../src/modules/orders/upkeep.service';
jest.setTimeout(90000);
let app: any, S: any, addressId: string, variantId: string;
const T: Record<string, string> = {};
const api = () => request(app.getHttpServer());
const post = (p: string, who?: string, b: object = {}) => api().post(`/api/v1/${p}`).set(who ? { Authorization: `Bearer ${T[who]}` } : {}).send(b);
const get = (p: string, who: string) => api().get(`/api/v1/${p}`).set({ Authorization: `Bearer ${T[who]}` });
const put = (p: string, who: string, b: object) => api().put(`/api/v1/${p}`).set({ Authorization: `Bearer ${T[who]}` }).send(b);
const slot = (n: number, h: number) => istToUtc(istParts(new Date(Date.now() + n * 86400000)).ymd, h).toISOString();
const sql = async (q: string, v: unknown[] = []) => { const c = new Client({ connectionString: env.databaseOwnerUrl }); await c.connect(); const r = await c.query(q, v); await c.end(); return r.rows; };
const login = async (m: string, k: string) => { const s = await post('auth/otp/send', undefined, { mobile: m }).expect(201); return (await post('auth/otp/verify', undefined, { mobile: m, code: s.body.devCode, app: k, deviceId: 'd' + m }).expect(201)).body.accessToken; };
const quote = async () => (await post('quotes', 'c', { addressId, items: [{ variantId, qty: 1 }] }).expect(201)).body;
const book = async (n: number, h: number) => { const q = await quote(); return post('orders', 'c', { quoteId: q.quoteId, addressId, slotStart: slot(n, h), paymentMode: 'PAY_AFTER' }); };
const offer = async (id: string) => { for (const w of ['v0', 'v1', 'v2']) { const o = (await get('vendor/offers', w)).body.find((x: any) => x.orderId === id); if (o) return { w, id: o.offerId }; } return null; };
const weekday = (n: number) => istParts(new Date(Date.now() + n * 86400000)).weekday;
const days = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => weekday(n) !== 0);
beforeAll(async () => {
  await migrate(env.databaseOwnerUrl, false); S = await seed(env.databaseOwnerUrl, false);
  const r = new Redis(env.redisUrl); await r.flushdb(); r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false })); await app.init(); await app.listen(0);
  T.c = await login(SEED.customer, 'customer'); for (const i of [0, 1, 2]) T['v' + i] = await login(SEED.vendors[i], 'vendor');
  T.hq = await login(SEED.hqAdmin, 'staff'); T.adm = await login(SEED.chnAdmin, 'staff');
  variantId = S.catalog.fanInstall.variants['ceiling-fan-install'];
  addressId = (await post('addresses', 'c', { line1: '12', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.0418, lng: 80.2341 }).expect(201)).body.id;
});
afterAll(async () => { await app?.close(); });
const toCompleted = async (o: any) => {
  const f = await offer(o.id); await post(`vendor/offers/${f!.id}/accept`, f!.w).expect(201);
  await post(`vendor/jobs/${o.id}/on-the-way`, f!.w).expect(201);
  await post(`vendor/jobs/${o.id}/arrived`, f!.w, { lat: 13.0418, lng: 80.2341 }).expect(201);
  return f!.w;
};

const finishJob = async (n: number, h: number) => {
  const o = (await book(n, h)).body.order;
  const w = await toCompleted(o);
  await post(`vendor/jobs/${o.id}/start`, w, { otp: o.startOtp }).expect(201);
  await sql(`update orders set status='COMPLETED' where id=$1`, [o.id]);
  return { id: o.id as string, w, due: o.totalPaise as number };
};
const order = async (id: string) => (await sql('select * from orders where id=$1', [id]))[0];

describe('money to the vendor needs the customer’s yes', () => {
  it('"got cash" pays nothing until the customer says yes', async () => {
    const j = await finishJob(days[0], 10);
    const r = await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'CASH' }).expect(201);
    expect(r.body).toMatchObject({ status: 'COMPLETED', paidPaise: 0, claim: { status: 'WAITING', method: 'CASH', amountPaise: j.due } });
    expect((await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'CASH' })).body.code).toBe('CLAIM_WAITING');
    expect((await get(`orders/${j.id}`, 'c')).body.claim.status).toBe('WAITING');
    const yes = await post(`orders/${j.id}/paid-to-vendor`, 'c', { yes: true }).expect(201);
    expect(yes.body).toMatchObject({ status: 'PAID', paidPaise: j.due, claim: null });
    expect((await post(`orders/${j.id}/paid-to-vendor`, 'c', { yes: true })).body.code).toBe('ALREADY_DECIDED');
  });

  it('"no" leaves it unpaid and on the office’s list; paying online settles it', async () => {
    const j = await finishJob(days[0], 14);
    await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'UPI_TO_VENDOR' }).expect(201);
    const no = await post(`orders/${j.id}/paid-to-vendor`, 'c', { yes: false }).expect(201);
    expect(no.body).toMatchObject({ status: 'COMPLETED', payNowPaise: j.due, claim: { status: 'DENIED' } });
    expect((await get('staff/dashboard', 'adm')).body.attention.unpaidClaims).toBe(1);
    await post(`orders/${j.id}/test-pay`, 'c').expect(201);
    expect((await get('staff/dashboard', 'adm')).body.attention.unpaidClaims).toBe(0);
    expect((await order(j.id)).status).toBe('PAID');
  });

  it('paid online while the question is open: the question is dropped and nothing counts twice', async () => {
    const j = await finishJob(days[0], 16);
    await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'CASH' }).expect(201);
    await post(`orders/${j.id}/test-pay`, 'c').expect(201);
    expect((await post(`orders/${j.id}/paid-to-vendor`, 'c', { yes: true })).body.code).toBe('ALREADY_DECIDED');
    expect(await order(j.id)).toMatchObject({ status: 'PAID', paid_paise: j.due });
  });

  it('nobody answers for a day: counts as paid; the office can answer earlier, with a reason', async () => {
    const a = await finishJob(days[1], 8);
    const b = await finishJob(days[1], 12);
    for (const j of [a, b]) await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'CASH' }).expect(201);
    await post(`staff/orders/${b.id}/paid-to-vendor`, 'adm', { yes: true }).expect(400);
    await post(`staff/orders/${b.id}/paid-to-vendor`, 'adm', { yes: true, reason: 'asked by phone' }).expect(201);
    expect((await order(b.id)).status).toBe('PAID');
    await app.get(UpkeepService).run();
    expect((await order(a.id)).status).toBe('COMPLETED');
    await sql(`update payment_claims set created_at = now() - interval '25 hours' where order_id=$1`, [a.id]);
    await app.get(UpkeepService).run();
    expect((await order(a.id)).status).toBe('PAID');
  });

  it('the vendor’s QR link: amount and payment without a login, nothing else, and it cannot be made up', async () => {
    const j = await finishJob(days[1], 16);
    const l = (await post(`vendor/jobs/${j.id}/pay-link`, j.w).expect(201)).body;
    const token = l.url.split('/pay/')[1];
    const info = (await api().get(`/api/v1/pay/${token}`).expect(200)).body;
    expect(info).toEqual({ orderNo: expect.any(String), branch: expect.any(String), amountPaise: j.due, paidPaise: 0 });
    await api().get(`/api/v1/pay/${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`).expect(404);
    await api().get('/api/v1/pay/nonsense').expect(404);
    expect((await post(`pay/${token}`).expect(201)).body).toMatchObject({ amountPaise: j.due, test: true });
    await post(`pay/${token}/test-pay`).expect(201);
    expect((await order(j.id)).status).toBe('PAID');
    expect((await api().get(`/api/v1/pay/${token}`)).body.amountPaise).toBe(0);
    const other = ['v0', 'v1', 'v2'].find((v) => v !== j.w)!;
    await post(`vendor/jobs/${j.id}/pay-link`, other).expect(404);
  });
});

describe('two things at the same moment', () => {
  it('one price makes one booking', async () => {
    for (let k = 0; k < 4; k++) {
      const q = await quote();
      const b = { quoteId: q.quoteId, addressId, slotStart: slot(days[2], 8 + 2 * k), paymentMode: 'PAY_AFTER' };
      const r = await Promise.all([post('orders', 'c', b), post('orders', 'c', b)]);
      expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    }
  });

  it('a part payment is written down once', async () => {
    await put('staff/features/CASH_PAYMENT', 'hq', { orgId: S.orgs.CHN, config: { customerConfirms: false } }).expect(200);
    try {
      for (let k = 0; k < 3; k++) {
        const o = (await book(days[3], 8 + 2 * k)).body.order;
        const w = await toCompleted(o);
        await sql(`update orders set status='IN_PROGRESS', stages='[30,40,30]', stage_reached=1 where id=$1`, [o.id]);
        const p = (await get(`vendor/jobs/${o.id}`, w)).body.payNowPaise;
        const rs = await Promise.all([1, 2].map(() => post(`vendor/jobs/${o.id}/collect`, w, { amountPaise: p, method: 'CASH' })));
        expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
        expect((await order(o.id)).paid_paise).toBe(p);
      }
    } finally {
      await put('staff/features/CASH_PAYMENT', 'hq', { orgId: S.orgs.CHN, config: { customerConfirms: true } }).expect(200);
    }
  });

  it('sixty guesses of a login code at once are still only three tries', async () => {
    const mobile = '9811112222';
    const s = await post('auth/otp/send', undefined, { mobile });
    const wrong = Array.from({ length: 60 }, (_, i) => String((Number(s.body.devCode) + i + 1) % 1000000).padStart(6, '0'));
    const rs = await Promise.all(wrong.map((code) => post('auth/otp/verify', undefined, { mobile, code, app: 'customer', deviceId: 'x' })));
    expect(rs.filter((r) => r.body.code === 'OTP_WRONG').length).toBeLessThanOrEqual(3);
    await post('auth/otp/verify', undefined, { mobile, code: s.body.devCode, app: 'customer', deviceId: 'x' }).expect(401);
  });
});

it('a late online payment after cash is money to give back, and the office sees it', async () => {
  const j = await finishJob(days[4], 10);
  await post(`vendor/jobs/${j.id}/collect`, j.w, { amountPaise: j.due, method: 'CASH' }).expect(201);
  await post(`orders/${j.id}/paid-to-vendor`, 'c', { yes: true }).expect(201);
  const { org_id } = await order(j.id);
  await (app.get(PaymentsService) as any).capture(org_id, j.id, 'pay_LATE123456', j.due);
  const due = (await get(`staff/finance/orders-due?orgId=${org_id}`, 'adm')).body;
  expect(due.find((d: any) => d.orderId === j.id)).toMatchObject({ balancePaise: j.due });
});

it('a price raised after payment can be paid online', async () => {
  const j = await finishJob(days[4], 14);
  await post(`orders/${j.id}/test-pay`, 'c').expect(201);
  const item = (await get(`staff/orders/${j.id}`, 'hq')).body.items[0];
  await post(`staff/orders/${j.id}/overrides`, 'hq', { changes: [{ action: 'SET_PRICE', itemId: item.id, unitPricePaise: item.unitPricePaise + 5000 }], reasonCode: 'EXTRA_WORK_AGREED', note: 'agreed by phone', fundedBy: 'ORG' }).expect(201);
  expect((await get(`orders/${j.id}`, 'c')).body.payNowPaise).toBe(5000);
  await post(`orders/${j.id}/test-pay`, 'c').expect(201);
  expect((await get(`orders/${j.id}`, 'c')).body).toMatchObject({ payNowPaise: 0, paidPaise: j.due + 5000 });
});

it('the start code cannot be guessed', async () => {
  const o = (await book(days[4], 16)).body.order;
  const w = await toCompleted(o);
  const wrong = o.startOtp === '0000' ? '0001' : '0000';
  for (let i = 0; i < 5; i++) expect((await post(`vendor/jobs/${o.id}/start`, w, { otp: wrong })).body.code).toBe('OTP_WRONG');
  expect((await post(`vendor/jobs/${o.id}/start`, w, { otp: o.startOtp })).body.code).toBe('START_TRIES');
});

it('an offer whose timer was lost goes on to the next vendor or the office', async () => {
  const o = (await book(days[5], 10)).body.order;
  const r = new Redis(env.redisUrl);
  const ks = await r.keys('bull:assignment:*');
  if (ks.length) await r.del(...ks);
  r.disconnect();
  const [before] = await sql(`select id from order_assignments where order_id=$1 and status='OFFERED'`, [o.id]);
  await sql(`update order_assignments set expires_at=now()-interval '2 hours' where order_id=$1`, [o.id]);
  await app.get(UpkeepService).run();
  const list = await sql('select id, status from order_assignments where order_id=$1', [o.id]);
  expect(list.find((x) => x.id === before.id)!.status).toBe('TIMEOUT');
  expect(list.some((x) => x.status === 'OFFERED') || (await order(o.id)).status === 'ESCALATED').toBe(true);
});

it('a booking never paid gives its time back after an hour', async () => {
  const q = await quote();
  const o = (await post('orders', 'c', { quoteId: q.quoteId, addressId, slotStart: slot(days[5], 14), paymentMode: 'ONLINE_PREPAID' }).expect(201)).body.order;
  await app.get(UpkeepService).run();
  expect((await order(o.id)).status).toBe('PENDING_PAYMENT');
  await sql(`update orders set created_at = now() - interval '2 hours' where id=$1`, [o.id]);
  await app.get(UpkeepService).run();
  expect((await order(o.id)).status).toBe('CANCELLED');
});

it('many small discounts are one big one', async () => {
  const o = (await book(days[6], 10)).body.order;
  const out: string[] = [];
  for (let k = 1; k <= 5; k++) out.push((await post(`staff/orders/${o.id}/overrides`, 'adm', { changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 2000 * k }], reasonCode: 'GOODWILL', note: 'test', fundedBy: 'ORG' })).body.status);
  expect(out[0]).toBe('APPLIED');
  expect(out[4]).toBe('PENDING_APPROVAL');
});

it('a saved address and its pin can be corrected, only by its owner', async () => {
  const body = { line1: '12', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.05, lng: 80.24 };
  const r = await put(`addresses/${addressId}`, 'c', body).expect(200);
  expect(r.body).toMatchObject({ id: addressId, lat: 13.05, serviceability: { served: true } });
  T.c2 = await login('9811113333', 'customer');
  await put(`addresses/${addressId}`, 'c2', body).expect(404);
  expect((await post('maps/route', 'c', { fromLat: 13, fromLng: 80, toLat: 13.1, toLng: 80.1 }).expect(201)).body).toEqual({ route: null }); // no route server in tests
});

describe('another time for a booking', () => {
  it('the same vendor keeps it when free; the customer cannot move it shortly before', async () => {
    const o = (await book(days[7], 8)).body.order;
    const f = await offer(o.id);
    await post(`vendor/offers/${f!.id}/accept`, f!.w).expect(201);
    const times = (await get(`orders/${o.id}/slots?date=${slot(days[7], 12).slice(0, 10)}`, 'c')).body;
    expect(times.find((x: any) => x.start === slot(days[7], 12)).available).toBe(true);
    const r = await post(`orders/${o.id}/reschedule`, 'c', { slotStart: slot(days[7], 12) }).expect(201);
    expect(r.body).toMatchObject({ status: 'ASSIGNED', slotStart: slot(days[7], 12), canMove: true });
    expect((await get(`vendor/jobs/${o.id}`, f!.w)).body.slotStart).toBe(slot(days[7], 12));
    T.c3 = await login('9811114444', 'customer');
    await post(`orders/${o.id}/reschedule`, 'c3', { slotStart: slot(days[7], 14) }).expect(404);
    await sql(`update orders set slot_start = now() + interval '1 hour', slot_end = now() + interval '3 hours' where id=$1`, [o.id]);
    expect((await post(`orders/${o.id}/reschedule`, 'c', { slotStart: slot(days[7], 14) })).body.code).toBe('TOO_LATE_TO_MOVE');
    await post(`staff/orders/${o.id}/reschedule`, 'adm', { slotStart: slot(days[7], 14) }).expect(201);
  });

  it('a vendor who is busy then gives it back and it is offered again; a time without anybody is refused', async () => {
    const a = (await book(days[6], 14)).body.order;
    const fa = await offer(a.id);
    await post(`vendor/offers/${fa!.id}/accept`, fa!.w).expect(201);
    const [m] = await sql('select vendor_membership_id from orders where id=$1', [a.id]);
    const b = (await book(days[6], 16)).body.order;
    await post(`staff/orders/${b.id}/assign`, 'adm', { membershipId: m.vendor_membership_id }).expect(201);
    await post(`orders/${b.id}/reschedule`, 'c', { slotStart: slot(days[6], 14) }).expect(201);
    const now = await order(b.id);
    expect(now.vendor_membership_id).toBeNull();
    expect(['BOOKED', 'ESCALATED']).toContain(now.status);
    expect((await post(`orders/${b.id}/reschedule`, 'c', { slotStart: slot(days[6], 5) })).body.code).toBe('SLOT_TAKEN');
  });
});
