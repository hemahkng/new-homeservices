/**
 * Long work, several vendors for one cart, and a free visit, on screen: the customer books two rooms of paint and a tap,
 * pays the first part, the painter finishes a part and collects the next; the office sends someone again for nothing.
 * Needs: API on :3000 (freshly seeded), panel, customer and vendor apps. Run: npm run e2e:long
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, call, desk, E, problems, SHOTS, step, T, token } from './desk.mjs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const VENDOR = process.env.VENDOR_URL ?? 'http://localhost:4300';
const at = { lat: 13.0418, lng: 80.2341 };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const shot = join(tmpdir(), 'hs-shot.png');
writeFileSync(shot, PNG);
let page;
const phone = async (name, url) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, geolocation: { latitude: at.lat, longitude: at.lng }, permissions: ['geolocation'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  const D = await (await fetch(`${url}/i18n/ta.json`)).json();
  const visible = (sel) => p.locator(`.ion-page:not(.ion-page-hidden) ${sel}`).locator('visible=true');
  const press = (t) => p.locator('button, a, ion-tab-button').filter({ hasText: t }).locator('visible=true').last().click();
  return {
    p, D, visible, press,
    sees: (t) => p.getByText(t).locator('visible=true').first().waitFor({ timeout: 12000 }),
    shot: async (n, full) => { if (full) await p.setViewportSize({ width: 390, height: full }); await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}.png` }); if (full) await p.setViewportSize({ width: 390, height: 844 }); },
    login: async (mobile) => { await visible('input[name=mobile]').fill(mobile); await press(D['login.send']); await visible('button.note').click(); },
  };
};
try {
  const admin = await token('9000000011', 'staff');
  const vt = await token('9100000003', 'vendor');
  const ct = await token('9800000001', 'customer');
  const chn = (await call('GET', 'staff/orgs', admin))[0].id;
  const all = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`)).flatMap((c) => c.subcategories.flatMap((s) => s.services.flatMap((x) => x.variants)));
  const room = all.find((v) => v.code === 'one-room-paint');
  const tap = all.find((v) => v.code === 'tap-repair');
  await call('POST', 'addresses', ct, { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at });

  /* ── Customer ── */
  const c = await phone('customer', CUSTOMER);
  page = c.p;
  await c.p.goto(CUSTOMER);
  await c.press('தமிழ்');
  await c.press(c.D['common.next']);
  await c.press(c.D['welcome.read_yes']);
  await c.press('சென்னை');
  await c.p.locator('.cats').waitFor();
  await c.p.evaluate((q) => localStorage.setItem('hs.cart', JSON.stringify(q)), { [room.id]: 2, [tap.id]: 1 });
  await c.p.goto(`${CUSTOMER}/login?next=/cart`);
  await c.login('9800000001');
  await c.press(c.D['cart.next']);
  await c.visible('button, .card').filter({ hasText: '1 Main Road' }).first().click();
  await c.sees(c.D['slot.title']);
  // A weekday that is not Saturday or Sunday, so that the two days follow each other
  const days = c.visible('.days button');
  await days.first().waitFor();
  for (let n = 1; n < 7; n++) {
    const wd = new Date(Date.now() + n * 86400000 + 330 * 60000).getUTCDay();
    if (wd >= 1 && wd <= 5) { await days.nth(n).click(); break; }
  }
  await c.visible('.time').first().waitFor();
  await c.sees(c.D['slot.days'].replace('{n}', '2'));
  assert.ok((await c.visible('.time').count()) <= 3); // long work starts in the morning
  await c.shot('80-long-slots');
  await c.visible('.time > button').nth(1).click();
  await c.sees(c.D['confirm.people'].replace('{n}', '2'));
  await c.sees(c.D['confirm.now']);
  await c.visible('.nowpay').getByText('₹2,700').waitFor();
  await c.shot('81-long-confirm', 1500);
  await c.press(c.D['confirm.pay_book']);
  await c.sees(c.D['rel.SAME_CART']);
  await c.visible('.part.paid').first().waitFor();
  const mine = await call('GET', 'orders', ct);
  assert.equal(mine.length, 2);
  step('one cart becomes two bookings; only the first part of the painting is paid now');

  const paint = (await Promise.all(mine.map((o) => call('GET', `orders/${o.id}`, ct)))).find((o) => o.days);
  const painter = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((v) => v.name === 'Karthik P');
  await call('POST', `staff/orders/${paint.id}/assign`, admin, { membershipId: painter.membershipId });
  for (const [p, b] of [['on-the-way', {}], ['arrived', at], ['start', { otp: paint.startOtp }]]) await call('POST', `vendor/jobs/${paint.id}/${p}`, vt, b);

  /* ── Vendor ── */
  const v = await phone('vendor', VENDOR);
  page = v.p;
  await v.p.goto(VENDOR);
  await v.press('தமிழ்');
  await v.press(v.D['common.next']);
  await v.press(v.D['welcome.read_yes']);
  await v.login('9100000003');
  await v.sees(v.D['tab.jobs']);
  await v.p.goto(`${VENDOR}/job/${paint.id}`);
  const part = v.visible('button').filter({ hasText: v.D['job.part_done'] });
  await part.waitFor();
  assert.ok(await part.isDisabled()); // a photo first
  const [pick] = await Promise.all([v.p.waitForEvent('filechooser'), v.visible('.shot').filter({ hasText: v.D['job.photo_PROGRESS'] }).click()]);
  await pick.setFiles(shot);
  await v.p.waitForFunction(() => [...document.querySelectorAll('.shot.ok')].length === 1);
  await v.shot('82-vendor-part', 1200);
  await part.click();
  await v.sees('₹3,600');
  await v.shot('83-vendor-collect', 1200);
  await v.press(v.D['job.got_cash']);
  await v.p.locator('ion-alert').getByRole('button', { name: v.D['job.yes_got'], exact: true }).click();
  await v.visible('.money').waitFor({ state: 'detached' });
  step('the painter shows a photo, finishes a part and collects the second payment');

  page = c.p;
  await c.p.goto(`${CUSTOMER}/order/${paint.id}`);
  await c.visible('.part.paid').nth(1).waitFor();
  await c.visible('.pics img').first().waitFor();
  await c.shot('84-customer-long', 1900);
  step('the customer sees the photo and two parts paid');

  /* ── Free visit ── */
  const fan = all.find((x) => x.code === 'ceiling-fan-repair');
  const v0 = await token('9100000001', 'vendor');
  const murugan = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((x) => x.name === 'Murugan K');
  const lead = await call('POST', 'staff/leads', admin, { orgId: chn, mobile: '9800000001', source: 'PHONE' });
  const ymd = new Date(Date.now() + 6 * 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const o = await call('POST', `staff/leads/${lead.id}/convert`, admin, { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: [{ variantId: fan.id, qty: 1 }], slotStart: `${ymd}T08:30:00.000Z`, membershipId: murugan.membershipId });
  const job = (p, b = {}) => call('POST', `vendor/jobs/${o.id}/${p}`, v0, b);
  await job('on-the-way');
  await job('arrived', at);
  await job('start', { otp: (await call('GET', `orders/${o.id}`, ct)).startOtp });
  for (const kind of ['BEFORE', 'AFTER']) {
    const f = new FormData();
    for (const [k, x] of Object.entries({ kind, ...at, takenAt: new Date().toISOString() })) f.append(k, String(x));
    f.append('file', new Blob([PNG], { type: 'image/png' }), 'p.png');
    await job('photos', f);
  }
  await job('complete');
  await job('collect', { amountPaise: fan.pricePaise, method: 'CASH' });
  await call('POST', `orders/${o.id}/complaints`, ct, { kind: 'NOT_FIXED', text: 'Still noisy' });

  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.menu('complaints');
  await a.tap(E['again.do'], 'a');
  await a.sees(o.orderNo);
  await a.tap(E['again.do'], 'button');
  await a.page.locator('dialog[open] .tabs button').nth(2).click();
  await a.page.locator('dialog[open] select[name=ag]').selectOption('16');
  await a.shot('85-again');
  await a.page.locator('dialog[open] form .btn:not(.quiet)').last().click();
  await a.sees(E['again.free']);
  await a.sees(E['rel.FIRST']);
  await a.shot('86-free-visit');
  await a.seen('a').filter({ hasText: o.orderNo }).click();
  await a.sees(E['rel.REVISIT']);
  step('the office sends the same vendor again, free, straight from the complaint');

  await a.menu('book');
  await a.seen('input[name=find]').fill('room');
  for (let n = 0; n < 2; n++) await a.seen('.v').first().locator('hs-qty button').last().click();
  // Today it is too late for long work, and the painter is busy for two days
  const free = a.page.locator('.slots button:not([disabled])').first();
  for (let n = 1; n < 7; n++) {
    await a.seen('.page .tabs button').nth(n).click();
    if (await free.waitFor({ timeout: 2500 }).then(() => true, () => false)) break;
  }
  await a.page.locator('.slots').getByText(E['order.days'].replace('{n}', '2')).first().waitFor();
  await a.shot('87-book-long');
  const h = await desk('hq', '9000000001');
  page = h.page;
  await h.page.locator('header select').selectOption(chn);
  await h.menu('settings');
  const card = h.seen('section.card').filter({ hasText: E['feat.MULTI_DAY_sub'] });
  await card.locator('input[type=text]').fill('50 + 20');
  await card.locator('input[type=text]').blur();
  await card.getByText(E['common.save']).click();
  await h.sees(E['errors.bad_stages']);
  await card.locator('input[type=text]').fill('40, 30, 30');
  await card.locator('input[type=text]').blur();
  await card.getByText(E['common.save']).click();
  await h.sees(E['common.saved']);
  await card.scrollIntoViewIfNeeded();
  await h.shot('88-long-settings');
  step('phone booking knows the days; HQ changes the parts, and they must make 100');

  await a.page.locator('header button[lang=ta]').click();
  await a.sees(T['menu.book']);
  if (problems.length) throw new Error(problems.join('\n'));
  console.log('ALL PASSED');
} catch (e) {
  console.error('✗', e.message, problems.join('\n'));
  await page?.screenshot({ path: `${SHOTS}/failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
