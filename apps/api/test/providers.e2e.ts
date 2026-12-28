/**
 * The adapters for MSG91, Firebase, Exotel and Razorpay against a local server that answers like they do (by their
 * documentation). Proves what we send, what we do with answers, errors, silence and repeated webhooks. It cannot prove
 * that a real account is set up right: head office's Connections page does that.
 */
process.env.OTP_MAX_SENDS_PER_IP_PER_HOUR = '1000';
process.env.OTP_MAX_SENDS_PER_HOUR = '50';

import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { createVerify, generateKeyPairSync, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import Redis from 'ioredis';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { env } from '../src/config';
import { hmacSha256Hex } from '../src/core/crypto';
import { istParts, istToUtc } from '../src/core/geo';
import { inNight } from '../src/modules/orders/calls.service';
import { migrate } from '../../../scripts/migrate';
import { seed, SEED } from '../../../scripts/seed';

jest.setTimeout(60000);
interface Seen { method: string; path: string; query: URLSearchParams; headers: IncomingMessage['headers']; body: any }
type Answer = { status?: number; body?: unknown } | 'hang' | undefined;

let app: INestApplication;
let provider: Server;
let S: Record<string, any>;
let seen: Seen[] = [];
let count = 0;
/** Answers for the next requests whose path contains the key; the usual answer comes when it returns undefined. */
let special: Record<string, (s: Seen) => Answer> = {};
const paid: Record<string, any> = {}; // Razorpay's payments by id
const refunds = new Map<string, any>(); // by idempotency key
const tokens: Record<string, string> = {};
const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | undefined | Promise<T | undefined>, ms = 8000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) {
    const v = await fn();
    if (v) return v;
  }
  throw new Error('waited too long');
};
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const api = () => request(app.getHttpServer());
const post = (path: string, who?: string, body: object = {}) => api().post(`/api/v1/${path}`).set(who ? as(who) : {}).send(body);
const get = (path: string, who: string) => api().get(`/api/v1/${path}`).set(as(who));
const slot = (n: number, h: number) => istToUtc(istParts(new Date(Date.now() + n * 86400000)).ymd, h).toISOString();
const sql = async (q: string, v: unknown[] = []) => {
  const c = new Client({ connectionString: env.databaseOwnerUrl });
  await c.connect();
  const r = await c.query(q, v);
  await c.end();
  return r.rows;
};

function usual(s: Seen): { status?: number; body: any } {
  if (s.path === '/api/v5/otp' || s.path === '/api/v5/otp/retry' || s.path === '/api/v5/flow') return { body: { type: 'success', message: 'ok' } };
  if (s.path === '/token') return { body: { access_token: 'ya29.test', expires_in: 3600 } };
  if (s.path.endsWith('messages:send')) return { body: { name: 'projects/demo/messages/1' } };
  if (s.path.endsWith('/Calls/connect.json')) return { body: { Call: { Sid: `call${++count}`, Status: 'in-progress' } } };
  if (s.path === '/v1/orders') return { body: { id: `order_T${String(++count).padStart(8, '0')}`, status: 'created' } };
  let m = /^\/v1\/orders\/(\w+)\/payments$/.exec(s.path);
  if (m) return { body: { items: Object.values(paid).filter((p) => p.order_id === m![1]) } };
  m = /^\/v1\/payments\/(\w+)\/capture$/.exec(s.path);
  if (m) return { body: (paid[m[1]] = { ...paid[m[1]], status: 'captured' }) };
  m = /^\/v1\/payments\/(\w+)\/refund$/.exec(s.path);
  if (m) {
    const k = String(s.headers['x-refund-idempotency']);
    if (!refunds.has(k)) refunds.set(k, { id: `rfnd_T${refunds.size}`, status: 'processed', amount: s.body.amount, payment_id: m[1] });
    return { body: refunds.get(k) };
  }
  m = /^\/v1\/payments\/(\w+)$/.exec(s.path);
  if (m) return paid[m[1]] ? { body: paid[m[1]] } : { status: 400, body: { error: { description: 'The id provided does not exist' } } };
  return { status: 404, body: {} };
}

