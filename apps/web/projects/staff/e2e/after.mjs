/**
 * After the job, on screen: the customer rates, downloads the bill and complains with a photo; the office notes, stops the
 * vendor and settles; a late cancellation shows its fee first, is paid online, and another is waived.
 * Needs: API on :3000 (freshly seeded), panel on :4400, customer app on :4200. Run: npm run e2e:after
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { API, browser, call, desk, E, problems, SHOTS, step, T, token } from './desk.mjs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = { lat: 13.0418, lng: 80.2341 };
let page;
try {
  const admin = await token('9000000011', 'staff');
  const vt = await token('9100000001', 'vendor');
  const ct = await token('9800000001', 'customer');
  const chn = (await call('GET', 'staff/orgs', admin))[0].id;
  const vendor = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((v) => v.name === 'Murugan K');
  const item = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`))[0].subcategories[0].services[0].variants[0];
  const book = async (days, utcHour) => {
    const lead = await call('POST', 'staff/leads', admin, { orgId: chn, mobile: '9800000001', source: 'PHONE' });
    const ymd = new Date(Date.now() + days * 86400000 + 330 * 60000).toISOString().slice(0, 10);
    return (await call('POST', `staff/leads/${lead.id}/convert`, admin, { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: [{ variantId: item.id, qty: 1 }], slotStart: `${ymd}T${utcHour}:30:00.000Z`, membershipId: vendor.membershipId })).id;
  };
  const job = (id, p, body = {}) => call('POST', `vendor/jobs/${id}/${p}`, vt, body);
  const done = await book(1, '04');
  await job(done, 'on-the-way');
  await job(done, 'arrived', at);
  await job(done, 'start', { otp: (await call('GET', `orders/${done}`, ct)).startOtp });
  for (const kind of ['BEFORE', 'AFTER']) {
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind, ...at, takenAt: new Date().toISOString() })) f.append(k, String(v));
    f.append('file', new Blob([PNG], { type: 'image/png' }), 'p.png');
    await job(done, 'photos', f);
  }
  await job(done, 'complete');
  await job(done, 'collect', { amountPaise: item.pricePaise, method: 'CASH' });

  /* ── Customer's phone, in Tamil ── */
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, acceptDownloads: true });
  const c = await ctx.newPage();
  page = c;
  c.on('pageerror', (e) => problems.push(`customer: ${e.message}`));
  const C = await (await fetch(`${CUSTOMER}/i18n/ta.json`)).json();
  const visible = (sel) => c.locator(`.ion-page:not(.ion-page-hidden) ${sel}`).locator('visible=true');
  const press = (t) => c.locator('button, a, ion-tab-button').filter({ hasText: t }).locator('visible=true').last().click();
  const sees = (t) => c.getByText(t).locator('visible=true').first().waitFor({ timeout: 12000 });
  const shot = async (n) => { await c.waitForTimeout(400); await c.screenshot({ path: `${SHOTS}/${n}.png` }); };
  await c.goto(CUSTOMER);
  await press('தமிழ்');
  await press(C['common.next']);
  await press(C['welcome.read_yes']);
  await press('சென்னை');
  await c.locator('.cats').waitFor();
  await c.goto(`${CUSTOMER}/order/${done}`);
  await visible('input[name=mobile]').fill('9800000001');
  await press(C['login.send']);
  await visible('button.note').click();
  await sees(C['status.PAID']);
  await visible('.stars button').nth(1).click();
  await sees(C['rate.2']);
  await visible('.tags button').first().click();
  await visible('section.rate textarea').fill('ஒரு மணி நேரம் தாமதம்');
  await visible('section.rate').scrollIntoViewIfNeeded();
  await shot('50-rate');
  await press(C['rate.send']);
  await sees(C['rate.given']);
  const [dl] = await Promise.all([c.waitForEvent('download'), visible('button.bill').first().click()]);
  assert.match(dl.suggestedFilename(), /^CHN\d{4}-\d{5}\.pdf$/);
  assert.equal(readFileSync(await dl.path()).subarray(0, 5).toString(), '%PDF-');
  step('customer gives stars and gets the bill');

  await press(C['wrong.button']);
  assert.equal(await visible('.kinds button').filter({ hasText: C['wrong.WRONG_FEE'] }).count(), 0); // no fee here
  await visible('.kinds button').filter({ hasText: C['wrong.THEFT'] }).click();
  await visible('.kinds').scrollIntoViewIfNeeded();
  await shot('51-wrong');
  await press(C['wrong.send']);
  await sees(C['wrong.working']);
  const jpeg = await c.evaluate(() => { const k = document.createElement('canvas'); k.width = 900; k.height = 700; const g = k.getContext('2d'); g.fillStyle = '#9bb'; g.fillRect(0, 0, 900, 700); return k.toDataURL('image/jpeg').split(',')[1]; });
  writeFileSync('/tmp/hs-wrong.jpg', Buffer.from(jpeg, 'base64'));
  const [chooser] = await Promise.all([c.waitForEvent('filechooser'), press(C['wrong.photo'])]);
  await chooser.setFiles('/tmp/hs-wrong.jpg');
  await sees('(1)');
  await shot('52-complaint-open');
  step('customer complains by picture and adds a photo');

  /* ── Office ── */
  const x = await desk('executive', '9000000012');
  page = x.page;
  await x.seen('a.need.hot').filter({ hasText: E['today.complaints'] }).click();
  await x.sees(E['cmp.urgent']);
  await x.page.waitForFunction(() => document.querySelectorAll('of-photo img').length === 1);
  await x.tap(E['cmp.note'], 'button');
  await x.page.locator('dialog[open] textarea').fill('Called the vendor, he is coming to the office');
  await x.page.locator('dialog[open] .btn:not(.quiet)').click();
  await x.sees('he is coming to the office');
  await x.shot('53-complaints');
  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.menu('vendors');
  await a.tap(E['kyc.APPROVED']);
  await a.seen('tbody tr').filter({ hasText: 'Murugan K' }).click();
  await a.sees('ஒரு மணி நேரம் தாமதம்');
  await a.shot('54-vendor-record');
  await a.tap(E['vendor.stop'], 'button');
  await a.page.locator('dialog[open] input').fill('Theft complaint');
  await a.page.locator('dialog[open] .btn.danger').click();
  await a.sees(E['vendor.stopped']);
  await a.tap(E['vendor.allow'], 'button');
  await a.page.locator('dialog[open] input').fill('Ring was found');
  await a.page.locator('dialog[open] .btn:not(.quiet)').click();
  await a.page.getByText(E['vendor.stopped'], { exact: true }).waitFor({ state: 'detached' });
  page = x.page;
  await x.tap(E['cmp.resolve'], 'button');
  await x.page.locator('dialog[open] textarea').fill('மோதிரம் வீட்டிலேயே கிடைத்தது. நன்றி.');
  await x.page.locator('dialog[open] .btn:not(.quiet)').click();
  await x.sees(E['cmp.none']);
  page = c;
  await c.reload();
  await sees('மோதிரம் வீட்டிலேயே கிடைத்தது. நன்றி.');
  step('office notes, stops and allows the vendor, settles; the customer reads the answer');

  /* ── Fees ── */
  const o = await book(2, '04');
  await c.goto(`${CUSTOMER}/order/${o}`);
  await sees(C['status.ASSIGNED']);
  await press(C['order.cancel']);
  await c.locator('ion-alert').waitFor();
  assert.equal(await c.getByText('₹100').count(), 0); // free so far
  await job(o, 'on-the-way'); // the vendor leaves while the customer is thinking
  await c.locator('ion-alert .alert-button-role-destructive').click();
  await c.locator('ion-alert').getByText(C['fee.if_cancel'].replace('{p}', '₹100')).waitFor({ timeout: 12000 });
  await shot('55-cancel-fee');
  await c.locator('ion-alert .alert-button-role-destructive').click();
  await sees(C['fee.cancel']);
  await shot('56-fee-due');
  await press(C['order.pay_now']);
  await sees(C['fee.paid']);
  await c.goto(`${CUSTOMER}/tabs/orders`);
  await sees(C['status.CANCELLED']);
  step('a fee is shown before it is charged, even when the vendor leaves meanwhile, and paid online');

  const w = await book(3, '04');
  await job(w, 'on-the-way');
  page = a.page;
  await a.page.goto(`${(process.env.STAFF_URL ?? 'http://localhost:4400')}/orders/${w}`);
  await a.tap(E['order.cancel'], 'button');
  await a.page.locator('dialog[open] input[name=byc]').check();
  await a.sees(E['order.fee_applies'].replace('{p}', '₹100'));
  await a.page.locator('dialog[open] input[name=why]').fill('Called: going out of town');
  await a.shot('57-staff-cancel');
  await a.page.locator('dialog[open] .btn.danger').click();
  await a.sees(E['fee.DUE']);
  await a.tap(E['fee.waive'], 'button');
  await a.page.locator('dialog[open] input[name=wv]').fill('Old customer');
  await a.page.locator('dialog[open] form .btn:not(.quiet)').click();
  await a.sees(E['fee.WAIVED']);
  await a.shot('58-fee-waived');

  const h = await desk('hq', '9000000001');
  page = h.page;
  await h.menu('branches');
  await h.seen('section').filter({ hasText: 'Puttur' }).getByText(E['br.change_keys'], { exact: true }).first().click();
  const dlg = (s) => page.locator(`dialog[open] ${s}`);
  await dlg('input[name=ln]').fill('Puttur Services');
  await dlg('textarea').fill('Main Road, Puttur 517583');
  await dlg('input[name=gs]').fill('37abc');
  assert.ok(await dlg('form .btn:not(.quiet)').isDisabled());
  await dlg('input[name=gs]').fill('37ABCDE1234F1Z5');
  await dlg('form .btn:not(.quiet)').click();
  await h.sees('Puttur Services, 37ABCDE1234F1Z5');
  await h.page.locator('header select').selectOption({ label: 'Chennai' });
  await h.page.waitForTimeout(800);
  await h.menu('settings');
  await h.sees(E['feat.CANCEL_FEE']);
  await h.seen('section').filter({ hasText: E['feat.CANCEL_FEE'] }).first().scrollIntoViewIfNeeded();
  await h.shot('59-fee-settings');
  page = a.page;
  await a.page.locator('header button[lang=ta]').click();
  await a.page.setViewportSize({ width: 390, height: 844 });
  await a.menu('complaints', T);
  await a.tap(T['cmp.g_RESOLVED']);
  await a.sees('மோதிரம்');
  await a.shot('60-phone-complaints');
  step('phone cancellation with fee, waived; bill details; settings; small window');

  // The confirm page tells the rule before booking, in every language without breaking a small phone
  page = c;
  for (const l of ['te', 'kn', 'ml', 'hi', 'en']) {
    await c.setViewportSize({ width: 340, height: 700 });
    await c.evaluate((l) => localStorage.setItem('hs.lang', JSON.stringify(l)), l);
    await c.goto(`${CUSTOMER}/order/${done}`);
    await c.locator('hs-after').waitFor();
    await c.waitForTimeout(700);
    await visible('hs-after .btn.light').last().click();
    await c.waitForTimeout(300);
    const wide = await c.evaluate(() => [...document.querySelectorAll('.ion-page:not(.ion-page-hidden) ion-content')].map((e) => e.shadowRoot?.querySelector('[part=scroll]')).filter(Boolean).map((s) => s.scrollWidth - s.clientWidth).reduce((a, b) => Math.max(a, b), 0));
    if (wide > 1) problems.push(`customer ${l}: ${wide}px too wide`);
    await visible('.kinds').scrollIntoViewIfNeeded();
    await shot(`61-wrong-${l}`);
  }
  step('all languages on a small phone');
  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (e) {
  await page?.screenshot({ path: `${SHOTS}/failed.png` });
  console.log('problems', problems, API);
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
