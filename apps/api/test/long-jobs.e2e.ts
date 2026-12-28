/** Work over several days with payment in stages, one cart for several vendors, and free visits under warranty. */
process.env.OTP_MAX_SENDS_PER_IP_PER_HOUR = '1000';
process.env.OTP_MAX_SENDS_PER_HOUR = '50';

import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import Redis from 'ioredis';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { env } from '../src/config';
import { istParts, istToUtc } from '../src/core/geo';
import { cashCountsAtOnce } from './helpers';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';

jest.setTimeout(60000);
let app: INestApplication;
let S: Record<string, any>;
let addressId: string;
let V: Record<'fan' | 'sw' | 'tap' | 'room', string>;
const tokens: Record<string, string> = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = { lat: 13.0418, lng: 80.2341 };
const DAY = 86400000;
/** The nth next day that has this weekday (0 = Sunday), so Sundays fall where the test needs them. */
const next = (weekday: number, weeks = 0) => {
  let t = Date.now() + 2 * DAY;
  while (istParts(new Date(t)).weekday !== weekday) t += DAY;
  return istParts(new Date(t + weeks * 7 * DAY)).ymd;
};
const time = (ymd: string, h: number) => istToUtc(ymd, h).toISOString();
const send = (m: 'get' | 'post' | 'put', path: string, who: string, body?: object) => {
  const r = request(app.getHttpServer())[m](`/api/v1/${path}`).set({ Authorization: `Bearer ${tokens[who]}` });
  return body ? r.send(body) : r;
};
const sql = async (q: string, v: unknown[] = []) => {
  const c = new Client({ connectionString: env.databaseOwnerUrl });
  await c.connect();
  const r = await c.query(q, v);
  await c.end();
  return r.rows;
};
const cart = (...items: [string, number][]) => items.map(([variantId, qty]) => ({ variantId, qty }));
const text = (...items: [string, number][]) => items.map((x) => x.join(':')).join(',');
async function checkout(items: [string, number][], slotStart: string, paymentMode = 'PAY_AFTER') {
  const q = await send('post', 'quotes', 'customer', { addressId, items: cart(...items), slotStart }).expect(201);
  const r = await send('post', 'orders', 'customer', { quoteId: q.body.quoteId, addressId, slotStart, paymentMode }).expect(201);
  return { quote: q.body, ...r.body };
}
const order = async (id: string) => (await send('get', `orders/${id}`, 'customer').expect(200)).body;
const photo = (id: string, who: string, kind: string) =>
  send('post', `vendor/jobs/${id}/photos`, who).field('kind', kind).field('lat', at.lat).field('lng', at.lng).field('takenAt', new Date().toISOString()).attach('file', PNG, 'p.png').expect(201);
async function begin(id: string, who: string) {
  await send('post', `vendor/jobs/${id}/on-the-way`, who).expect(201);
  await send('post', `vendor/jobs/${id}/arrived`, who, at).expect(201);
  await send('post', `vendor/jobs/${id}/start`, who, { otp: (await order(id)).startOtp }).expect(201);
}
const assign = (id: string, n: number) => send('post', `staff/orders/${id}/assign`, 'admin', { membershipId: S.vendors[n].membershipId });
const balanced = async () => expect(Number((await sql('select sum(debit_paise) - sum(credit_paise) d from ledger_entries'))[0].d)).toBe(0);

beforeAll(async () => {
  await migrate(env.databaseOwnerUrl, false);
  S = await seed(env.databaseOwnerUrl, false);
  await cashCountsAtOnce(env.databaseOwnerUrl);
  V = { fan: S.catalog.fanRepair.variants['ceiling-fan-repair'], sw: S.catalog.switchSvc.variants['switch-replace'], tap: S.catalog.tapSvc.variants['tap-repair'], room: S.catalog.paintSvc.variants['one-room-paint'] };
  const r = new Redis(env.redisUrl);
  await r.flushdb();
  r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false }));
  await app.init();
  for (const [k, mobile, kind] of [['customer', SEED.customer, 'customer'], ['v0', SEED.vendors[0], 'vendor'], ['v1', SEED.vendors[1], 'vendor'], ['v2', SEED.vendors[2], 'vendor'], ['hq', SEED.hqAdmin, 'staff'], ['admin', SEED.chnAdmin, 'staff'], ['exec', SEED.chnExec, 'staff'], ['tpt', SEED.tptAdmin, 'staff']]) {
    const s = await request(app.getHttpServer()).post('/api/v1/auth/otp/send').send({ mobile });
    tokens[k] = (await request(app.getHttpServer()).post('/api/v1/auth/otp/verify').send({ mobile, code: s.body.devCode, app: kind, deviceId: 't' })).body.accessToken;
  }
  addressId = (await send('post', 'addresses', 'customer', { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }).expect(201)).body.id;
});
afterAll(() => app.close());

