/**
 * Two phones, one booking: a new vendor joins and is approved, then a customer books and both follow the job to the end.
 * Everything a person does happens on screen; only the org admin's approval uses the API (the staff panel comes next).
 * Needs: API on :3000 (freshly seeded), customer app on :4200, vendor app on :4300, Chrome. Run: npm run e2e:vendor
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const VENDOR = process.env.VENDOR_URL ?? 'http://localhost:4300';
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
const SHOTS = process.env.SHOTS ?? 'projects/vendor/e2e/shots';
mkdirSync(SHOTS, { recursive: true });
const HOME = { latitude: 13.0418, longitude: 80.2341 };
const V = await (await fetch(`${VENDOR}/i18n/ta.json`)).json();
const C = await (await fetch(`${CUSTOMER}/i18n/te.json`)).json();
const digits = String(Date.now()).slice(-8);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const problems = [];
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path d="M0 0h256v256H0z" fill="#e6ebe9"/><path d="M0 90h256M120 0v256" stroke="#fff" stroke-width="14"/></svg>';

async function phone(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, geolocation: HOME, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: TILE }));
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${name}: ${m.text()}`));
  const visible = (sel) => page.locator(`.ion-page:not(.ion-page-hidden) ${sel}, ion-modal ${sel}, ion-alert ${sel}, hs-offer ${sel}`).locator('visible=true');
  return {
    ctx, page, visible,
    tap: async (text, sel = 'button, a') => { await visible(`:is(${sel})`).filter({ hasText: text }).last().click(); await page.waitForTimeout(500); },
    sees: (text, timeout = 15000) => page.getByText(text).locator('visible=true').first().waitFor({ timeout }),
    shot: async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${n}.png` }); },
  };
}
const call = async (method, path, token, body) => {
  const r = await fetch(`${API}/${path}`, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const staff = async (mobile) => {
  const { devCode } = await call('POST', 'auth/otp/send', null, { mobile });
  return (await call('POST', 'auth/otp/verify', null, { mobile, code: devCode, app: 'staff', deviceId: 'e2e' })).accessToken;
};
const step = (s) => console.log('✓', s);
const v = await phone('vendor');
const c = await phone('customer');

try {
  // A photo the "camera" returns: drawn in the browser, so it is a real JPEG of phone size
  const jpeg = await v.page.evaluate(() => {
    const k = document.createElement('canvas'); k.width = 3000; k.height = 4000;
    const g = k.getContext('2d'); g.fillStyle = '#8fb3a6'; g.fillRect(0, 0, 3000, 4000); g.fillStyle = '#fff'; g.beginPath(); g.arc(1500, 1700, 700, 0, 7); g.fill();
    return k.toDataURL('image/jpeg').split(',')[1];
  });
  writeFileSync('/tmp/hs-photo.jpg', Buffer.from(jpeg, 'base64'));
  const camera = async (button) => {
    const [chooser] = await Promise.all([v.page.waitForEvent('filechooser'), button.click()]);
    await chooser.setFiles('/tmp/hs-photo.jpg');
  };

  // ── Vendor joins ──
  await v.page.goto(VENDOR);
  await v.page.getByRole('button', { name: 'தமிழ்' }).click();
  await v.tap(V['common.next']);
  await v.tap(V['welcome.read_yes']);
  await v.sees(V['login.ask_mobile']);
  await v.visible('input[name=mobile]').fill('96' + digits);
  await v.tap(V['login.send']);
  await v.sees(V['login.ask_code']);
  await v.visible('button.note').click();
  await v.sees(V['login.ask_name']);
  await v.visible('input[name=name]').fill('Bala Kumar');
  await v.tap(V['common.next']);
  await v.sees(V['join.about']);
  await v.tap('சென்னை');
  await v.shot('01-about');
  await v.tap(V['common.next']);
  await v.sees('குழாய் பழுது');
  await v.visible('button[role=checkbox]').filter({ hasText: 'குழாய் பழுது' }).click();
  await v.visible('button[role=checkbox]').filter({ hasText: 'மின்விசிறி பழுது நீக்கம்' }).click();
  await v.shot('02-skills');
  await v.tap(V['common.next']);
  await v.tap(V['join.spot']);
  await v.sees(V['join.spot_ok']);
  await v.shot('03-place');
  await v.tap(V['common.next']);
  await v.sees(V['doc.SELFIE']);
  const card = (t) => v.visible('.card').filter({ hasText: V[`doc.${t}`] });
  await v.visible('input[name=last4]').fill('4321');
  for (const t of ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS']) {
    await camera(card(t).locator('.btn'));
    await v.page.locator('.card.ok').filter({ hasText: V[`doc.${t}`] }).waitFor();
  }
  await v.shot('04-papers');
  await v.tap(V['common.next']);
  await v.sees(V['pay.upi_id']);
  await v.visible('input[name=upi]').fill('wrong');
  await v.visible('form .btn').click();
  await v.sees(V['errors.bad_upi']);
  await v.visible('input[name=upi]').fill('bala@okaxis');
  await v.visible('form .btn').click();
  await v.sees(V['terms.1']);
  await v.shot('05-rules');
  await v.tap(V['terms.agree']);
  await v.tap(V['join.send']);
  await v.sees(V['join.waiting']);
  step('vendor joins: town, work, place, papers, UPI, rules');

  const admin = await staff('9000000011');
  const hq = await staff('9000000001');
  const mine = (await call('GET', 'staff/vendors?kycStatus=SUBMITTED', admin)).find((x) => x.name === 'Bala Kumar');
  const papers = await call('GET', `staff/vendors/${mine.membershipId}`, admin);
  await call('POST', `staff/vendors/${mine.membershipId}/decision`, admin, { approve: false, reason: 'PAN photo தெளிவாக இல்லை', rejectDocumentIds: [papers.documents.find((d) => d.type === 'PAN').id] });
  await v.tap(V['join.check']);
  await v.sees('PAN photo தெளிவாக இல்லை');
  await v.shot('06-send-again');
  await camera(card('PAN').locator('.btn'));
  await v.page.locator('.card.ok').filter({ hasText: V['doc.PAN'] }).waitFor();
  await v.tap(V['common.next']);
  await v.tap(V['terms.agree']);
  await v.tap(V['join.send']);
  await v.sees(V['join.waiting']);
  await call('POST', `staff/vendors/${mine.membershipId}/decision`, admin, { approve: true });
  await v.tap(V['join.check']);
  await v.sees(V['jobs.on']);
  step('office asks for one paper again, then approves');

  // Only this vendor is free, so the offer is certain to come here
  const all = await call('GET', 'staff/vendors?kycStatus=APPROVED', admin);
  for (const m of ['9100000001', '9100000002', '9100000003']) {
    const { devCode } = await call('POST', 'auth/otp/send', null, { mobile: m });
    const t = (await call('POST', 'auth/otp/verify', null, { mobile: m, code: devCode, app: 'vendor', deviceId: 'e2e' })).accessToken;
    await call('PUT', 'vendor/online', t, { online: false });
  }
  assert.ok(all.length >= 4 && hq);

  // ── Customer books, in Telugu, with voice and pictures ──
  await c.page.goto(CUSTOMER);
  await c.page.getByRole('button', { name: 'తెలుగు' }).click();
  await c.tap(C['common.next']);
  await c.tap(C['welcome.read_no']);
  await c.sees(C['area.title']);
  await c.tap(C['area.here']);
  await c.sees(C['home.title']);
  await c.page.locator('input[type=search]').fill('fan odala');
  await c.visible('a.hit').first().click();
  await c.visible('.var').first().locator('.add').click();
  await c.tap(C['cart.view']);
  await c.tap(C['cart.next']);
  await c.visible('input[name=mobile]').fill('97' + digits);
  await c.tap(C['login.send']);
  await c.visible('button.note').click();
  await c.sees(C['login.ask_name']);
  await c.visible('input[name=name]').fill('Lakshmi');
  await c.tap(C['common.next']);
  await c.sees(C['address.pin']);
  await c.tap(C['area.here']);
  await c.visible('input[name=line1]').fill('7, Temple Street');
  await c.visible('input[name=area]').fill('T Nagar');
  await c.visible('input[name=pincode]').fill('600017');
  await c.tap(C['address.save']);
  await c.sees(C['slot.title']);
  // Monday to Saturday, 9 to 6: the vendor's hours decide what the customer can choose
  for (let n = 1; n < 7; n++) {
    await c.visible('.days button').nth(n).click();
    await c.page.waitForTimeout(900);
    if (await c.visible('.time > button').count()) break;
  }
  await c.sees('10 AM');
  assert.equal(await c.visible('.time > button').filter({ hasText: /^8 AM/ }).count(), 0, 'no 8 AM slot: the vendor starts at 9');
  await c.visible('.time > button').first().click();
  await c.sees(C['confirm.pay']);
  await c.page.waitForTimeout(600);
  await c.tap(C['confirm.book']);
  await c.sees(C['status.BOOKED']);

  // ── The offer rings on the vendor's phone ──
  await v.page.locator('hs-offer .full').waitFor({ timeout: 12000 });
  await v.sees('சீலிங் ஃபேன் பழுது');
  for (const b of ['yes', 'no']) {
    const box = await v.page.locator(`hs-offer .${b}`).evaluate((e) => ({ right: e.getBoundingClientRect().right, over: e.scrollWidth - e.clientWidth }));
    assert.ok(box.right <= 390 && box.over <= 0, `offer button ${b} is cut off`);
  }
  await v.sees('Chennai');
  assert.equal(await v.page.locator('hs-offer').getByText('Temple').count(), 0, 'no street before accepting');
  await v.shot('07-offer');
  await v.page.locator('hs-offer .yes').click();
  await v.sees('7, Temple Street');
  await v.shot('08-job');
  await c.sees(C['status.ASSIGNED']);
  step('customer books in Telugu; the job rings in Tamil on the vendor phone');

  await v.ctx.setGeolocation({ latitude: 13.0525, longitude: 80.2466 });
  await v.tap(V['job.go']);
  await v.sees(V['status.ON_THE_WAY']);
  await c.page.locator('hs-route-map .bike').waitFor({ timeout: 20000 });
  await c.page.locator('.face img').waitFor({ timeout: 12000 });
  await c.shot('09-customer-map');
  await v.tap(V['job.reached']);
  await v.sees(V['errors.too_far']);
  await v.ctx.setGeolocation(HOME);
  await v.tap(V['job.reached']);
  await v.sees(V['job.ask_code']);
  const otp = (await c.visible('.digits').innerText()).trim();
  await v.visible('.code').fill(otp);
  await v.shot('10-code');
  await v.tap(V['job.start']);
  await v.sees(V['status.IN_PROGRESS']);
  step('customer sees the vendor on the map; arrival only at the house; start with the code');

  assert.ok(await v.visible('.dock .btn').isDisabled(), 'cannot finish without photos');
  await camera(v.visible('.shot').first());
  await v.page.locator('.shot.ok').first().waitFor();
  await v.tap(V['job.extra']);
  await v.sees(V['job.extra_pick']);
  await v.page.locator('ion-modal .list button').filter({ hasText: 'ரெகுலேட்டர்' }).click();
  await v.sees(V['job.WAITING_APPROVAL']);
  await v.page.waitForTimeout(600);
  await v.shot('11-working');
  await c.sees(C['order.extra']);
  await c.tap(C['order.extra_yes']);
  await v.sees(V['job.answered']);
  await camera(v.visible('.shot').last());
  await v.page.locator('.shot.ok').nth(1).waitFor();
  await v.tap(V['job.done']);
  await v.sees(V['job.collect']);
  await v.shot('12-collect');
  await v.tap(V['job.got_cash']);
  await v.page.locator('ion-alert .alert-button').last().click();
  await v.sees(V['claim.wait']);
  await v.shot('12-waiting');
  // The vendor's word alone is not a payment: first "no", then the QR code is offered, then cash again and "yes"
  await c.sees(C['claim.yes']);
  await c.shot('12-did-you-pay');
  await c.tap(C['claim.no']);
  await v.sees(V['claim.denied']);
  await v.tap(V['job.online']);
  await v.page.locator('hs-qr svg').waitFor();
  await v.shot('12-qr');
  const link = await v.page.locator('ion-modal a[target=_blank]').getAttribute('href');
  const guest = await phone('guest');
  await guest.page.goto(link.replace('http://localhost:4200', CUSTOMER));
  await guest.page.locator('.sum').waitFor();
  await guest.shot('12-pay-page');
  await guest.ctx.close();
  await v.tap(V['common.close'], 'button');
  await v.page.waitForTimeout(500);
  await v.tap(V['job.got_cash']);
  await v.page.locator('ion-alert .alert-button').last().click();
  await v.sees(V['claim.wait']);
  await c.tap(C['claim.yes']);
  await v.sees(V['job.earned']);
  await v.shot('13-earned');
  await c.sees(C['status.PAID']);
  step('photos, extra work approved on the other phone, cash, both phones say paid');

  await v.page.goto(`${VENDOR}/tabs/money`);
  await v.sees(V['money.you_owe']);
  assert.match(await v.visible('.today b').innerText(), /₹278.40/);
  await v.shot('14-money');
  await v.page.goto(`${VENDOR}/tabs/calendar`);
  await v.sees(V['cal.hours']);
  await v.visible('.on-off').last().click(); // Sunday on
  await v.tap(V['cal.save']);
  await v.sees(V['cal.saved']);
  await v.tap(V['cal.take']);
  await v.sees(V['cal.leave_ok']);
  await v.shot('15-hours');
  await v.page.goto(`${VENDOR}/tabs/me`);
  await v.visible('button[role=switch]').click();
  await v.shot('16-me');
  await v.page.goto(`${VENDOR}/tabs/jobs`);
  await v.sees(V['jobs.none']);
  await v.visible('.live').click();
  await v.sees(V['jobs.off_sub']);
  await v.shot('17-jobs-off');
  step('money, hours, leave, voice mode, going offline');

  for (const l of ['te', 'kn', 'ml', 'hi', 'en']) {
    const t = await (await fetch(`${VENDOR}/i18n/${l}.json`)).json();
    await v.page.evaluate((l) => localStorage.setItem('hs.lang', JSON.stringify(l)), l);
    await v.page.setViewportSize({ width: 340, height: 720 });
    for (const [n, key] of [['jobs', 'jobs.none'], ['money', 'money.today'], ['calendar', 'cal.hours'], ['me', 'account.lang']]) {
      await v.page.goto(`${VENDOR}/tabs/${n}`);
      await v.sees(t[key]);
      // Content must not be wider than the phone
      const over = await v.page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.ion-page:not(.ion-page-hidden) .wrap *')].map((e) => e.getBoundingClientRect().right)) - innerWidth);
      assert.ok(over <= 0, `${l} ${n} is ${over}px too wide`);
      await v.shot(`20-${n}-${l}`);
    }
  }
  step('every language on a small phone');
  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (e) {
  await v.page.screenshot({ path: `${SHOTS}/failed-vendor.png` });
  await c.page.screenshot({ path: `${SHOTS}/failed-customer.png` });
  console.error('FAILED', v.page.url(), c.page.url(), '\n', String(e).slice(0, 1500), problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