async function login(mobile: string, kind: string): Promise<string> {
  const sent = await post('auth/otp/send', undefined, { mobile }).expect(201);
  return (await post('auth/otp/verify', undefined, { mobile, code: sent.body.devCode, app: kind, deviceId: `d-${mobile}` }).expect(201)).body.accessToken;
}

beforeAll(async () => {
  provider = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const raw = Buffer.concat(chunks).toString();
      const json = (req.headers['content-type'] ?? '').includes('json');
      const s: Seen = { method: req.method!, path: url.pathname, query: url.searchParams, headers: req.headers, body: json && raw ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw) as any) };
      seen.push(s);
      const key = Object.keys(special).find((k) => s.path.includes(k));
      const a = (key && special[key](s)) || usual(s);
      if (a === 'hang') return void res.destroy();
      res.writeHead((a as any).status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify((a as any).body ?? {}));
    });
  }).listen(0);
  const base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  Object.assign(env.providers, {
    msg91Url: base, fcmUrl: base, exotelUrl: base, razorpayUrl: base,
    msg91AuthKey: 'msg-key',
    smsTemplates: { otp: { en: 'T_OTP_EN', ta: 'T_OTP_TA' }, 'order.assigned': { en: 'T_ASG_EN' }, 'order.on_the_way': { en: 'T_WAY_EN', ta: 'T_WAY_TA' } },
    fcm: { project_id: 'demo', client_email: 'push@demo.iam', private_key: keys.privateKey, token_uri: `${base}/token` },
    exotelSid: 'acme', exotelKey: 'k', exotelToken: 't', exotelCallerId: '08012345678', exotelWebhookSecret: 'long-secret',
    voiceFlows: { 'job.offer': { en: 'flow-en', ta: 'flow-ta' } },
  });
  Object.assign(env, { testPayments: false, publicApiUrl: 'https://api.example.in' });
  await migrate(env.databaseOwnerUrl, false);
  S = await seed(env.databaseOwnerUrl, false);
  const r = new Redis(env.redisUrl);
  await r.flushdb();
  r.disconnect();
  app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: false }));
  await app.init();
  for (const [k, m, a] of [['customer', SEED.customer, 'customer'], ['v0', SEED.vendors[0], 'vendor'], ['v1', SEED.vendors[1], 'vendor'], ['hq', SEED.hqAdmin, 'staff'], ['admin', SEED.chnAdmin, 'staff'], ['exec', SEED.chnExec, 'staff'], ['tpt', SEED.tptAdmin, 'staff']]) tokens[k] = await login(m, a);
});
afterAll(async () => {
  await app.close();
  provider.close();
});
beforeEach(() => {
  seen = [];
  special = {};
});

async function booked(n: number, h: number, who = 0): Promise<string> {
  const lead = await post('staff/leads', 'admin', { orgId: S.orgs.CHN, mobile: SEED.customer, source: 'PHONE' }).expect(201);
  const o = await post(`staff/leads/${lead.body.id}/convert`, 'admin', {
    address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.0418, lng: 80.2341 },
    items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }], slotStart: slot(n, h), membershipId: S.vendors[who].membershipId,
  }).expect(201);
  return o.body.id;
}
const webhook = (body: object, secret: string, code = 'CHN') => {
  const raw = JSON.stringify(body);
  return api().post(`/api/v1/payments/webhook/${code}`).set('content-type', 'application/json').set('x-razorpay-signature', hmacSha256Hex(secret, Buffer.from(raw))).send(raw);
};