describe('work over several days', () => {
  let id: string;
  const start = () => time(next(5), 10); // Friday
  const TOTAL = 3 * 450000;

  it('three rooms from Friday: Sunday is skipped, only mornings fit, the price comes in three parts', async () => {
    const free = (await send('get', `slots?addressId=${addressId}&items=${text([V.room, 3])}&date=${next(5)}`, 'customer').expect(200)).body;
    expect(free.filter((x: any) => x.available).map((x: any) => istParts(new Date(x.start)).minutes / 60)).toEqual([8, 10, 12]);
    expect(free[1].days).toBe(3);
    const sunday = (await send('get', `slots?addressId=${addressId}&items=${text([V.room, 3])}&date=${next(0)}`, 'customer').expect(200)).body;
    expect(sunday.some((x: any) => x.available)).toBe(false);

    const r = await checkout([[V.room, 3]], start());
    const [p] = r.quote.parts;
    expect(p).toMatchObject({ days: 3, totalPaise: TOTAL });
    expect(p.stages.map((x: any) => x.amountPaise)).toEqual([405000, 540000, 405000]);
    expect(istParts(new Date(p.slotEnd))).toMatchObject({ weekday: 1, minutes: 18 * 60 }); // Friday, Saturday, Monday
    expect(r.order).toMatchObject({ status: 'PENDING_PAYMENT', paymentMode: 'STAGES', days: 3, payNowPaise: 405000 });
    expect(r.payment.amountPaise).toBe(405000);
    id = r.order.id;
  });

  it('the advance books it; the vendor is busy on all days', async () => {
    await send('post', `orders/${id}/test-pay`, 'customer').expect(201);
    expect(await order(id)).toMatchObject({ status: 'BOOKED', payNowPaise: 0, paidPaise: 405000 });
    expect((await send('post', `orders/${id}/pay`, 'customer')).body.code).toBe('NOTHING_TO_PAY');
    await assign(id, 0).expect(409); // cannot paint
    await assign(id, 2).expect(201);
    const names = async (ymd: string) => (await send('get', `staff/available-vendors?lat=${at.lat}&lng=${at.lng}&items=${text([V.fan, 1])}&slotStart=${time(ymd, 10)}`, 'admin').expect(200)).body.map((x: any) => x.name);
    expect(await names(next(6, new Date(start()).getTime() > new Date(time(next(6), 10)).getTime() ? 1 : 0))).not.toContain('Karthik P');
  });

  it('half done needs a photo and makes the second part due; the customer sees the photos', async () => {
    await begin(id, 'v2');
    expect((await send('post', `vendor/jobs/${id}/collect`, 'v2', { amountPaise: 1000, method: 'CASH' })).body.code).toBe('NOTHING_TO_PAY');
    expect((await send('post', `vendor/jobs/${id}/stage`, 'v2')).body).toMatchObject({ code: 'PHOTOS_MISSING', details: ['PROGRESS'] });
    await photo(id, 'v2', 'BEFORE');
    await photo(id, 'v2', 'PROGRESS');
    expect((await send('post', `vendor/jobs/${id}/stage`, 'v2').expect(201)).body).toMatchObject({ payNowPaise: 540000, photos: { PROGRESS: 1 } });
    expect((await send('post', `vendor/jobs/${id}/stage`, 'v2')).body.code).toBe('INVALID_TRANSITION'); // the last part is the end of the work
    const o = await order(id);
    expect(o.stages.map((x: any) => x.state)).toEqual(['PAID', 'DUE', 'LATER']);
    expect(o.photos.map((x: any) => x.kind)).toEqual(['BEFORE', 'PROGRESS']);
    await send('get', `orders/${id}/photos/${o.photos[1].id}/file`, 'customer').expect(200);
    await send('get', `orders/${id}/photos/${o.photos[1].id}/file`, 'v2').expect(403);
    expect((await send('post', `vendor/jobs/${id}/collect`, 'v2', { amountPaise: 100, method: 'CASH' })).body).toMatchObject({ code: 'AMOUNT_MISMATCH', details: { duePaise: 540000 } });
    await send('post', `vendor/jobs/${id}/collect`, 'v2', { amountPaise: 540000, method: 'CASH' }).expect(201);
  });

  it('a changed amount moves the last part; earnings come only at the end', async () => {
    await send('post', `staff/orders/${id}/overrides`, 'admin', { changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 50000 }], reasonCode: 'GOODWILL', note: 'One wall less', fundedBy: 'ORG' }).expect(201);
    expect((await send('get', 'vendor/earnings', 'v2')).body.month.jobs).toBe(0);
    await photo(id, 'v2', 'AFTER');
    const done = (await send('post', `vendor/jobs/${id}/complete`, 'v2').expect(201)).body;
    expect(done.payNowPaise).toBe(TOTAL - 50000 - 945000);
    await send('post', `orders/${id}/test-pay`, 'customer').expect(201);
    const o = await order(id);
    expect(o).toMatchObject({ status: 'PAID', paidPaise: TOTAL - 50000, payNowPaise: 0 });
    expect(o.stages.every((x: any) => x.state === 'PAID')).toBe(true);
    expect(o.invoices).toHaveLength(1);
    await balanced();
  });

  it('booked by phone: no app payment, the vendor collects the advance when the work starts', async () => {
    const lead = await send('post', 'staff/leads', 'admin', { orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
    const o = (await send('post', `staff/leads/${lead.body.id}/convert`, 'admin', { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: cart([V.room, 2]), slotStart: time(next(2, 2), 8), membershipId: S.vendors[2].membershipId }).expect(201)).body;
    expect(o).toMatchObject({ status: 'ASSIGNED', days: 2, payNowPaise: 270000 });
    await begin(o.id, 'v2');
    await send('post', `vendor/jobs/${o.id}/collect`, 'v2', { amountPaise: 270000, method: 'CASH' }).expect(201);
    expect((await order(o.id)).payNowPaise).toBe(0);
  });

  it('HQ sets the parts; they must make 100; switched off, long work is refused', async () => {
    const put = (body: object) => send('put', 'staff/features/MULTI_DAY', 'hq', { orgId: S.orgs.CHN, ...body });
    expect((await put({ config: { milestones: [50, 40] } })).body.code).toBe('BAD_STAGES');
    await put({ config: { milestones: [50, 50] } }).expect(200);
    const q = await send('post', 'quotes', 'customer', { addressId, items: cart([V.room, 2]), slotStart: time(next(2, 3), 8) }).expect(201);
    expect(q.body.parts[0].stages.map((x: any) => x.pct)).toEqual([50, 50]);
    await put({ enabled: false }).expect(200);
    expect((await send('post', 'quotes', 'customer', { addressId, items: cart([V.room, 2]), slotStart: time(next(2, 3), 8) })).body.code).toBe('JOB_TOO_LONG');
    await put({ enabled: true, config: { milestones: [30, 40, 30] } }).expect(200);
  });
});

