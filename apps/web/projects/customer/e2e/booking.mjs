/**
 * Drives the customer app in a phone-size browser against the real API, with a vendor acting through the API.
 * Needs: API on :3000 (seeded, OTP_DEV_ECHO), app on :4200, Chrome. Run: npm run e2e:customer
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const APP = process.env.APP_URL ?? 'http://localhost:4200';
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
const SHOTS = process.env.SHOTS ?? 'projects/customer/e2e/shots';
mkdirSync(SHOTS, { recursive: true });
const MOBILE = '98' + String(Date.now()).slice(-8);
const i18n = async (l) => (await fetch(`${APP}/i18n/${l}.json`)).json();
const ta = await i18n('ta');
const te = await i18n('te');

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ta-IN', hasTouch: true });
const page = await ctx.newPage();
// Map tiles are not part of this test: a plain tile keeps it independent of the internet.
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path d="M0 0h256v256H0z" fill="#e9e4ec"/><path d="M0 90h256M120 0v256" stroke="#fff" stroke-width="14"/></svg>';
await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: TILE }));
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !/tile|ERR_|Failed to load resource/.test(m.text()) && problems.push(`console: ${m.text()}`));

const visible = (sel) => page.locator(`.ion-page:not(.ion-page-hidden):not([aria-hidden=true]) ${sel}, ion-modal ${sel}, ion-alert ${sel}`).locator('visible=true');
/** Taps, then waits out the page change so the next step never hits the page that is leaving. */
const tap = async (text, sel = 'button, a') => { await visible(`:is(${sel})`).filter({ hasText: text }).last().click(); await page.waitForTimeout(500); };
const sees = (text) => page.getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout: 12000 });
const shot = async (name) => { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const step = (s) => console.log('✓', s);
const call = async (method, path, token, body) => {
  const r = await fetch(`${API}/${path}`, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};

try {
  await page.goto(APP);
  await sees('తెలుగు');
  await page.getByRole('button', { name: 'தமிழ்' }).click();
  await sees(ta['welcome.lang']);
  await shot('01-language');
  await tap(ta['common.next']);
  await sees(ta['welcome.read']);
  await shot('02-can-you-read');
  await tap(ta['welcome.read_yes']);
  await sees(ta['area.title']);
  await sees('சென்னை');
  await shot('03-area');
  await tap('சென்னை');
  await sees(ta['home.title']);
  await sees('மின்சார வேலை');
  await shot('04-home');
  step('first run: language, mode, area');

  const search = page.locator('input[type=search]');
  await search.fill('fan odala');
  await sees('மின்விசிறி பழுது நீக்கம்');
  assert.equal(await visible('a.hit').first().innerText().then((t) => t.includes('பழுது')), true, 'repair is the first hit');
  await search.fill('தண்ணி ஒழுகுது');
  await sees('குழாய் பழுது');
  await search.fill('');
  step('everyday words find the right service');

  await tap(ta['talk.banner']);
  await sees(ta['talk.title']);
  await page.locator('ion-modal input[type=tel]').fill('97' + MOBILE.slice(2));
  await shot('05-talk-to-us');
  await page.locator('ion-modal form button').first().click();
  await sees(ta['talk.done']);
  await page.locator('ion-modal .done ~ button').click();
  await page.locator('ion-modal.talk').waitFor({ state: 'hidden' });
  step('guest leaves a call-back request');

  await tap('மின்சார வேலை');
  await sees('மின்விசிறி பொருத்துதல்');
  await shot('06-category');
  await tap('மின்விசிறி பொருத்துதல்');
  await sees('சீலிங் ஃபேன்');
  await visible('.var').first().getByRole('button', { name: new RegExp(ta['cart.add']) }).click();
  await visible('.var').first().getByRole('button', { name: ta['a11y.more'] }).click();
  await sees('₹458');
  await shot('07-price-list');
  await tap(ta['cart.view']);
  await sees(ta['cart.title']);
  await shot('08-cart');
  step('price list and guest cart');

  await tap(ta['cart.next']);
  await sees(ta['login.ask_mobile']);
  await visible('input[name=mobile]').fill(MOBILE);
  await shot('09-login');
  await tap(ta['login.send']);
  await sees(ta['login.ask_code']);
  await visible('input[name=code]').fill('000000');
  await sees(ta['errors.otp_wrong']);
  const dev = (await visible('button.note').innerText()).match(/\d{6}/)[0];
  await visible('input[name=code]').fill(dev);
  await sees(ta['login.ask_name']);
  await visible('input[name=name]').fill('Meena S');
  await tap(ta['common.next']);
  step('login only at checkout; wrong code is explained in Tamil');

  await sees(ta['address.pin']);
  assert.equal(await page.locator('.msg.bad').count(), 0, 'the old error is gone');
  await visible('input[name=line1]').fill('14, 2nd Main Road');
  await visible('input[name=area]').fill('T Nagar');
  await visible('input[name=pincode]').fill('600017');
  await tap(ta['address.save']);
  await sees(ta['address.not_found']); // no address server here: the pin is asked for instead of guessed
  await shot('10-address');
  await tap(ta['address.save']);
  await sees(ta['slot.title']);
  await visible('.days button').nth(1).click();
  await visible('.time > button').first().waitFor();
  await shot('11-slots');
  await visible('.time > button').first().click();
  await sees(ta['confirm.pay']);
  await page.waitForTimeout(500); // let the page change finish
  assert.match(await visible('.sum').innerText(), /₹458/);
  await shot('12-confirm');
  await tap(ta['confirm.book']);
  await sees(ta['status.BOOKED']);
  await shot('13-booked');
  const orderId = page.url().split('/').pop();
  assert.equal(await page.evaluate(() => localStorage.getItem('hs.cart')), '{}', 'cart is emptied');
  step('address, slot, server price, booked');

  let vendor;
  for (const mobile of ['9100000001', '9100000002', '9100000003']) {
    const { devCode } = await call('POST', 'auth/otp/send', null, { mobile });
    const { accessToken } = await call('POST', 'auth/otp/verify', null, { mobile, code: devCode, app: 'vendor', deviceId: 'e2e' });
    const offer = (await call('GET', 'vendor/offers', accessToken)).find((o) => o.orderId === orderId);
    if (offer) { vendor = accessToken; await call('POST', `vendor/offers/${offer.offerId}/accept`, accessToken); break; }
  }
  assert.ok(vendor, 'some vendor got the offer');
  await sees(ta['status.ASSIGNED']);
  await sees(ta['order.code']);
  await call('POST', `vendor/jobs/${orderId}/on-the-way`, vendor);
  await sees(ta['order.cancel']);
  await page.locator('.state.go h1').filter({ hasText: ta['status.ON_THE_WAY'] }).waitFor({ timeout: 12000 });
  await call('POST', `vendor/jobs/${orderId}/location`, vendor, { lat: 13.06, lng: 80.25 });
  await page.locator('hs-route-map .bike').waitFor({ timeout: 12000 });
  await shot('14-on-the-way');
  const otp = (await visible('.digits').innerText()).trim();
  const job = await call('GET', `vendor/jobs/${orderId}`, vendor);
  await call('POST', `vendor/jobs/${orderId}/arrived`, vendor, { lat: job.address.lat, lng: job.address.lng });
  await call('POST', `vendor/jobs/${orderId}/start`, vendor, { otp });
  const org = (await (await fetch(`${API}/areas?lang=en`)).json()).find((a) => a.name === 'Chennai').orgId;
  const tree = await (await fetch(`${API}/catalog/tree?orgId=${org}&lang=en`)).json();
  const regulator = tree.flatMap((c) => c.subcategories.flatMap((s) => s.services.flatMap((v) => v.variants))).find((v) => v.code === 'regulator-replace');
  await call('POST', `vendor/jobs/${orderId}/extra-items`, vendor, { variantId: regulator.id, qty: 1 });
  await sees(ta['order.extra']);
  await shot('15-extra-item');
  await tap(ta['order.extra_yes']);
  await page.locator('.ask').waitFor({ state: 'detached' });
  for (const kind of ['BEFORE', 'AFTER']) {
    const form = new FormData();
    for (const [k, v] of Object.entries({ kind, lat: job.address.lat, lng: job.address.lng, takenAt: new Date().toISOString() })) form.set(k, String(v));
    form.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')]), 'job.png');
    const r = await fetch(`${API}/vendor/jobs/${orderId}/photos`, { method: 'POST', headers: { authorization: `Bearer ${vendor}` }, body: form });
    assert.equal(r.status, 201);
  }
  await call('POST', `vendor/jobs/${orderId}/complete`, vendor);
  await sees(ta['order.pay_now']);
  assert.match(await visible('.big').first().innerText(), /₹607/);
  await shot('16-pay');
  await tap(ta['order.pay_now']);
  await page.locator('.state.done h1').filter({ hasText: ta['status.PAID'] }).waitFor({ timeout: 12000 });
  await shot('17-paid');
  step('tracking updates itself; start code, extra item, online payment, paid');

  // Prepaid booking, then cancel
  await page.goto(`${APP}/tabs/home`);
  await tap('குழாய் வேலை');
  await tap('குழாய் பழுது');
  await visible('.var button').filter({ hasText: ta['cart.add'] }).first().click();
  await tap(ta['cart.view']);
  await tap(ta['cart.next']);
  await tap('14, 2nd Main Road');
  await visible('.days button').nth(2).click();
  await visible('.time > button').first().click();
  await tap(ta['confirm.online']);
  await tap(ta['confirm.pay_book']);
  await sees(ta['status.BOOKED']);
  await tap(ta['order.cancel']);
  await page.locator('ion-alert .alert-button-role-destructive').click();
  await page.locator('.state.bad').waitFor({ timeout: 12000 });
  step('prepaid booking with a saved address, then cancelled');

  await page.goto(`${APP}/tabs/orders`);
  await sees(ta['status.PAID']);
  await shot('18-bookings');

  // Expired access token: the app refreshes by itself
  await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('hs.tokens')); t.a = 'expired'; localStorage.setItem('hs.tokens', JSON.stringify(t)); });
  await page.goto(`${APP}/order/${orderId}`);
  await sees(ta['status.PAID']);
  step('expired session is renewed silently');

  // Voice-and-picture mode in Telugu
  await page.goto(`${APP}/tabs/account`);
  await visible('button[role=switch]').click();
  await page.getByRole('button', { name: 'తెలుగు' }).click();
  await sees(te['account.lang']);
  await shot('19-account');
  await page.goto(`${APP}/tabs/home`);
  await sees('ఎలక్ట్రీషియన్');
  await shot('20-home-telugu-voice');
  for (const l of ['kn', 'ml', 'hi', 'en']) {
    await page.evaluate((l) => localStorage.setItem('hs.lang', JSON.stringify(l)), l);
    await page.setViewportSize({ width: 340, height: 700 });
    for (const [name, path] of [['home', 'tabs/home'], ['account', 'tabs/account']]) {
      await page.goto(`${APP}/${path}`);
      await sees((await i18n(l))[name === 'home' ? 'home.title' : 'account.lang']);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(over <= 0, `${l} ${name} overflows by ${over}px`);
      await shot(`21-${name}-${l}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${APP}/tabs/home`);
  await sees('Electrician');
  await sees('Chennai');
  await shot('22-desktop');
  step('all six languages, small phone and desktop');

  // API unreachable
  await page.route('**/api/v1/**', (r) => r.abort());
  await page.goto(`${APP}/tabs/home`);
  await sees((await i18n('en'))['errors.network']);
  step('no internet: clear message and retry');
  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (e) {
  await page.screenshot({ path: `${SHOTS}/failed.png` });
  console.error('FAILED at', page.url(), '\n', e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