describe('login codes (MSG91)', () => {
  it('sends our own code with the right template; voice reads the same code; a refusal is told to the person', async () => {
    const r = await post('auth/otp/send', undefined, { mobile: '9811111111', lang: 'ta' }).expect(201);
    expect(seen).toHaveLength(1);
    expect(Object.fromEntries(seen[0].query as any)).toEqual({ template_id: 'T_OTP_TA', mobile: '919811111111', otp: r.body.devCode, otp_length: '6', otp_expiry: '5' });
    expect(seen[0].headers.authkey).toBe('msg-key');
    await post('auth/otp/send', undefined, { mobile: '9811111111', lang: 'kn', channel: 'VOICE' }).expect(201);
    expect(seen[1].query.get('template_id')).toBe('T_OTP_EN'); // no Kannada template yet
    expect([seen[2].path, seen[2].query.get('retrytype')]).toEqual(['/api/v5/otp/retry', 'voice']);

    special = { '/otp': () => ({ body: { type: 'error', message: 'Insufficient balance for 919811111111' } }) };
    const no = await post('auth/otp/send', undefined, { mobile: '9811111111' }).expect(503);
    expect(no.body.code).toBe('SMS_FAILED');
    const p = (await get('staff/connections', 'hq').expect(200)).body.problems.MSG91.text;
    expect(p).toContain('Insufficient balance');
    expect(p).not.toContain('9811111111');
  });

  it('stops everyone at the daily limit, so nobody can run up the bill', async () => {
    const was = env.otpMaxSendsPerDay;
    env.otpMaxSendsPerDay = 1;
    expect((await post('auth/otp/send', undefined, { mobile: '9822222222' }).expect(429)).body.code).toBe('OTP_RATE_LIMIT');
    env.otpMaxSendsPerDay = was;
    expect(seen).toHaveLength(0);
  });
});

