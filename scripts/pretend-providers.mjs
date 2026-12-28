/**
 * Stand-ins for MSG91, Firebase, Exotel and Razorpay on this computer: try every connection without an account.
 *   1. npm run providers:pretend      (prints the settings for step 2 and then every message it receives)
 *   2. start the API with those settings
 * GET /seen lists what arrived; POST /paid {orderId} says "the customer paid this Razorpay order".
 * It answers as the services' documentation describes. Never use it in production.
 */
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.PRETEND_PORT ?? 3999);
const base = `http://127.0.0.1:${PORT}`;
const dir = join(tmpdir(), 'hs-pretend');
mkdirSync(dir, { recursive: true });
const file = (name, v) => (writeFileSync(join(dir, name), JSON.stringify(v)), join(dir, name));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const keys = ['otp', 'order.booked', 'order.assigned', 'order.vendor_changed', 'order.on_the_way', 'order.extra_needs_approval', 'order.completed', 'order.amount_changed', 'order.refunded', 'complaint.resolved', 'job.assigned', 'job.cancelled'];
const settings = {
  PAYMENTS_MODE: 'live',
  PUBLIC_API_URL: 'http://localhost:3000',
  MSG91_URL: base, MSG91_AUTH_KEY: 'pretend', SMS_TEMPLATES_FILE: file('sms.json', Object.fromEntries(keys.map((k) => [k, { en: `en:${k}`, ta: `ta:${k}` }]))),
  FCM_URL: base, FCM_SERVICE_ACCOUNT_FILE: file('firebase.json', { project_id: 'pretend', client_email: 'push@pretend', private_key: privateKey, token_uri: `${base}/token` }),
  EXOTEL_URL: base, EXOTEL_SID: 'pretend', EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_CALLER_ID: '08000000000', EXOTEL_WEBHOOK_SECRET: 'pretend-secret', VOICE_FLOWS_FILE: file('flows.json', { 'job.offer': { ta: '1', en: '2' } }),
  RAZORPAY_URL: base,
};
writeFileSync(join(dir, 'env.sh'), Object.entries(settings).map(([k, v]) => `export ${k}='${v}'`).join('\n') + '\n');

const seen = [];
const payments = {};
const refunds = {};
let n = 0;
let refuse = null; // POST /refuse {path, status, body}: the next request to this path fails
const id = (p) => `${p}_P${String(++n).padStart(9, '0')}`;

function answer(path, headers, body) {
  if (refuse && path.includes(refuse.path)) {
    const r = refuse;
    refuse = null;
    return [r.status, r.body];
  }
  if (path.startsWith('/api/v5/')) return [200, { type: 'success' }];
  if (path === '/token') return [200, { access_token: 'pretend', expires_in: 3600 }];
  if (path.endsWith('messages:send')) return [200, { name: 'pretend' }];
  if (path.endsWith('/Calls/connect.json')) return [200, { Call: { Sid: id('call'), Status: 'in-progress' } }];
  if (path === '/v1/orders') return [200, { id: id('order'), status: 'created' }];
  let m;
  if ((m = /^\/v1\/orders\/(\w+)\/payments$/.exec(path))) return [200, { items: Object.values(payments).filter((p) => p.order_id === m[1]) }];
  if ((m = /^\/v1\/payments\/(\w+)\/refund$/.exec(path))) return [200, (refunds[headers['x-refund-idempotency']] ??= { id: id('rfnd'), status: 'processed', amount: body.amount })];
  if ((m = /^\/v1\/payments\/(\w+)$/.exec(path)) && payments[m[1]]) return [200, payments[m[1]]];
  return [404, { error: { description: 'not found' } }];
}

createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, base);
    const body = (req.headers['content-type'] ?? '').includes('json') && raw ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    const send = (status, v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    if (url.pathname === '/seen') return send(200, seen);
    if (url.pathname === '/refuse') return (refuse = body), send(200, {});
    if (url.pathname === '/paid') {
      const p = { id: id('pay'), order_id: body.orderId, amount: seen.find((s) => s.answer?.id === body.orderId)?.body.amount, status: 'captured', notes: [] };
      return (payments[p.id] = p), send(200, p);
    }
    const [status, a] = answer(url.pathname, req.headers, body);
    seen.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), body, answer: a });
    if (!process.env.QUIET && url.pathname !== '/token') console.log(url.pathname, JSON.stringify(body), JSON.stringify(Object.fromEntries(url.searchParams)));
    send(status, a);
  });
}).listen(PORT, () => console.log(`Pretend services on ${base}\nStart the API with:  source ${join(dir, 'env.sh')} && npm run api:dev`));