describe('one cart, several vendors', () => {
  const when = () => time(next(3, 4), 10);

  it('one person who can do both comes alone', async () => {
    const r = await checkout([[V.fan, 1], [V.tap, 1]], when());
    expect(r.orders).toHaveLength(1);
    expect(r.quote.parts).toHaveLength(1);
    await send('post', `orders/${r.order.id}/cancel`, 'customer', { feePaise: 0 }).expect(201);
  });

  it('otherwise one order per trade, seen together, paid with one payment', async () => {
    const r = await checkout([[V.room, 1], [V.tap, 1]], when(), 'ONLINE_PREPAID');
    expect(r.orders).toHaveLength(2);
    expect(r.payment.amountPaise).toBe(450000 + 14900);
    expect(r.payment.group).toBe(true);
    expect(r.order.related).toEqual([expect.objectContaining({ how: 'SAME_CART' })]);
    const [a, b] = r.orders.map((o: any) => o.id);
    await send('post', `orders/${r.order.id}/test-pay`, 'customer', { group: true }).expect(201);
    expect((await order(a)).status).toBe('BOOKED');
    expect((await order(b)).status).toBe('BOOKED');
    expect((await order(a)).paidPaise + (await order(b)).paidPaise).toBe(464900);
    expect((await sql('select count(*)::int n, count(distinct gateway_payment_id)::int d from payments where order_id = any($1)', [[a, b]]))[0]).toEqual({ n: 2, d: 1 });
    // each part goes its own way
    await send('post', `orders/${b}/cancel`, 'customer', { feePaise: 0 }).expect(201);
    expect((await order(a)).status).toBe('BOOKED');
    await send('post', `orders/${a}/cancel`, 'customer', { feePaise: 0 }).expect(201);
    await balanced();
  });

  it('is offered only when different people are free; the branch can switch it off', async () => {
    const slotsOf = async (ymd: string) => (await send('get', `slots?addressId=${addressId}&items=${text([V.room, 1], [V.tap, 1])}&date=${ymd}`, 'customer').expect(200)).body;
    const ymd = next(3, 5);
    expect((await slotsOf(ymd))[1]).toMatchObject({ available: true, parts: 2 });
    await send('post', 'vendor/leaves', 'v2', { from: ymd, to: ymd }).expect(201);
    expect((await slotsOf(ymd))[1].available).toBe(false);
    await send('put', 'staff/features/CART_SPLIT', 'hq', { orgId: S.orgs.CHN, enabled: false }).expect(200);
    expect((await slotsOf(next(4, 5)))[1].available).toBe(false);
    await send('put', 'staff/features/CART_SPLIT', 'hq', { orgId: S.orgs.CHN, enabled: true }).expect(200);
  });

  it('on the phone too: the office may let the system find everybody, or choose one who can do all', async () => {
    const convert = async (membershipId?: string) => {
      const lead = await send('post', 'staff/leads', 'admin', { orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
      return send('post', `staff/leads/${lead.body.id}/convert`, 'admin', { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: cart([V.room, 1], [V.tap, 1]), slotStart: time(next(4, 6), 10), membershipId });
    };
    expect((await convert(S.vendors[2].membershipId)).body.code).toBe('SLOT_UNAVAILABLE');
    const o = (await convert().then((r) => r.body));
    expect(o.related).toHaveLength(1);
  });
});

describe('free visit under warranty', () => {
  let first: string;
  let earned: number;
  const total = 19900;
  beforeAll(async () => {
    const r = await checkout([[V.fan, 1]], time(next(2, 7), 10));
    first = r.order.id;
    await assign(first, 0).expect(201);
    await begin(first, 'v0');
    await photo(first, 'v0', 'BEFORE');
    await photo(first, 'v0', 'AFTER');
    await send('post', `vendor/jobs/${first}/complete`, 'v0').expect(201);
    await send('post', `vendor/jobs/${first}/collect`, 'v0', { amountPaise: total, method: 'CASH' }).expect(201);
    earned = (await send('get', 'vendor/earnings', 'v0')).body.earnedPaise;
  });
  const again = (body: object, who = 'exec') => send('post', `staff/orders/${first}/revisit`, who, { slotStart: time(next(3, 7), 10), sameVendor: true, payPaise: 0, ...body });

  it('same vendor puts it right for nothing: no price, no fee, no bill', async () => {
    await again({}, 'tpt').expect(404);
    const o = (await again({}).expect(201)).body;
    expect(o).toMatchObject({ kind: 'REVISIT', status: 'ASSIGNED', totalPaise: 0, channel: 'WARRANTY', related: [expect.objectContaining({ id: first, how: 'FIRST' })] });
    expect((await again({})).body.code).toBe('REVISIT_OPEN');
    expect((await order(first)).related).toEqual([expect.objectContaining({ id: o.id, how: 'REVISIT' })]);
    await begin(o.id, 'v0');
    await photo(o.id, 'v0', 'BEFORE');
    await photo(o.id, 'v0', 'AFTER');
    await send('post', `vendor/jobs/${o.id}/complete`, 'v0').expect(201);
    expect(await order(o.id)).toMatchObject({ status: 'PAID', invoices: [], payNowPaise: 0 });
    expect((await send('get', 'vendor/earnings', 'v0')).body.earnedPaise).toBe(earned);
  });

  it('another vendor is paid by the branch, and head office’s share does not change', async () => {
    const hq = async () => (await send('get', `staff/finance/balances?orgId=${S.orgs.CHN}`, 'admin')).body;
    const before = await hq();
    const o = (await again({ sameVendor: false, payPaise: 10000, slotStart: time(next(4, 7), 10) }).expect(201)).body;
    await assign(o.id, 1).expect(201);
    expect((await send('get', `vendor/jobs/${o.id}`, 'v1').expect(200)).body.earningsPaise).toBe(10000);
    await begin(o.id, 'v1');
    await photo(o.id, 'v1', 'BEFORE');
    await photo(o.id, 'v1', 'AFTER');
    await send('post', `vendor/jobs/${o.id}/complete`, 'v1').expect(201);
    expect((await send('get', 'vendor/earnings', 'v1')).body.earnedPaise).toBe(10000);
    const after = await hq();
    expect(after.orgCommissionPaise).toBe(before.orgCommissionPaise - 10000);
    expect(after.hqPayablePaise).toBe(before.hqPayablePaise);
    await balanced();
  });

  it('not free any more when the warranty is over, and leaves nothing behind when the vendor is busy', async () => {
    const slot = time(next(2, 8), 10);
    const other = await checkout([[V.sw, 1]], slot);
    await assign(other.order.id, 0).expect(201);
    expect((await again({ slotStart: slot })).body.code).toBe('VENDOR_NOT_AVAILABLE');
    expect((await again({ slotStart: time(next(2, 8), 14) })).status).toBe(201); // the failed try did not block this one
    await sql(`update orders set status = 'CANCELLED' where parent_order_id = $1`, [first]);
    await sql(`update orders set slot_end = now() - interval '60 days' where id = $1`, [first]);
    expect((await again({})).body.code).toBe('WARRANTY_OVER');
  });
});