describe('messages', () => {
  const TOKEN = 'fcm-token-customer-0001-abcdef';

  it('without a phone app: SMS in the person’s language, with the start code; no template, no SMS', async () => {
    const o = await booked(1, 10);
    const sms = await until(() => seen.find((s) => s.path === '/api/v5/flow'));
    expect(sms.body).toMatchObject({ template_id: 'T_ASG_EN', recipients: [{ mobiles: `91${SEED.customer}`, no: expect.stringMatching(/^CHN-/) }] });
    seen = [];
    await post(`vendor/jobs/${o}/on-the-way`, 'v0').expect(201);
    const way = await until(() => seen.find((s) => s.path === '/api/v5/flow'));
    const code = (await get(`orders/${o}`, 'customer')).body.startOtp;
    expect(way.body).toMatchObject({ template_id: 'T_WAY_TA', recipients: [{ code }] });
    seen = [];
    await post(`orders/${o}/cancel`, 'customer', { feePaise: 10000 }).expect(201); // tells the vendor, but there is no template for it
    await sleep(600);
    expect(seen).toEqual([]);
  });

  it('with the app: push and no SMS; a dead phone is forgotten and SMS takes over; a short outage is tried again', async () => {
    await post('auth/push', 'customer', { token: TOKEN, deviceId: `d-${SEED.customer}`, platform: 'android' }).expect(201);
    const o = await booked(2, 10);
    const push = await until(() => seen.find((s) => s.path.endsWith('messages:send') && /ஆள் உறுதியானது/.test(s.body.message.notification.body)));
    expect(push.path).toBe('/v1/projects/demo/messages:send');
    expect(push.headers.authorization).toBe('Bearer ya29.test');
    expect(push.body.message).toMatchObject({ token: TOKEN, data: { url: `/order/${o}` }, android: { priority: 'HIGH', notification: { channel_id: 'updates' } } });
    // Google's side checks our signature with the public key
    const [h, c, sig] = seen.find((s) => s.path === '/token')!.body.assertion.split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(keys.publicKey, sig, 'base64url')).toBe(true);
    await sleep(300);
    expect(seen.filter((s) => s.path === '/api/v5/flow')).toEqual([]);

    seen = [];
    let n = 0;
    special = { 'messages:send': () => (n++ === 0 ? { status: 503, body: { error: { message: 'busy' } } } : undefined), '/flow': () => ({ status: 500 }) };
    await post(`vendor/jobs/${o}/on-the-way`, 'v0').expect(201);
    await until(() => (n >= 2 ? true : undefined));

    seen = [];
    special = { 'messages:send': () => ({ status: 404, body: { error: { message: 'gone', details: [{ errorCode: 'UNREGISTERED' }] } } }) };
    await booked(3, 10);
    await until(() => seen.find((s) => s.path === '/api/v5/flow'));
    expect(await sql('select 1 from push_devices where token = $1', [TOKEN])).toEqual([]);
  });

  it('a job offer rings a vendor without the app with a recorded call; one phone belongs to one person; logout stops it', async () => {
    const addressId = (await get('addresses', 'customer')).body[0].id;
    const q = await post('quotes', 'customer', { addressId, items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }] }).expect(201);
    await post('orders', 'customer', { quoteId: q.body.quoteId, addressId, slotStart: slot(4, 10), paymentMode: 'PAY_AFTER' }).expect(201);
    const ring = await until(() => seen.find((s) => s.path.endsWith('connect.json')));
    expect(ring.body.Url).toMatch(/acme\/exoml\/start_voice\/flow-/);

    const token = 'shared-phone-token-000000000001';
    await post('auth/push', 'v0', { token, deviceId: 'one-phone', platform: 'android' }).expect(201);
    await post('auth/push', 'v1', { token, deviceId: 'one-phone', platform: 'android' }).expect(201);
    expect(await sql('select u.mobile from push_devices d join users u on u.id = d.user_id where token = $1', [token])).toEqual([{ mobile: SEED.vendors[1] }]);
    const sent = await post('auth/otp/send', undefined, { mobile: SEED.vendors[1] });
    const pair = (await post('auth/otp/verify', undefined, { mobile: SEED.vendors[1], code: sent.body.devCode, app: 'vendor', deviceId: 'one-phone' })).body;
    await post('auth/logout', 'v1', { refreshToken: pair.refreshToken, deviceId: 'one-phone' }).expect(201);
    expect(await sql('select 1 from push_devices where token = $1', [token])).toEqual([]);
  });
});

