/**
 * The outside connections on screen, against stand-ins that answer like the real services: head office tries each one;
 * customer, vendor and office ring each other without numbers; a customer pays in Razorpay's window; a refund gets no
 * answer, is asked for again and goes through once.
 * Needs: npm run providers:pretend, and the API (freshly seeded) started with the settings it prints; panel, customer and
 * vendor apps running. Run: npm run e2e:connect
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { API, browser, call, desk, E, problems, SHOTS, step, T, token } from './desk.mjs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const VENDOR = process.env.VENDOR_URL ?? 'http://localhost:4300';
const PRETEND = process.env.PRETEND_URL ?? 'http://127.0.0.1:3999';
const seen = async () => (await fetch(`${PRETEND}/seen`)).json();
const pretend = async (path, body) => (await fetch(`${PRETEND}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const calls = async () => (await seen()).filter((s) => s.path.endsWith('connect.json') && s.body.To);
const SECRET = 'pretend_secret_123';
let page;
try {
  /* ── Head office ── */
  const h = await desk('hq', '9000000001');
  page = h.page;
  const hq = await token('9000000001', 'staff');
  const admin = await token('9000000011', 'staff');
  const vt = await token('9100000001', 'vendor');
  const ct = await token('9800000001', 'customer');
  const orgs = await call('GET', 'staff/orgs', hq);
  const chn = orgs.find((o) => o.code === 'CHN').id;
  await call('PUT', `staff/branches/${chn}/payment-account`, hq, { keyId: 'rzp_test_PRETEND1', keySecret: SECRET, webhookSecret: 'pretend_webhook_1' });
  await h.menu('connections');
  await h.sees('payments/webhook/CHN');
  assert.equal(await h.seen('.pill').filter({ hasText: E['con.on'] }).count(), 4);
  const card = (k) => h.seen('section.card').filter({ hasText: E[`con.${k}_sub`] });
  await card('sms').getByText(E['con.try_sms']).click();
  await h.sees(E['con.ok_sms']);
  await pretend('refuse', { path: 'connect.json', status: 401, body: { RestException: { Message: 'Authentication failed' } } });
  await card('call').getByText(E['con.try_call']).click();
  await card('call').getByText('Authentication failed').first().waitFor();
  await card('push').getByText(E['con.try_push']).click();
  await h.sees(E['con.ok_push']);
  await card('payments').getByText(E['con.try_payments']).first().click();
  await h.sees(E['con.ok_payments']);
  await h.shot('60-connections');
  assert.doesNotMatch(await h.page.locator('main').innerText(), /pretend_secret|pretend_webhook|pretend-secret/);
  step('head office tries all four; the reason of a failure is shown, keys are not');

  await h.page.locator('header select').selectOption(chn);
  await h.menu('settings');
  const calling = h.seen('section.card').filter({ hasText: E['feat.CALLS_sub'] });
  await calling.waitFor();
  if ((await calling.locator('button.sw').getAttribute('aria-checked')) === 'false') await calling.locator('button.sw').click();
  await calling.locator('input[type=time]').first().fill('03:00');
  await calling.locator('input[type=time]').last().fill('03:01');
  await calling.getByText(E['common.save']).click();
  await h.sees(E['common.saved']);
  await calling.scrollIntoViewIfNeeded();
  await h.shot('61-calls-setting');

  /* A job on its way, booked by phone */
  const vendor = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((v) => v.name === 'Murugan K');
  const item = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`))[0].subcategories[0].services[0].variants[0];
  const ymd = (d) => new Date(Date.now() + d * 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const lead = await call('POST', 'staff/leads', admin, { orgId: chn, mobile: '9800000001', source: 'PHONE' });
  const job = (await call('POST', `staff/leads/${lead.id}/convert`, admin, { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', lat: 13.0418, lng: 80.2341 }, items: [{ variantId: item.id, qty: 1 }], slotStart: `${ymd(1)}T04:30:00.000Z`, membershipId: vendor.membershipId })).id;

  /* ── Customer's phone, in Tamil ── */
  const phone = async (name, url) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    const D = await (await fetch(`${url}/i18n/ta.json`)).json();
    const visible = (sel) => p.locator(`.ion-page:not(.ion-page-hidden) ${sel}`).locator('visible=true');
    return {
      p, D, visible,
      press: (t) => p.locator('button, a, ion-tab-button').filter({ hasText: t }).locator('visible=true').last().click(),
      sees: (t) => p.getByText(t).locator('visible=true').first().waitFor({ timeout: 12000 }),
      shot: async (n) => { await p.waitForTimeout(400); await p.screenshot({ path: `${SHOTS}/${n}.png` }); },
    };
  };
  const c = await phone('customer', CUSTOMER);
  page = c.p;
  // Razorpay's window: this page plays it, and signs the answer as Razorpay does
  await c.p.exposeFunction('pretendPay', async (o) => {
    const pay = await pretend('paid', { orderId: o.order_id });
    return { razorpay_payment_id: pay.id, razorpay_order_id: o.order_id, razorpay_signature: createHmac('sha256', SECRET).update(`${o.order_id}|${pay.id}`).digest('hex') };
  });
  await c.p.route('https://checkout.razorpay.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.Razorpay = function (o) { window.lastOptions = JSON.parse(JSON.stringify(o)); this.open = () => window.pretendPay(window.lastOptions).then(o.handler); };' }));
  await c.p.goto(CUSTOMER);
  await c.press('தமிழ்');
  await c.press(c.D['common.next']);
  await c.press(c.D['welcome.read_yes']);
  await c.press('சென்னை');
  await c.p.locator('.cats').waitFor();
  await c.p.goto(`${CUSTOMER}/order/${job}`);
  await c.visible('input[name=mobile]').fill('9800000001');
  await c.press(c.D['login.send']);
  await c.visible('button.note').click();
  await c.sees(c.D['status.ASSIGNED']);
  const before = (await calls()).length;
  await c.press(c.D['call.vendor']);
  await c.sees(c.D['call.ringing']);
  await c.visible('button').filter({ hasText: c.D['call.vendor'] }).scrollIntoViewIfNeeded();
  await c.shot('62-customer-call');
  const rang = (await calls()).at(-1).body;
  assert.equal((await calls()).length, before + 1);
  assert.deepEqual([rang.From, rang.To], ['+919800000001', '+919100000001']);
  assert.doesNotMatch(await c.p.locator('ion-app').innerText(), /9100000001/);
  await c.press(c.D['call.vendor']);
  await c.sees(c.D['errors.call_running']);
  step('customer rings the worker; no number on the screen, no second call while it rings');

  const addressId = (await call('GET', 'addresses', ct))[0].id;
  const q = await call('POST', 'quotes', ct, { addressId, items: [{ variantId: item.id, qty: 1 }] });
  const pre = (await call('POST', 'orders', ct, { quoteId: q.quoteId, addressId, slotStart: `${ymd(3)}T04:30:00.000Z`, paymentMode: 'ONLINE_PREPAID' })).order.id;
  await c.p.goto(`${CUSTOMER}/order/${pre}`);
  await c.sees(c.D['status.PENDING_PAYMENT']);
  await c.press(c.D['order.pay_now']);
  await c.sees(c.D['order.paid_thanks']);
  const opts = await c.p.evaluate(() => window.lastOptions);
  assert.equal(opts.key, 'rzp_test_PRETEND1');
  assert.equal(opts.notes.order_id, pre);
  const paid = await call('GET', `orders/${pre}`, ct);
  assert.equal(paid.paidPaise, item.pricePaise);
  await c.sees(c.D['status.BOOKED']);
  step('customer pays in Razorpay’s window; the booking is on without any webhook');

  /* ── Vendor's phone ── */
  const v = await phone('vendor', VENDOR);
  page = v.p;
  await v.p.goto(VENDOR);
  await v.press('தமிழ்');
  await v.press(v.D['common.next']);
  await v.press(v.D['welcome.read_yes']);
  await v.visible('input[name=mobile]').fill('9100000001');
  await v.press(v.D['login.send']);
  await v.visible('button.note').click();
  await v.sees(v.D['tab.jobs']);
  await v.p.goto(`${VENDOR}/job/${job}`);
  // The paid booking is offered to this vendor meanwhile, over the whole screen
  await v.sees(v.D['offer.new']);
  await v.press(v.D['offer.no']);
  await v.press(v.D['call.customer']);
  await v.sees(v.D['call.ringing']);
  await v.shot('63-vendor-call');
  assert.equal((await calls()).at(-1).body.From, '+919100000001');
  step('vendor rings the customer');

  /* ── The branch ── */
  const ref = (await calls()).at(-1).body.CustomField;
  await fetch(`${API}/calls/webhook/pretend-secret`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ CallSid: 'z', CustomField: ref, Status: 'completed', ConversationDuration: '75' }) });
  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.page.goto(`${new URL(a.page.url()).origin}/orders/${job}`);
  await a.sees(E['call.list']);
  await a.sees(`${E['call.COMPLETED']} 1:15`);
  await a.seen('.cols').getByRole('button', { name: E['call.now'], exact: true }).first().click();
  await a.sees(E['call.ringing']);
  await a.sees(`${E['call.STAFF']} → ${E['call.CUSTOMER']}`);
  await a.shot('64-order-calls');
  step('the branch sees who rang whom and for how long, and rings the customer itself');

  await call('POST', `orders/${pre}/cancel`, ct, { feePaise: 0 });
  await a.menu('money');
  const row = a.seen('tr').filter({ hasText: paid.orderNo });
  await row.getByText(E['money.refund'], { exact: true }).click();
  await a.shot('65-refund-ask');
  await pretend('refuse', { path: '/refund', status: 502, body: {} });
  await a.page.locator('dialog[open] .btn:not(.quiet)').click();
  await a.sees(E['money.no_answer']);
  await row.getByText(E['tr.SENDING']).waitFor();
  assert.equal(await a.seen('tr').filter({ hasText: E['money.refund'] }).count(), 0); // cannot be asked twice
  await a.shot('66-refund-waiting');
  await row.getByText(E['money.again']).click();
  await a.sees(E['money.refunded']);
  await row.getByText(E['tr.SENDING']).waitFor({ state: 'detached' });
  assert.equal(await row.getByText(E['money.undo']).count(), 0);
  await a.shot('67-refund-done');
  const asked = (await seen()).filter((s) => s.path.endsWith('/refund'));
  assert.equal(asked.length, 2);
  assert.equal(new Set(asked.map((x) => JSON.stringify(x.body))).size, 1);
  assert.equal((await call('GET', `orders/${pre}`, ct)).paidPaise, 0);
  await new Promise((r) => setTimeout(r, 800));
  assert.ok((await seen()).some((s) => s.path === '/api/v5/flow' && /order\.refunded/.test(s.body.template_id)));
  await a.page.locator('header button[lang=ta]').click();
  await a.sees(T['money.vendors']);
  await a.shot('68-money-ta');
  step('a refund without an answer waits, is asked for again and goes out once; the customer gets an SMS');

  if (problems.length) throw new Error(problems.join('\n'));
  console.log('ALL PASSED');
} catch (e) {
  console.error('✗', e.message, problems.join('\n'));
  await page?.screenshot({ path: `${SHOTS}/failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
