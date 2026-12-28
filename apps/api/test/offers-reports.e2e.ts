/** Codes, photo requests, changing a branch's area, the accountant's reports and papers that run out. */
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
import { NotificationsService } from '../src/core/notifications.service';
import { istParts, istToUtc } from '../src/core/geo';
import { csv } from '../src/modules/admin/reports.service';
import { AccountService } from '../src/modules/auth/account.service';
import { cashCountsAtOnce } from './helpers';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';

jest.setTimeout(60000);
let app: INestApplication;
let S: Record<string, any>;
let addressId: string;
let fan: string;
let room: string;
let tap: string;
const tokens: Record<string, string> = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = { lat: 13.0418, lng: 80.2341 };
const day = (n: number) => istParts(new Date(Date.now() + n * 86400000)).ymd;
const slot = (n: number, h: number) => istToUtc(day(n), h).toISOString();
const month = day(0).slice(0, 7);
const send = (m: 'get' | 'post' | 'put', path: string, who?: string, body?: object) => {
  const r = request(app.getHttpServer())[m](`/api/v1/${path}`).set(who ? { Authorization: `Bearer ${tokens[who]}` } : {});
  return body ? r.send(body) : r;
};
const sql = async (q: string, v: unknown[] = []) => {
  const c = new Client({ connectionString: env.databaseOwnerUrl });
  await c.connect();
  const r = await c.query(q, v);
  await c.end();
  return r.rows;
};
const login = async (mobile: string, kind: string) => {
  const s = await send('post', 'auth/otp/send', undefined, { mobile }).expect(201);
  return (await send('post', 'auth/otp/verify', undefined, { mobile, code: s.body.devCode, app: kind, deviceId: 't' }).expect(201)).body.accessToken;
};
const quote = (who: string, address: string, couponCode?: string, items: [string, number][] = [[fan, 1]], slotStart?: string) =>
  send('post', 'quotes', who, { addressId: address, items: items.map(([variantId, qty]) => ({ variantId, qty })), couponCode, slotStart });
const coupon = (who: string, b: object) => send('post', 'staff/coupons', who, { code: 'WELCOME50', kind: 'FLAT', value: 5000, minOrderPaise: 0, from: day(0), to: day(10), usesPerCustomer: 1, firstOrderOnly: false, ...b });
async function finish(id: string, who: string) {
  await send('post', `vendor/jobs/${id}/on-the-way`, who).expect(201);
  await send('post', `vendor/jobs/${id}/arrived`, who, at).expect(201);
  const [{ start_otp }] = await sql('select start_otp from orders where id = $1', [id]);
  await send('post', `vendor/jobs/${id}/start`, who, { otp: start_otp }).expect(201);
  for (const kind of ['BEFORE', 'AFTER'])
    await send('post', `vendor/jobs/${id}/photos`, who).field('kind', kind).field('lat', at.lat).field('lng', at.lng).field('takenAt', new Date().toISOString()).attach('file', PNG, 'p.png').expect(201);
  const o = (await send('post', `vendor/jobs/${id}/complete`, who).expect(201)).body;
  await send('post', `vendor/jobs/${id}/collect`, who, { amountPaise: o.payNowPaise, method: 'CASH' }).expect(201);
}

beforeAll(async () => {
  await migrate(env.databaseOwnerUrl, false);
  S = await seed(env.databaseOwnerUrl, false);
  await cashCountsAtOnce(env.databaseOwnerUrl);
  fan = S.catalog.fanRepair.variants['ceiling-fan-repair'];
  room = S.catalog.paintSvc.variants['one-room-paint'];
  tap = S.catalog.tapSvc.variants['tap-repair'];
  const r = new Redis(env.redisUrl);
  await r.flushdb();
  r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false }));
  await app.init();
  for (const [k, m, a] of [['customer', SEED.customer, 'customer'], ['c2', '9866666666', 'customer'], ['v0', SEED.vendors[0], 'vendor'], ['hq', SEED.hqAdmin, 'staff'], ['admin', SEED.chnAdmin, 'staff'], ['exec', SEED.chnExec, 'staff'], ['tpt', SEED.tptAdmin, 'staff']]) tokens[k] = await login(m, a);
  addressId = (await send('post', 'addresses', 'customer', { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }).expect(201)).body.id;
});
afterAll(() => app.close());