describe('calls without numbers (Exotel)', () => {
  const day = async (record = false) => void (await sql(`update feature_settings set config = $1 where feature_key = 'CALLS'`, [JSON.stringify({ maxCallsPerOrder: 2, record })]));
  const fresh = async () => {
    const r = new Redis(env.redisUrl);
    const ks = await r.keys('feat*');
    if (ks.length) await r.del(...ks);
    r.disconnect();
  };

  it('rings the caller first, then the other; nobody gets a number; limits hold; the end is written down', async () => {
    await day();
    await fresh();
    const o = await booked(5, 10);
    expect((await get(`orders/${o}`, 'customer')).body.canCall).toBe(true);
    const r = await post(`orders/${o}/call`, 'customer').expect(201);
    expect(r.body).toEqual({ ringing: true });
    const c = seen.find((s) => s.path.endsWith('connect.json'))!;
    expect(c.path).toBe('/v1/Accounts/acme/Calls/connect.json');
    expect(c.headers.authorization).toBe(`Basic ${Buffer.from('k:t').toString('base64')}`);
    expect(c.body).toMatchObject({ From: `+91${SEED.customer}`, To: `+91${SEED.vendors[0]}`, CallerId: '08012345678', Record: 'false', StatusCallback: 'https://api.example.in/api/v1/calls/webhook/long-secret' });
    expect((await post(`orders/${o}/call`, 'customer')).body.code).toBe('CALL_RUNNING');
    await post(`orders/${o}/call`, 'v0').expect(403);
    await post(`vendor/jobs/${o}/call`, 'v1').expect(404); // not their job

    await post('calls/webhook/wrong', undefined, { CallSid: 'x', Status: 'completed' }).expect(404);
    await post('calls/webhook/long-secret', undefined, { CallSid: 'x1', CustomField: c.body.CustomField, Status: 'completed', ConversationDuration: 42 }).expect(200);
    expect((await get(`staff/orders/${o}/calls`, 'admin').expect(200)).body).toEqual([expect.objectContaining({ byKind: 'CUSTOMER', toKind: 'VENDOR', status: 'COMPLETED', seconds: 42 })]);
    expect((await get(`staff/orders/${o}/calls`, 'tpt').expect(200)).body).toEqual([]);

    special = { connect: () => ({ status: 401, body: { RestException: { Message: 'Authentication failed' } } }) };
    expect((await post(`orders/${o}/call`, 'customer')).body.code).toBe('CALL_FAILED');
    special = {};
    await post(`orders/${o}/call`, 'customer').expect(201); // a failed call does not count
    await sql(`update call_logs set created_at = created_at - interval '1 hour'`);
    expect((await post(`orders/${o}/call`, 'customer')).body.code).toBe('TOO_MANY_CALLS');

    // An executive reaches a customer without ever seeing the number
    seen = [];
    await post(`staff/orders/${o}/call`, 'exec', { to: 'CUSTOMER' }).expect(201);
    expect(seen.at(-1)!.body).toMatchObject({ From: `+91${SEED.chnExec}`, To: `+91${SEED.customer}` });
    const lead = await post('leads/call-me-back', undefined, { lat: 13.0418, lng: 80.2341, mobile: '9844444444', lang: 'ta' }).expect(201);
    const id = lead.body.id ?? (await sql(`select id from leads where mobile = '9844444444'`))[0].id;
    await post(`staff/leads/${id}/call`, 'exec').expect(201);
    expect(seen.at(-1)!.body.To).toBe('+919844444444');
    await post(`staff/leads/${id}/call`, 'tpt').expect(404);

    await sql(`update orders set status = 'PAID' where id = $1`, [o]);
    expect((await post(`orders/${o}/call`, 'customer')).body.code).toBe('CALLS_OFF');
  });

  it('knows the Indian night', () => {
    const at = (h: string) => new Date(`2026-01-01T${h}:00+05:30`);
    expect(['20:59', '21:00', '03:00', '07:00'].map((h) => inNight(['21:00', '07:00'], at(h)))).toEqual([false, true, true, false]);
  });
});

