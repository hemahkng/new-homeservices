/**
 * Offer codes, photo requests, papers that run out, a branch's area and the accountant's reports, on screen.
 * Needs: API on :3000 (freshly seeded), panel, customer and vendor apps. Run: npm run e2e:offers
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, call, desk, E, PANEL, problems, SHOTS, step, T, token } from './desk.mjs';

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
  const ct = await token('9800000001', 'customer');
  const orgs = await call('GET', 'staff/orgs', await token('9000000001', 'staff'));
  const chn = orgs.find((o) => o.code === 'CHN').id;
  const fan = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`)).flatMap((c) => c.subcategories.flatMap((s) => s.services.flatMap((x) => x.variants))).find((v) => v.code === 'ceiling-fan-repair');
  await call('POST', 'addresses', ct, { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at });

  /* ── The branch makes a code ── */
  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.menu('coupons');
  await a.sees(E['coupon.none']);
  await a.tap(E['coupon.new']);
  const f = (n) => a.page.locator(`dialog[open] [name=${n}]`);
  await f('c').fill('fan10');
  await f('k').selectOption('PERCENT');
  await f('v').fill('90');
  await f('m').fill('30');
  await a.page.locator('dialog[open]').getByText(E['coupon.make']).click();
  await a.sees(E['errors.out_of_limit']);
  await f('v').fill('10');
  await a.shot('90-new-code');
  await a.page.locator('dialog[open]').getByText(E['coupon.make']).click();
  await a.sees('FAN10');
  step('the branch makes an offer code, but not above the limit of head office');

  /* ── The customer uses it ── */
  const c = await phone('customer', CUSTOMER);
  page = c.p;
  await c.p.goto(CUSTOMER);
  await c.press('தமிழ்');
  await c.press(c.D['common.next']);
  await c.press(c.D['welcome.read_yes']);
  await c.press('சென்னை');
  await c.p.locator('.cats').waitFor();
  await c.p.evaluate((q) => localStorage.setItem('hs.cart', JSON.stringify(q)), { [fan.id]: 1 });
  await c.p.goto(`${CUSTOMER}/login?next=/cart`);
  await c.login('9800000001');
  await c.press(c.D['cart.next']);
  await c.visible('button, .card').filter({ hasText: '1 Main Road' }).first().click();
  await c.visible('.days button').nth(1).click();
  await c.visible('.time > button:not([disabled])').first().click();
  await c.press(c.D['coupon.have']);
  await c.visible('input[name=code]').fill('nosuch');
  await c.press(c.D['coupon.use']);
  await c.sees(c.D['errors.coupon_unknown']);
  await c.shot('91-wrong-code');
  await c.visible('input[name=code]').fill('fan10');
  await c.press(c.D['coupon.use']);
  await c.sees(c.D['coupon.ok'].replace('{c}', 'FAN10').replace('{p}', '₹19.90'));
  await c.sees('₹179.10');
  assert.equal(await c.visible('.note').filter({ hasText: c.D['confirm.price_changed'] }).count(), 0);
  await c.shot('92-code-used', 1250);
  await c.press(c.D['confirm.book']);
  await c.visible('.toast, [role=status]').first().waitFor().catch(() => undefined);
  await c.p.waitForURL('**/order/**');
  const [mine] = await call('GET', 'orders', ct);
  assert.equal(mine.totalPaise, 17910);
  step('a wrong code says why; the right one lowers the price that is booked');

  /* ── Photos instead of words ── */
  await c.p.goto(`${CUSTOMER}/tabs/home`);
  await c.visible('.send').waitFor();
  await c.shot('93-home', 1200);
  await c.press(c.D['photos.banner']);
  for (let n = 1; n <= 2; n++) {
    const [pick] = await Promise.all([c.p.waitForEvent('filechooser'), c.visible('.add').click()]);
    await pick.setFiles(shot);
    await c.visible('.pic').nth(n - 1).waitFor();
  }
  await c.visible('textarea').fill('Water under the sink');
  await c.shot('94-photos');
  await c.press(c.D['photos.send']);
  await c.sees(c.D['talk.done']);
  page = a.page;
  await a.menu('calls');
  await a.sees('Water under the sink');
  await a.tap(E['calls.photos'].replace('{n}', '2'));
  await a.seen('.pics img').nth(1).waitFor();
  await a.shot('95-call-photos');
  await a.tap(E['calls.book'], 'a');
  await a.seen('input[name=find]').fill('fan');
  await a.seen('.v').first().locator('hs-qty button').last().click();
  await a.seen('input[name=cc]').fill('fan10');
  await a.shot('96-book-code');
  step('photos and words reach the branch, which books from there');

  /* ── The job is done; reports ── */
  const murugan = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((x) => x.name === 'Murugan K');
  const v0 = await token('9100000001', 'vendor');
  const o = await call('GET', `staff/orders/${mine.id}`, admin);
  if (o.vendor?.membershipId !== murugan.membershipId) await call('POST', `staff/orders/${mine.id}/assign`, admin, { membershipId: murugan.membershipId });
  const job = (p, b = {}) => call('POST', `vendor/jobs/${mine.id}/${p}`, v0, b);
  /* ── They write to each other, each in their own language ── */
  const v = await phone('vendor', VENDOR);
  page = v.p;
  await v.p.goto(VENDOR);
  await v.press('தமிழ்');
  await v.press(v.D['common.next']);
  await v.press(v.D['welcome.read_yes']);
  await v.login('9100000001');
  await v.sees(v.D['tab.jobs']);
  await v.p.goto(`${VENDOR}/job/${mine.id}`);
  await v.press(v.D['chat.to_customer']);
  await v.press(v.D['chat.VENDOR_LATE']);
  await v.visible('.msg.mine').first().waitFor();
  await v.visible('input[name=t]').fill('Call me 98000 00001');
  await v.visible('.round.go').click();
  await v.sees(v.D['errors.chat_contact']);
  await v.visible('input[name=t]').fill('Is there a ladder?');
  await v.visible('.round.go').click();
  await v.visible('.msg').nth(1).waitFor();
  await c.p.goto(`${CUSTOMER}/order/${mine.id}`);
  page = c.p;
  await c.visible('.count').getByText('2').waitFor();
  await c.shot('104-order-messages');
  await c.p.evaluate(() => localStorage.setItem('hs.lang', '"hi"'));
  await c.p.reload();
  const HI = await (await fetch(`${CUSTOMER}/i18n/hi.json`)).json();
  await c.press(HI['chat.to_vendor']);
  await c.sees(HI['chat.VENDOR_LATE']); // sent in Tamil, read in Hindi
  await c.press(HI['chat.CUSTOMER_COME_IN']);
  await c.visible('.msg.mine').waitFor();
  await c.shot('105-chat-hindi');
  page = v.p;
  await v.sees(v.D['chat.CUSTOMER_COME_IN']);
  await v.shot('106-chat-tamil');
  page = a.page;
  await a.page.goto(`${PANEL}/orders/${mine.id}`);
  await a.sees('Is there a ladder?');
  await a.shot('107-office-reads');
  step('messages: ready sentences in each one\'s language, numbers stopped, the office can read');

  await job('on-the-way');
  await job('arrived', at);
  await job('start', { otp: (await call('GET', `orders/${mine.id}`, ct)).startOtp });
  const form = (x) => { const d = new FormData(); for (const [k, y] of Object.entries(x)) d.append(k, String(y)); d.append('file', new Blob([PNG], { type: 'image/png' }), 'p.png'); return d; };
  for (const kind of ['BEFORE', 'AFTER']) await job('photos', form({ kind, ...at, takenAt: new Date().toISOString() }));
  await job('complete');
  await job('collect', { amountPaise: 17910, method: 'CASH' });
  await a.menu('reports');
  await a.sees(E['bill.INVOICE']);
  await a.shot('97-gst');
  const [csv] = await Promise.all([a.page.waitForEvent('download'), a.tap(E['rep.csv'])]);
  assert.match(csv.suggestedFilename(), /^gst-CHN-.*\.csv$/);
  await a.tap(E['rep.settlement']);
  await a.sees(E['rep.close']);
  await a.sees(o.orderNo);
  await a.shot('98-settlement');
  const [pdf] = await Promise.all([a.page.waitForEvent('download'), a.tap(E['rep.pdf'])]);
  assert.match(pdf.suggestedFilename(), /\.pdf$/);
  await a.tap(E['rep.tds']);
  await a.sees(E['rep.under']);
  await a.shot('99-tds');
  step('GST, settlement and TDS on screen and as files');

  /* ── Papers ── */
  await call('POST', 'vendor/documents', v0, form({ type: 'POLICE' }));
  await a.menu('today');
  await a.seen('.need').filter({ hasText: E['today.papers'] }).getByText('1').waitFor();
  await a.menu('vendors');
  await a.sees(E['pap.fresh']);
  await a.seen('.pap').first().click();
  await a.sees(E['pap.check']);
  await a.tap(E['vendor.approve']);
  const soon = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
  await a.seen('.docs input[type=date]').fill(soon);
  await a.seen('.docs input[type=date]').blur();
  await a.sees(E['common.saved']);
  await a.shot('100-paper-date');
  page = v.p;
  await v.p.goto(`${VENDOR}/tabs/me`);
  await v.sees(v.D['papers.soon']);
  await v.press(v.D['papers.title']);
  const card = v.visible('section.card').filter({ hasText: v.D['doc.POLICE'] });
  await card.waitFor();
  await v.shot('101-my-papers', 1500);
  const [pick] = await Promise.all([v.p.waitForEvent('filechooser'), card.locator('.btn').click()]);
  await pick.setFiles(shot);
  await card.getByText(v.D['papers.wait']).waitFor();
  step('the office sets until when a paper is good; the vendor sends the new one');

  /* ── Area ── */
  const h = await desk('hq', '9000000001');
  page = h.page;
  await h.menu('branches');
  const br = h.seen('section.card').filter({ hasText: 'CHN' });
  await br.getByText(E['br.around'].split('{n}')[1].trim()).waitFor();
  await br.locator('span', { hasText: E['br.place'] + ':' }).getByText(E['br.change_keys']).click();
  await h.page.locator('dialog[open] textarea[name=ap]').fill('517501');
  await h.page.locator('dialog[open]').getByText(E['common.save']).click();
  await h.sees(E['errors.area_taken']);
  await h.page.locator('dialog[open] textarea[name=ap]').fill('600017, 600018');
  await h.page.locator('dialog[open] input[name=ar]').fill('18');
  await h.shot('102-area');
  await h.page.locator('dialog[open]').getByText(E['common.save']).click();
  await br.getByText(E['br.around'].replace('{n}', '18')).waitFor();
  step('head office changes the area of a branch, not into a neighbour');

  await a.page.locator('header button[lang=ta]').click();
  page = a.page;
  await a.menu('coupons', T);
  await a.shot('103-coupons-ta');
  if (problems.length) throw new Error(problems.join('\n'));
  console.log('ALL PASSED');
} catch (e) {
  console.error('✗', e.message, problems.join('\n'));
  await page?.screenshot({ path: `${SHOTS}/failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