describe('codes', () => {
  let addr2: string;

  it('a branch may make its own within HQ’s limits; only HQ for everybody', async () => {
    await coupon('exec', { orgId: S.orgs.CHN }).expect(403);
    expect((await coupon('admin', {})).body.code).toBe('HQ_ONLY');
    await coupon('admin', { orgId: S.orgs.TPT }).expect(403);
    expect((await coupon('admin', { orgId: S.orgs.CHN, value: 90000 })).body.code).toBe('OUT_OF_LIMIT');
    expect((await coupon('admin', { orgId: S.orgs.CHN, kind: 'PERCENT', value: 40, maxPaise: 10000 })).body.code).toBe('OUT_OF_LIMIT');
    expect((await coupon('admin', { orgId: S.orgs.CHN, kind: 'PERCENT', value: 10 })).body.code).toBe('COUPON_VALUE');
    await coupon('admin', { orgId: S.orgs.CHN, code: 'chennai10', kind: 'PERCENT', value: 10, maxPaise: 30000, minOrderPaise: 15000 }).expect(201);
    expect((await coupon('hq', { code: 'CHENNAI10' })).body.code).toBe('CODE_TAKEN');
    await coupon('hq', { totalUses: 1, firstOrderOnly: true }).expect(201);
    expect((await send('get', 'staff/coupons', 'tpt').expect(200)).body.map((c: any) => c.code)).toEqual(['WELCOME50']);
  });

  it('tells why a code does not work', async () => {
    addr2 = (await send('post', 'addresses', 'c2', { line1: '2 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }).expect(201)).body.id;
    expect((await quote('customer', addressId, 'NOSUCH')).body.code).toBe('COUPON_UNKNOWN');
    const q = (await quote('customer', addressId, ' chennai10 ').expect(201)).body;
    expect(q).toMatchObject({ coupon: 'CHENNAI10', subtotalPaise: 19900, discountPaise: 1990, totalPaise: 17910 });
    expect((await quote('customer', addressId, 'CHENNAI10', [[tap, 1]])).body).toMatchObject({ code: 'COUPON_MIN', details: { minPaise: 15000 } });
    await sql(`update coupons set to_ts = now() - interval '1 minute' where code = 'CHENNAI10'`);
    expect((await quote('customer', addressId, 'CHENNAI10')).body.code).toBe('COUPON_OVER');
    await sql(`update coupons set to_ts = now() + interval '9 days' where code = 'CHENNAI10'`);
  });

  it('the last use goes to one person, even when two book together; a cancelled booking gives it back', async () => {
    const [a, b] = await Promise.all([quote('customer', addressId, 'WELCOME50'), quote('c2', addr2, 'WELCOME50')]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const go = (who: string, q: any, address: string, h: number) => send('post', 'orders', who, { quoteId: q.body.quoteId, addressId: address, slotStart: slot(3, h), paymentMode: 'PAY_AFTER' });
    const both = await Promise.all([go('customer', a, addressId, 10), go('c2', b, addr2, 12)]);
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(both.find((x) => x.status === 409)!.body.code).toBe('COUPON_OVER');
    const won = both[0].status === 201 ? 'customer' : 'c2';
    const o = both.find((x) => x.status === 201)!.body.order;
    expect(o).toMatchObject({ discountPaise: 5000, totalPaise: 14900 });
    await send('post', `orders/${o.id}/cancel`, won, { feePaise: 0 }).expect(201);
    await quote(won, won === 'c2' ? addr2 : addressId, 'WELCOME50').expect(201);
    expect((await send('get', 'staff/coupons', 'hq')).body.find((c: any) => c.code === 'WELCOME50').used).toBe(0);
  });

  it('is shared fairly when the cart needs two vendors, also in the parts of long work', async () => {
    await coupon('hq', { code: 'BIGWORK', kind: 'PERCENT', value: 10, maxPaise: 100001 }).expect(201);
    const at10 = slot([1, 2, 3, 4, 5, 6, 7].find((n) => n > 1 && [1, 2, 3, 4].includes(istParts(new Date(Date.now() + n * 86400000)).weekday))!, 10);
    const q = (await quote('customer', addressId, 'BIGWORK', [[room, 2], [tap, 1]], at10).expect(201)).body;
    expect(q.parts).toHaveLength(2);
    expect(q.parts.reduce((a: number, p: any) => a + p.totalPaise, 0)).toBe(q.totalPaise);
    const paint = q.parts.find((p: any) => p.stages);
    expect(paint.stages.reduce((a: number, s: any) => a + s.amountPaise, 0)).toBe(paint.totalPaise);
    const r = (await send('post', 'orders', 'customer', { quoteId: q.quoteId, addressId, slotStart: at10, paymentMode: 'PAY_AFTER' }).expect(201)).body;
    expect(r.orders.map((o: any) => o.totalPaise).sort()).toEqual(q.parts.map((p: any) => p.totalPaise).sort());
    expect((await quote('customer', addressId, 'BIGWORK')).body.code).toBe('COUPON_USED'); // both orders are one use
    for (const o of r.orders) await send('post', `orders/${o.id}/cancel`, 'customer', { feePaise: 0 }).expect(201);
  });

  it('the vendor earns the same; the branch bears it; stopping works at once', async () => {
    const lead = await send('post', 'staff/leads', 'admin', { orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
    const o = (await send('post', `staff/leads/${lead.body.id}/convert`, 'admin', { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: [{ variantId: fan, qty: 1 }], slotStart: slot(2, 10), membershipId: S.vendors[0].membershipId, couponCode: 'CHENNAI10' }).expect(201)).body;
    expect(o).toMatchObject({ totalPaise: 17910, commissionPaise: 19900 * 0.2 - 1990 });
    await finish(o.id, 'v0');
    expect((await send('get', 'vendor/earnings', 'v0')).body.earnedPaise).toBe(19900 * 0.8);
    const [k] = (await send('get', 'staff/coupons', 'admin')).body.filter((c: any) => c.code === 'CHENNAI10');
    expect(k).toMatchObject({ used: 1, givenPaise: 1990 });
    await send('post', `staff/coupons/${k.id}/active`, 'admin', { active: false }).expect(201);
    expect((await quote('c2', addr2, 'CHENNAI10')).body.code).toBe('COUPON_UNKNOWN');
  });
});

describe('photo request', () => {
  it('goes to the branch of the place; only its office sees the pictures; four at most', async () => {
    await send('post', 'photo-requests', undefined, { ...at }).expect(401);
    const id = (await send('post', 'photo-requests', 'c2', { ...at, text: 'Water comes from here' }).expect(201)).body.leadId;
    const add = (who = 'c2', data = PNG) => send('post', `photo-requests/${id}/photos`, who).attach('file', data, 'a.png');
    await add('customer').expect(404);
    expect((await add('c2', Buffer.from('this is not a picture'))).body.code).toBe('BAD_FILE');
    for (let n = 1; n <= 4; n++) expect((await add().expect(201)).body.photos).toBe(n);
    expect((await add()).body.code).toBe('TOO_MANY_PHOTOS');
    const l = (await send('get', 'staff/leads?status=NEW', 'exec').expect(200)).body.find((x: any) => x.id === id);
    expect(l).toMatchObject({ source: 'PHOTO', photos: 4, context: { text: 'Water comes from here' } });
    expect(JSON.stringify(l)).not.toContain('fileKey');
    await send('get', `staff/leads/${id}/photos/3`, 'exec').expect(200);
    await send('get', `staff/leads/${id}/photos/3`, 'tpt').expect(404);
    await send('get', `staff/leads/${id}/photos/4`, 'exec').expect(404);
  });
});

describe('messages about a job', () => {
  it('ready sentences and words both ways, no numbers, only the two people and only while the job is on', async () => {
    const lead = await send('post', 'staff/leads', 'admin', { orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
    const o = (await send('post', `staff/leads/${lead.body.id}/convert`, 'admin', { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: [{ variantId: fan, qty: 1 }], slotStart: slot(4, 10), membershipId: S.vendors[0].membershipId }).expect(201)).body;
    const path = (who: string) => (who === 'v0' ? `vendor/jobs/${o.id}/messages` : `orders/${o.id}/messages`);
    const say = (who: string, b: object) => send('post', path(who), who, b);
    const pushes = () => app.get(NotificationsService).sent.filter((m) => m.key === 'chat.customer').length;
    await say('v0', { preset: 'LATE' }).expect(201);
    await say('v0', { text: 'Is there a ladder at home? Reaching by 10.30' }).expect(201);
    expect(pushes()).toBe(1); // not one push per message
    expect((await send('get', `orders/${o.id}`, 'customer')).body.chat).toEqual({ open: true, unread: 2 });
    const l = (await send('get', path('customer'), 'customer').expect(200)).body;
    expect(l.messages.map((m: any) => [m.preset, m.mine])).toEqual([['LATE', false], [null, false]]);
    expect((await send('get', `orders/${o.id}`, 'customer')).body.chat.unread).toBe(0);
    for (const text of ['Call 98000 00001', '98-00-00-00-01', '௯௮௦௦௦௦௦௦௦௧', '९८००० ०००००', 'pay me@okaxis', 'see www.x.in', '98 and then 000 and 00001'])
      expect((await say('customer', { text })).body.code).toBe('CHAT_CONTACT');
    await say('customer', { text: '98000' }).expect(201);
    expect((await say('customer', { text: '00001' })).body.code).toBe('CHAT_CONTACT'); // cut in two
    expect((await say('customer', { preset: 'LATE' })).body.code).toBe('CHAT_EMPTY'); // the vendor's sentence
    await say('c2', { text: 'hello' }).expect(404);
    expect((await send('get', `staff/orders/${o.id}/messages`, 'exec').expect(200)).body).toHaveLength(3);
    await send('get', `staff/orders/${o.id}/messages`, 'tpt').expect(404);
    await send('put', 'staff/features/CHAT', 'hq', { orgId: S.orgs.CHN, enabled: false }).expect(200);
    expect((await say('v0', { preset: 'OK' })).body.code).toBe('CHAT_CLOSED');
    expect((await send('get', `orders/${o.id}`, 'customer')).body.chat).toBeNull();
    await send('put', 'staff/features/CHAT', 'hq', { orgId: S.orgs.CHN, enabled: true }).expect(200);
    await send('post', `orders/${o.id}/cancel`, 'customer', { feePaise: 0 }).expect(201);
    expect((await say('v0', { preset: 'OK' })).body.code).toBe('CHAT_CLOSED');
    expect((await send('get', path('customer'), 'customer').expect(200)).body).toMatchObject({ open: false });
  });
});

describe('area of a branch', () => {
  it('grows and shrinks, but never into a neighbour', async () => {
    const put = (b: object, who = 'hq') => send('put', `staff/branches/${S.orgs.CHN}/area`, who, { pincodes: ['600017'], lat: 13.05, lng: 80.24, radiusKm: 12, ...b });
    await put({}, 'admin').expect(403);
    expect((await put({ pincodes: ['600017', '517501'] })).body).toMatchObject({ code: 'AREA_TAKEN', details: ['517501'] });
    expect((await put({ lat: 13.63, lng: 79.42 })).body.code).toBe('AREA_TAKEN');
    const far = { lat: 13.05, lng: 80.12 }; // 13 km west
    const served = async () => (await send('get', `serviceability?lat=${far.lat}&lng=${far.lng}`)).body.served;
    await put({ radiusKm: 20 }).expect(200);
    expect(await served()).toBe(true);
    const b = (await send('get', 'staff/branches', 'hq').expect(200)).body.find((x: any) => x.code === 'CHN');
    expect(b.area.radiusKm).toBeCloseTo(20, 0);
    expect(b.area.lat).toBeCloseTo(13.05, 3);
    await put({ radiusKm: 8 }).expect(200);
    expect(await served()).toBe(false);
  });
});

describe('reports', () => {
  it('GST: bills, notes and sums of the month; the sheet opens safely', async () => {
    const r = (await send('get', `staff/reports/gst?orgId=${S.orgs.CHN}&month=${month}`, 'admin').expect(200)).body;
    expect(r.docs).toHaveLength(1);
    expect(r).toMatchObject({ gstin: '33AAAAA0000A1Z5', totalPaise: 17910, rates: [{ rate: 18, totalPaise: 17910 }] });
    expect(r.taxablePaise + r.taxPaise).toBe(17910);
    const [{ id }] = await sql(`select id from orders where status = 'PAID' and org_id = $1`, [S.orgs.CHN]);
    await send('post', `staff/orders/${id}/overrides`, 'admin', { changes: [{ action: 'ORDER_DISCOUNT', discountPaise: 2990 }], reasonCode: 'GOODWILL', note: 'late', fundedBy: 'ORG' }).expect(201);
    const after = (await send('get', `staff/reports/gst?orgId=${S.orgs.CHN}&month=${month}`, 'admin')).body;
    expect(after.docs.map((d: any) => d.kind).sort()).toEqual(['CREDIT_NOTE', 'INVOICE']);
    expect(after.totalPaise).toBe(16910);
    await sql(`update users set name = '=HYPERLINK("x")' where mobile = $1`, [SEED.customer]);
    const f = await send('get', `staff/reports/gst.csv?orgId=${S.orgs.CHN}&month=${month}`, 'admin').expect(200);
    expect(f.headers['content-type']).toContain('text/csv');
    expect(f.text.split('\r\n').filter(Boolean)).toHaveLength(3);
    expect(csv([['=1+1', 'a,b', 'say "hi"', -5]]).toString()).toBe('\ufeff\'=1+1,"a,b","say ""hi""",-5\r\n');
    await send('get', `staff/reports/gst?orgId=${S.orgs.CHN}&month=${month}`, 'exec').expect(403);
    await send('get', `staff/reports/gst?orgId=${S.orgs.CHN}&month=${month}`, 'tpt').expect(403);
    expect((await send('get', `staff/reports/gst?orgId=${S.orgs.CHN}&month=2026-13`, 'admin')).body.code).toBe('BAD_DATES');
  });

  it('settlement: opening, share, paid and closing fit together and equal the ledger', async () => {
    const get = async () => (await send('get', `staff/reports/settlement?orgId=${S.orgs.CHN}&month=${month}`, 'admin').expect(200)).body;
    const due = async () => (await send('get', `staff/finance/settlement?orgId=${S.orgs.CHN}`, 'admin')).body.duePaise;
    const s = await get();
    expect(s.sharePaise).toBeGreaterThan(0);
    expect(s.closePaise).toBe(await due());
    expect(s.orders.reduce((a: number, o: any) => a + o.sharePaise, 0) + s.otherPaise).toBe(s.sharePaise);
    expect(s.otherPaise).toBeLessThan(0); // the discount given afterwards
    await send('post', 'staff/finance/transfers', 'hq', { id: '33333333-3333-4333-8333-333333333333', orgId: S.orgs.CHN, party: 'HQ', direction: 'OUT', amountPaise: 100, method: 'BANK', reference: 'NEFT77', paidOn: day(0) }).expect(201);
    const t = await get();
    expect(t.paidPaise).toBe(100);
    expect(t.payments).toEqual([expect.objectContaining({ reference: 'NEFT77', amountPaise: 100 })]);
    expect(t.closePaise).toBe(await due());
    const pdf = await send('get', `staff/reports/settlement.pdf?orgId=${S.orgs.CHN}&month=${month}`, 'admin').buffer(true).parse((r, cb) => { const d: Buffer[] = []; r.on('data', (b: Buffer) => d.push(b)); r.on('end', () => cb(null, Buffer.concat(d))); }).expect(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain(`settlement-CHN-${month}.pdf`);
  });

  it('income tax: only for vendors over the free amount, with HQ’s rate', async () => {
    const y = Number(day(0).slice(0, 4)) - (Number(day(0).slice(5, 7)) < 4 ? 1 : 0);
    const get = async () => (await send('get', `staff/reports/tds?orgId=${S.orgs.CHN}&year=${y}`, 'admin').expect(200)).body;
    expect((await get()).vendors).toEqual([expect.objectContaining({ name: 'Murugan K', jobs: 1, grossPaise: 16910, over: false, taxPaise: 0 })]);
    await send('put', 'staff/features/TDS', 'hq', { orgId: S.orgs.CHN, config: { freePaise: 10000, ratePct: 1 } }).expect(200);
    expect((await get()).vendors[0]).toMatchObject({ over: true, taxPaise: 169 });
    await send('get', `staff/reports/tds.csv?orgId=${S.orgs.CHN}&year=${y}`, 'admin').expect(200);
  });
});

describe('papers that run out', () => {
  it('reminds the vendor twice, shows the office, and takes the new one', async () => {
    const notes = app.get(NotificationsService);
    const count = () => notes.sent.filter((m) => m.key === 'vendor.paper_expiring').length;
    await send('post', 'vendor/documents', 'v0').field('type', 'POLICE').attach('file', PNG, 'p.png').expect(201);
    await send('post', `staff/vendors/${S.vendors[0].membershipId}/decision`, 'admin', { approve: true }).expect(201);
    const doc = (await send('get', `staff/vendors/${S.vendors[0].membershipId}`, 'admin')).body.documents[0];
    expect(doc).toMatchObject({ type: 'POLICE', status: 'APPROVED', expiresOn: null });
    const set = (expiresOn: string, who = 'admin') => send('put', `staff/vendor-documents/${doc.id}/expiry`, who, { expiresOn });
    await set(day(20), 'tpt').expect(404);
    await set(day(90)).expect(200);
    const run = () => app.get(AccountService).housekeeping();
    await run();
    expect(count()).toBe(0);
    await set(day(20)).expect(200);
    await run();
    await run();
    expect(count()).toBe(1);
    expect((await send('get', 'staff/dashboard', 'admin')).body.attention.papers).toBe(1);
    expect((await send('get', 'staff/papers', 'admin')).body).toEqual([expect.objectContaining({ name: 'Murugan K', type: 'POLICE', over: false })]);
    await sql(`update vendor_documents set expires_on = $1, reminded_at = now() - interval '15 days'`, [day(5)]);
    await run();
    await run();
    expect(count()).toBe(2);
    await sql(`update vendor_documents set expires_on = $1`, [day(-1)]);
    expect((await send('get', 'staff/papers', 'admin')).body[0].over).toBe(true);
    await send('post', 'vendor/documents', 'v0').field('type', 'POLICE').attach('file', PNG, 'p.png').expect(201);
    expect((await send('get', 'staff/papers', 'admin')).body).toEqual([expect.objectContaining({ fresh: true, over: false })]);
    const fresh = (await send('get', `staff/vendors/${S.vendors[0].membershipId}`, 'admin')).body.documents.find((d: any) => d.status === 'PENDING');
    const v = (await send('post', `staff/vendors/${S.vendors[0].membershipId}/decision`, 'admin', { approve: false, reason: 'Not clear', rejectDocumentIds: [fresh.id] }).expect(201)).body;
    expect(v.kycStatus).toBe('APPROVED'); // still works; only this paper is sent again
    expect((await send('get', 'staff/papers', 'admin')).body).toEqual([]);
  });
});