describe('payments (Razorpay)', () => {
  let secret: string;
  let hook: string;
  let orderId: string;
  let gw: string;
  const order = async () => (await get(`orders/${orderId}`, 'customer').expect(200)).body;
  const pays = (id: string, order_id: string, amount: number, status = 'captured') => (paid[id] = { id, order_id, amount, status, notes: [] }); // Razorpay does not copy our notes

  beforeAll(async () => {
    [secret, hook] = ['secret_test_1', 'whsec_test_1'];
    await api().put(`/api/v1/staff/branches/${S.orgs.CHN}/payment-account`).set(as('hq')).send({ keyId: 'rzp_test_AAA111', keySecret: secret, webhookSecret: hook }).expect(200);
  });

  it('opens an order on the branch’s account and finds the booking from Razorpay’s order id alone', async () => {
    const addressId = (await get('addresses', 'customer')).body[0].id;
    const q = await post('quotes', 'customer', { addressId, items: [{ variantId: S.catalog.fanRepair.variants['ceiling-fan-repair'], qty: 1 }] }).expect(201);
    const r = await post('orders', 'customer', { quoteId: q.body.quoteId, addressId, slotStart: slot(6, 10), paymentMode: 'ONLINE_PREPAID' }).expect(201);
    orderId = r.body.order.id;
    gw = r.body.payment.gatewayOrderId;
    expect(r.body.payment).toMatchObject({ keyId: 'rzp_test_AAA111', amountPaise: 19900, test: false });
    const made = seen.find((s) => s.path === '/v1/orders')!;
    expect(made.headers.authorization).toBe(`Basic ${Buffer.from(`rzp_test_AAA111:${secret}`).toString('base64')}`);
    expect(made.body).toMatchObject({ amount: 19900, currency: 'INR', notes: { order_id: orderId } });

    const p = pays('pay_AAAA1111', gw, 19900);
    await webhook({ event: 'payment.captured', payload: { payment: { entity: p } } }, 'wrong').expect(401);
    await webhook({ event: 'payment.captured', payload: { payment: { entity: p } } }, hook).expect(201);
    expect((await order()).paidPaise).toBe(19900);
    expect((await webhook({ event: 'payment.captured', payload: { payment: { entity: p } } }, hook)).body.duplicate).toBe(true);
    expect((await order()).paidPaise).toBe(19900);
  });

  it('a lost webhook does no harm: the app’s signed word is checked with Razorpay, and an old payment is found before a new one', async () => {
    const book = async (h: number) => {
      const addressId = (await get('addresses', 'customer')).body[0].id;
      const q = await post('quotes', 'customer', { addressId, items: [{ variantId: S.catalog.switchSvc.variants['switch-replace'], qty: 1 }] }).expect(201);
      const r = await post('orders', 'customer', { quoteId: q.body.quoteId, addressId, slotStart: slot(6, h), paymentMode: 'ONLINE_PREPAID' }).expect(201);
      return { id: r.body.order.id, gw: r.body.payment.gatewayOrderId, amount: r.body.payment.amountPaise };
    };
    const a = await book(14);
    pays('pay_BBBB2222', a.gw, a.amount, 'authorized'); // the bank holds it; we must capture
    const word = (sig: string) => post(`orders/${a.id}/pay/verify`, 'customer', { paymentId: 'pay_BBBB2222', gatewayOrderId: a.gw, signature: sig });
    await word('0'.repeat(64)).expect(401);
    await word(hmacSha256Hex(secret, Buffer.from(`${a.gw}|pay_BBBB2222`))).expect(201);
    expect(seen.some((s) => s.path === '/v1/payments/pay_BBBB2222/capture' && s.body.amount === a.amount)).toBe(true);
    expect((await get(`orders/${a.id}`, 'customer')).body.paidPaise).toBe(a.amount);

    const b = await book(16);
    pays('pay_CCCC3333', b.gw, b.amount); // paid, but the app closed and the webhook never came
    seen = [];
    expect((await post(`orders/${b.id}/pay`, 'customer')).body.code).toBe('NOTHING_TO_PAY');
    expect(seen.some((s) => s.path === '/v1/orders')).toBe(false);
    expect((await get(`orders/${b.id}`, 'customer')).body.paidPaise).toBe(b.amount);

    special = { '/v1/orders': (s) => (s.method === 'POST' ? { status: 401, body: { error: { description: 'Authentication failed' } } } : undefined) };
    const c = await sql(`select id from orders where id = $1`, [b.id]);
    await sql(`update orders set status = 'PENDING_PAYMENT', paid_paise = 0 where id = $1`, [c[0].id]);
    expect((await post(`orders/${b.id}/pay`, 'customer')).body.code).toBe('PAYMENT_UNAVAILABLE');
    await sql(`update orders set status = 'CANCELLED', paid_paise = $2 where id = $1`, [b.id, b.amount]);
  });

  it('refund: silence stays "sending" and never pays twice; refusal gives the debt back; a late failure is undone', async () => {
    await post(`orders/${orderId}/cancel`, 'customer', { feePaise: 0 }).expect(201);
    const due = async () => (await get(`staff/finance/orders-due?orgId=${S.orgs.CHN}`, 'admin').expect(200)).body.find((x: any) => x.orderId === orderId);
    expect(await due()).toMatchObject({ balancePaise: 19900, onlinePaise: 19900 });
    const gateway = async () => Number((await sql(`select coalesce(sum(debit_paise - credit_paise), 0) p from ledger_entries where org_id = $1 and account = 'ORG_GATEWAY'`, [S.orgs.CHN]))[0].p);
    const before = await gateway();
    const send = (amountPaise: number, id = randomUUID(), who = 'admin') => post('staff/finance/refunds', who, { id, orgId: S.orgs.CHN, orderId, amountPaise });
    await send(19900, undefined, 'exec').expect(403);
    await send(19900, undefined, 'tpt').expect(403);
    expect((await send(20000)).body.code).toBe('MORE_THAN_DUE');

    // Razorpay did the refund, but its answer was lost
    const id = randomUUID();
    special = { '/refund': (s) => (usual(s), 'hang') };
    expect((await send(15000, id).expect(201)).body.status).toBe('SENDING');
    expect(await gateway()).toBe(before); // not counted before we know
    expect(await due()).toMatchObject({ balancePaise: 4900 });
    expect((await send(19900)).body.code).toBe('MORE_THAN_DUE');
    special = {};
    expect((await post(`staff/finance/refunds/${id}/retry`, 'admin').expect(201)).body.status).toBe('DONE');
    expect(refunds.size).toBe(1);
    expect(await gateway()).toBe(before - 15000);
    expect((await order()).paidPaise).toBe(4900);
    expect((await post(`staff/finance/transfers/${id}/reverse`, 'admin', { reason: 'try' })).body.code).toBe('ALREADY_SENT');
    await send(15000, id).expect(201); // the same form again
    expect(refunds.size).toBe(1);

    special = { '/refund': () => ({ status: 400, body: { error: { description: 'Your account does not have enough balance' } } }) };
    const no = (await send(4900).expect(201)).body;
    expect(no).toMatchObject({ status: 'REJECTED', reason: expect.stringContaining('enough balance') });
    expect(await due()).toMatchObject({ balancePaise: 4900, onlinePaise: 4900 });

    special = {};
    const last = randomUUID();
    await send(4900, last).expect(201);
    expect(await due()).toBeUndefined();
    const report = (event: string) => webhook({ event, payload: { refund: { entity: { id: 'rfnd_T1', notes: { transfer_id: last } } } } }, hook).expect(201);
    await report('refund.failed');
    await report('refund.failed');
    expect(await due()).toMatchObject({ balancePaise: 4900 });
    expect(await gateway()).toBe(before - 15000);
    const [{ d }] = await sql(`select sum(debit_paise) - sum(credit_paise) d from ledger_entries`);
    expect(Number(d)).toBe(0);
  });

  it('connections page: only HQ, no keys in it, and a real try of each service', async () => {
    await get('staff/connections', 'admin').expect(403);
    const c = (await get('staff/connections', 'hq').expect(200)).body;
    expect(c).toMatchObject({ sms: { ready: true }, push: { ready: true }, calls: { ready: true, webhook: true }, payments: { live: true } });
    expect(c.sms.missing).toContain('order.booked');
    expect(JSON.stringify(c)).not.toMatch(/msg-key|secret_test|long-secret|PRIVATE/);
    expect(c.payments.accounts.find((a: any) => a.org === 'Chennai').webhook).toBe('https://api.example.in/api/v1/payments/webhook/CHN');
    for (const what of ['sms', 'push', 'call']) expect((await post('staff/connections/test', 'hq', { what }).expect(201)).body.ok).toBe(true);
    special = { '/v1/orders': () => ({ status: 401, body: { error: { description: 'Authentication failed' } } }) };
    expect((await post('staff/connections/test', 'hq', { what: 'payments', orgId: S.orgs.CHN })).body).toEqual({ ok: false, said: 'HTTP 401 Authentication failed' });
  });
});
