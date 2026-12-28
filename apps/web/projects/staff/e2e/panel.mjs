/**
 * The office at work, on screen, for each role: an executive books by phone, assigns a vendor and asks for a new amount;
 * the branch admin approves money, papers and prices; head office opens a branch, sets switches and pauses a branch.
 * The API is used only to prepare what comes from other apps (a vendor's papers, a customer's call request).
 * Needs: API on :3000 (freshly seeded), staff panel on :4400, Chrome. Run: npm run e2e:staff
 */
import assert from 'node:assert/strict';
import { browser, call, desk, digits, E, PANEL, problems, SHOTS, step, T, token } from './desk.mjs';

let page;
try {
  /* From the other apps: a vendor who sent papers, and a customer who asked for a call */
  const nv = '95' + digits;
  let vt = await token(nv, 'vendor');
  const areas = await call('GET', 'areas');
  const chn = areas.find((a) => a.nameEn === 'Chennai').orgId;
  const tree = await call('GET', `catalog/tree?orgId=${chn}&lang=en`);
  const services = tree.flatMap((c) => c.subcategories.flatMap((s) => s.services));
  const reg = await call('POST', 'vendor/register', vt, { name: 'Bala Kumar', orgId: chn, baseLat: 13.05, baseLng: 80.24, radiusKm: 10, serviceIds: [services[0].id] });
  vt = await token(nv, 'vendor');
  const draw = await (await browser.newPage()).evaluateHandle(() => 0);
  const paper = async (label) => {
    const b64 = await draw.evaluate((_, t) => { const k = document.createElement('canvas'); k.width = 800; k.height = 600; const g = k.getContext('2d'); g.fillStyle = '#c9d2ea'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#38426b'; g.font = 'bold 72px sans-serif'; g.fillText(t, 60, 320); return k.toDataURL('image/jpeg').split(',')[1]; }, label);
    return new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' });
  };
  for (const type of ['SELFIE', 'AADHAAR', 'PAN', 'ADDRESS']) {
    const f = new FormData();
    f.append('type', type);
    if (type === 'AADHAAR') f.append('aadhaarLast4', '4321');
    f.append('file', await paper(type), 'p.jpg');
    await call('POST', 'vendor/documents', vt, f);
  }
  await call('PUT', 'vendor/payout', vt, { kind: 'UPI', holder: 'Bala Kumar', account: 'bala@okaxis' });
  await call('POST', 'vendor/submit', vt, { termsVersion: reg.termsVersion });
  const variant = services[0].variants[0];
  await call('POST', 'leads/call-me-back', null, { lat: 13.0418, lng: 80.2341, mobile: '97' + digits, name: 'Lakshmi', lang: 'te', context: { screen: 'service', voiceMode: true, cart: [{ code: variant.code, qty: 2 }] } });

  /* ── Executive ── */
  const x = await desk('executive', '9000000012');
  page = x.page;
  for (const hidden of ['money', 'prices', 'settings', 'branches', 'staff', 'activity', 'approvals']) assert.equal(await x.page.locator('nav a').filter({ hasText: E[`menu.${hidden}`] }).count(), 0, hidden);
  await x.sees(E['today.leads']);
  assert.equal(await x.page.getByText(E['today.commission']).count(), 0);
  await x.shot('01-exec-today');
  await x.page.goto(`${PANEL}/money`); // typing the address does not help
  await x.sees(E['today.needs']);
  step('executive sees only their own menu; no money');

  await x.menu('calls');
  await x.sees('Lakshmi');
  assert.match(await x.seen('of-number').first().innerText(), /X/);
  assert.equal(await x.seen('button').filter({ hasText: E['num.show'] }).count(), 0);
  await x.shot('02-exec-calls');
  await x.seen('section').filter({ hasText: 'Lakshmi' }).getByText(E['calls.book'], { exact: true }).click();
  await x.sees(E['book.what']);
  await x.page.waitForFunction(() => document.querySelector('.tot')?.textContent !== '₹0'); // her cart came along
  await x.seen('input[name=l1]').fill('12, Usman Road');
  await x.seen('input[name=area]').fill('T. Nagar');
  await x.seen('input[name=pin]').fill('600017');
  await x.seen('.tabs button').nth(3).click(); // tomorrow: in the evening today has no time left
  await x.seen('.slots button:not([disabled])').first().click();
  await x.sees(E['book.auto']);
  await x.page.locator('label.pick').nth(1).waitFor();
  await x.shot('03-exec-book');
  await x.seen('label.pick').nth(1).click();
  await x.tap(E['book.do']);
  await x.sees(E['order.history']);
  await x.sees(E['status.ASSIGNED']);
  await x.sees(E['order.cannot_read']);
  await x.shot('04-exec-order');
  step('a call becomes a booking with a chosen vendor, on one screen');

  await x.tap(E['order.change_vendor']);
  await x.page.locator('dialog .cand').first().waitFor();
  await x.shot('05-exec-vendors');
  await x.page.locator('dialog .cand').last().click();
  await x.page.locator('dialog[open]').waitFor({ state: 'detached' });
  await x.tap(E['order.change_amount']);
  await x.sees(E['order.needs_admin']);
  const price = x.page.locator('dialog[open] table input[type=number]').nth(1);
  const old = Number(await price.inputValue());
  await price.fill(String(old - 20));
  await x.page.locator('dialog textarea').fill('Told a lower price on the phone');
  await x.shot('06-exec-amount');
  await x.tap(E['order.ask']);
  await x.sees(E['ov.PENDING_APPROVAL']);
  const orderNo = (await x.seen('h1').innerText()).split(/\s/)[0];
  step('executive can only ask for a new amount');

  /* ── Branch admin ── */
  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.sees(E['today.commission']);
  assert.equal(await a.page.locator('nav a').filter({ hasText: E['menu.branches'] }).count(), 0);
  await a.shot('07-admin-today');
  await a.menu('approvals');
  await a.sees(orderNo);
  await a.shot('08-admin-approvals');
  await a.tap(E['ov.yes']);
  await a.sees(E['ov.none']);
  await a.menu('orders');
  await a.seen('input[type=search]').fill(orderNo);
  await a.page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  await a.shot('09-admin-orders');
  await a.seen('tbody tr').click();
  await a.sees(E['ov.APPLIED']);
  await a.tap(E['num.show']);
  await a.page.locator('dialog input[name=reason]').fill('Vendor cannot find the house');
  await a.page.locator('dialog button').filter({ hasText: E['num.show'] }).click();
  await a.sees('97' + digits);
  step('admin approves the amount and sees a full number after giving a reason');

  await a.menu('vendors');
  await a.sees('Bala Kumar');
  await a.seen('tbody tr').filter({ hasText: 'Bala Kumar' }).click();
  await a.page.waitForFunction(() => document.querySelectorAll('of-photo img').length === 4);
  await a.shot('10-admin-papers');
  await a.seen('.docs input[type=checkbox]').nth(2).check();
  await a.page.locator('textarea').fill('PAN photo is not clear');
  await a.tap(E['vendor.send_back'].replace('{n}', '1'));
  await a.sees(E['kyc.CHANGES_NEEDED']);
  assert.equal((await call('GET', 'vendor/me', vt)).kycStatus, 'CHANGES_NEEDED');
  const f = new FormData();
  f.append('type', 'PAN');
  f.append('file', await paper('PAN 2'), 'p.jpg');
  await call('POST', 'vendor/documents', vt, f);
  await call('POST', 'vendor/submit', vt, { termsVersion: reg.termsVersion });
  await a.menu('vendors');
  await a.seen('tbody tr').filter({ hasText: 'Bala Kumar' }).click();
  await a.tap(E['vendor.approve']);
  await a.page.locator('h1 .pill.go').waitFor();
  assert.equal((await call('GET', 'vendor/me', vt)).kycStatus, 'APPROVED');
  step('admin sends one paper back, then approves the vendor');

  await a.menu('prices');
  const box = a.seen('tbody input[type=number]').first();
  await box.waitFor();
  await box.fill('99999');
  assert.ok(await a.seen('tbody .btn').first().isDisabled());
  const min = Number(await box.getAttribute('min'));
  await box.fill(String(min));
  await a.shot('11-admin-prices');
  await a.tap(E['common.save']);
  await a.sees(E['common.saved']);
  const after = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`)).flatMap((c) => c.subcategories.flatMap((s) => s.services.flatMap((q) => q.variants)));
  assert.ok(after.some((v) => v.pricePaise === min * 100));
  await a.menu('money');
  await a.sees(E['money.hqPayablePaise']);
  await a.shot('12-admin-money');
  await a.menu('settings');
  await a.sees(E['feat.ASSIGNMENT']);
  assert.ok(await a.seen('.sw').first().isDisabled());
  await a.menu('staff');
  await a.tap(E['ppl.add']);
  await a.page.locator('dialog select[name=r]').waitFor();
  assert.equal(await a.page.locator('dialog select[name=r] option').count(), 2);
  await a.page.locator('dialog input[name=n]').fill('Divya');
  await a.page.locator('dialog input[name=m]').fill('94' + digits);
  await a.page.locator('dialog form button.btn:not(.quiet)').click();
  await a.sees('Divya');
  await a.shot('13-admin-staff');
  await a.menu('activity');
  await a.sees(E['act.PII_VIEWED']);
  await a.sees('Vendor cannot find the house');
  await a.shot('14-admin-activity');
  step('admin sets a price within limits, sees money, adds an executive, reads the log');

  /* ── Head office ── */
  const h = await desk('hq', '9000000001');
  page = h.page;
  await h.menu('branches');
  await h.sees('Chennai');
  await h.shot('15-hq-branches');
  await h.tap(E['br.new']);
  const code = 'V' + [...digits.slice(-3)].map((n) => String.fromCharCode(65 + Number(n))).join('');
  await h.page.locator('dialog input[name=n]').fill('Vellore');
  await h.page.locator('dialog input[name=c]').fill(code);
  await h.page.locator('dialog input[name=ln]').fill('வேலூர்');
  await h.shot('16-hq-new-branch');
  await h.page.locator('dialog button').filter({ hasText: E['br.create'] }).click();
  const card = h.seen('section').filter({ hasText: 'Vellore' });
  await card.waitFor();
  assert.ok(await card.getByText(E['br.go']).isDisabled());
  await card.locator('li').nth(1).getByText(E['br.add']).click();
  await h.page.locator('dialog input[name=k]').fill('rzp_test_VLR');
  await h.page.locator('dialog input[name=s]').fill('test_secret_1');
  await h.page.locator('dialog input[name=w]').fill('test_hook_1');
  await h.page.locator('dialog button.btn').filter({ hasText: E['common.save'] }).click();
  await card.locator('li').nth(2).getByText(E['br.add']).click();
  await h.page.locator('dialog input[name=n]').fill('Vellore Admin');
  await h.page.locator('dialog input[name=m]').fill('93' + digits);
  await h.page.locator('dialog form button.btn:not(.quiet)').click();
  await h.sees('Vellore Admin');
  await h.menu('branches');
  await h.shot('17-hq-checklist');
  await card.getByText(E['br.go']).click();
  await card.locator('.pill.go').waitFor();
  assert.ok((await call('GET', 'serviceability?lat=12.92&lng=79.13')).served);
  step('HQ opens a branch: list first, then live');

  await h.page.locator('header select').selectOption({ label: 'Chennai' });
  await h.page.waitForTimeout(800);
  await h.menu('settings');
  const cash = h.seen('section').filter({ hasText: E['feat.CASH_PAYMENT'] }).locator('.sw');
  await cash.click();
  await h.page.locator('.sw:not(.on)').waitFor();
  await h.shot('18-hq-settings');
  await cash.click();
  await h.menu('branches');
  const tpt = h.seen('section').filter({ hasText: 'Tirupati' });
  await tpt.getByText(E['br.change'], { exact: true }).click();
  await h.page.locator('dialog input[type=radio]').nth(2).check();
  await h.page.locator('dialog input[name=why]').fill('Share not paid for 2 weeks');
  await h.shot('19-hq-pause');
  await h.page.locator('dialog button.btn').filter({ hasText: E['common.save'] }).click();
  await tpt.locator('.pill.bad').waitFor();
  const t = await desk('tirupati', '9000000021');
  await t.sees('Share not paid for 2 weeks');
  await t.shot('20-branch-sees-why');
  step('HQ switches a feature and pauses a branch; the branch sees why');

  /* ── Tamil, and a small window ── */
  page = a.page;
  await a.page.locator('header button[lang=ta]').click();
  for (const m of ['today', 'orders', 'money', 'settings', 'activity', 'prices', 'staff']) {
    await a.menu(m, T);
    await a.shot(`21-ta-${m}`);
  }
  await a.page.setViewportSize({ width: 390, height: 844 });
  for (const m of ['today', 'calls', 'book', 'orders', 'settings']) {
    await a.menu(m, T);
    await a.shot(`22-phone-${m}`);
  }
  step('Tamil, and usable on a phone');
  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (e) {
  await page?.screenshot({ path: `${SHOTS}/failed.png` });
  console.log('problems', problems);
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
