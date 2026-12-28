/**
 * Money and services on screen. A cash job is done (through the API), then: the vendor hands in the commission, the branch
 * pays head office, head office confirms; a wrong entry is undone; head office adds a trade that the customer app then sells.
 * Needs: API on :3000 (freshly seeded), panel on :4400, vendor app on :4300, customer app on :4200. Run: npm run e2e:money
 */
import assert from 'node:assert/strict';
import { browser, call, desk, E, problems, SHOTS, step, T, token } from './desk.mjs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const VENDOR = process.env.VENDOR_URL ?? 'http://localhost:4300';
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let page;
try {
  /* One cash job from booking to paid */
  const admin = await token('9000000011', 'staff');
  const vt = await token('9100000001', 'vendor');
  const ct = await token('9800000001', 'customer');
  const chn = (await call('GET', 'staff/orgs', admin))[0].id;
  const vendor = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((v) => v.name === 'Murugan K');
  const item = (await call('GET', `catalog/tree?orgId=${chn}&lang=en`))[0].subcategories[0].services[0].variants[0];
  const at = { lat: 13.0418, lng: 80.2341 };
  const lead = await call('POST', 'staff/leads', admin, { orgId: chn, mobile: '9800000001', source: 'PHONE' });
  const tomorrow = new Date(Date.now() + 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const o = await call('POST', `staff/leads/${lead.id}/convert`, admin, { address: { line1: '1 Main Road', area: 'T Nagar', city: 'Chennai', pincode: '600017', ...at }, items: [{ variantId: item.id, qty: 1 }], slotStart: `${tomorrow}T04:30:00.000Z`, membershipId: vendor.membershipId });
  const job = (p, body) => call('POST', `vendor/jobs/${o.id}/${p}`, vt, body);
  await job('on-the-way', {});
  await job('arrived', at);
  await job('start', { otp: (await call('GET', `orders/${o.id}`, ct)).startOtp });
  for (const kind of ['BEFORE', 'AFTER']) {
    const f = new FormData();
    for (const [k, v] of Object.entries({ kind, ...at, takenAt: new Date().toISOString() })) f.append(k, String(v));
    f.append('file', new Blob([photo], { type: 'image/png' }), 'p.png');
    await job('photos', f);
  }
  await job('complete', {});
  await job('collect', { amountPaise: item.pricePaise, method: 'CASH' });
  const commission = item.pricePaise * 0.2;
  const share = commission * 0.3;
  const rs = (p) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

  /* ── Branch ── */
  const a = await desk('admin', '9000000011');
  page = a.page;
  await a.menu('money');
  const row = a.seen('tr').filter({ hasText: 'Murugan K' });
  await row.getByText(E['money.owes'].replace('{p}', rs(commission))).waitFor();
  await a.shot('30-money-before');
  await row.getByText(E['money.we_got']).click();
  const dlg = (sel) => page.locator(`dialog[open] ${sel}`);
  await dlg('input[name=amt]').fill(String(commission / 100 + 1));
  assert.ok(await dlg('form .btn:not(.quiet)').last().isDisabled()); // more than the balance
  await dlg('input[name=amt]').fill(String(commission / 100));
  assert.ok(await dlg('form .btn:not(.quiet)').last().isDisabled()); // no reference yet
  await dlg('input[name=ref]').fill('412345678901');
  await a.shot('31-money-form');
  await dlg('form .btn:not(.quiet)').last().click();
  await a.sees(E['money.none']); // nobody owes anything
  const entry = a.seen('tr').filter({ hasText: '412345678901' });
  await entry.waitFor();
  await entry.getByText(E['money.undo']).click();
  await dlg('input[name=why]').fill('Typed for the wrong day');
  await dlg('.btn.danger').click();
  await row.getByText(E['money.we_got']).click();
  await dlg('select[name=how]').selectOption('CASH');
  await dlg('form .btn:not(.quiet)').last().click();
  await a.sees(E['money.none']);
  step('vendor hands in the commission; a wrong entry is undone and both stay in the list');

  await a.seen('section').filter({ hasText: E['money.hq'] }).last().getByText(E['money.we_paid']).click();
  assert.equal(Number(await dlg('input[name=amt]').inputValue()), share / 100);
  await dlg('select[name=how]').selectOption('BANK');
  await dlg('input[name=ref]').fill('NEFT0001');
  await dlg('form .btn:not(.quiet)').last().click();
  await a.sees(E['money.sent_hq']);
  await a.shot('32-money-after');

  /* ── Head office ── */
  const h = await desk('hq', '9000000002');
  page = h.page;
  await h.seen('a.need').filter({ hasText: E['today.settlements'] }).click();
  await h.sees('NEFT0001');
  await h.shot('33-hq-confirm');
  await h.tap(E['money.got'], 'button');
  await h.page.getByText('NEFT0001').waitFor({ state: 'detached' });
  assert.equal((await call('GET', `staff/finance/settlement?orgId=${chn}`, admin)).duePaise, 0);
  const books = await call('GET', `staff/finance/balances?orgId=${chn}`, admin);
  assert.deepEqual([books.gatewayPaise, books.orgCommissionPaise, books.vendorCashHeldPaise, books.vendorPayablePaise], [commission - share, commission - share, 0, 0]);
  step('branch pays the share, HQ confirms; what is left with the branch is exactly its commission');

  /* ── The vendor sees it ── */
  const phone = async (url, name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: at.lat, longitude: at.lng }, permissions: ['geolocation'] });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    await p.goto(url);
    return p;
  };
  const V = await (await fetch(`${VENDOR}/i18n/ta.json`)).json();
  const vp = await phone(VENDOR, 'vendor');
  page = vp;
  const press = (p, t) => p.locator('button, a, ion-tab-button').filter({ hasText: t }).locator('visible=true').last().click();
  await press(vp, 'தமிழ்');
  await press(vp, V['common.next']);
  await press(vp, V['welcome.read_yes']);
  await vp.locator('input[name=mobile]').fill('9100000001');
  await press(vp, V['login.send']);
  await vp.locator('button.note').click();
  await press(vp, V['tab.money']);
  await vp.getByText(V['money.gave']).waitFor();
  await vp.waitForTimeout(500);
  await vp.screenshot({ path: `${SHOTS}/34-vendor-money.png` });
  step('the vendor sees the same payment in their app');

  /* ── A new trade ── */
  const s = await desk('hq admin', '9000000001');
  page = s.page;
  await s.menu('catalog');
  await s.tap(E['cat.add_category']);
  const name = (l) => dlg(`input[lang=${l}]`);
  const save = () => dlg('form .btn:not(.quiet)').last().click();
  await name('en').fill('Gardening');
  await name('ta').fill('பெயிண்டிங்');
  await s.shot('35-new-trade');
  await save();
  await dlg('h2').filter({ hasText: E['cat.add_subcategory'] }).waitFor();
  await name('en').fill('Walls');
  await name('ta').fill('சுவர்');
  await save();
  await dlg('h2').filter({ hasText: E['cat.add_service'] }).waitFor();
  await name('en').fill('Lawn care');
  await name('ta').fill('அறை பெயிண்ட்');
  await dlg('textarea').fill('suvaru paint adikkanum');
  await save();
  await dlg('h2').filter({ hasText: E['cat.add_variant'] }).waitFor();
  await name('en').fill('One wall');
  await name('ta').fill('ஒரு சுவர்');
  await dlg('input[name=p]').fill('3000');
  assert.equal(await dlg('input[name=mi]').inputValue(), '2400');
  await dlg('input[name=mi]').fill('3500');
  assert.ok(await dlg('form .btn:not(.quiet)').last().isDisabled());
  await dlg('input[name=mi]').fill('2500');
  await s.shot('36-new-price');
  await save();
  await s.sees('One wall');
  await s.sees(E['cat.no_vendors']);
  await s.tap(E['com.add']);
  await dlg('select[name=place]').selectOption({ label: 'Gardening' });
  await dlg('input[name=va]').fill('3');
  await save();
  await s.sees(E['errors.below_hq_share']);
  await dlg('input[name=va]').fill('12');
  await save();
  await s.seen('.rule').filter({ hasText: 'Gardening' }).getByText('12%').waitFor();
  await s.shot('37-catalog');
  const cp = await phone(CUSTOMER, 'customer');
  page = cp;
  const C = await (await fetch(`${CUSTOMER}/i18n/ta.json`)).json();
  await press(cp, 'தமிழ்');
  await press(cp, C['common.next']);
  await press(cp, C['welcome.read_yes']);
  await cp.waitForTimeout(1500);
  if (await cp.getByText('சென்னை').locator('visible=true').count() && !(await cp.locator('.cats').count())) await press(cp, 'சென்னை');
  await cp.getByText('பெயிண்டிங்').locator('visible=true').first().waitFor();
  await cp.waitForTimeout(500);
  await cp.screenshot({ path: `${SHOTS}/38-customer-home.png` });
  step('HQ adds a trade with a price and commission; the customer app shows it at once');

  /* ── Share, Tamil, small window ── */
  page = s.page;
  await s.menu('branches');
  await s.seen('section').filter({ hasText: 'Chennai' }).getByText(E['br.share_change']).click();
  await dlg('input[name=sp]').fill('25');
  await s.shot('39-share');
  await save();
  await s.sees('pays 25% of commission');
  page = a.page;
  await a.page.locator('header button[lang=ta]').click();
  await a.menu('money', T);
  await a.shot('40-ta-money');
  await a.page.setViewportSize({ width: 390, height: 844 });
  await a.shot('41-phone-money');
  await s.page.locator('header button[lang=ta]').click();
  await s.page.setViewportSize({ width: 390, height: 844 });
  await s.menu('catalog', T);
  await s.shot('42-phone-catalog');
  step('share changed; Tamil; phone size');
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
