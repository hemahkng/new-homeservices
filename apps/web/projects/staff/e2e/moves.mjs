/**
 * A vendor visits another branch, on screen: asks in Tamil, that branch accepts, a job is done there, money is shown per
 * branch, the vendor goes home early. Then a customer deletes the account.
 * Needs: API on :3000 (freshly seeded), panel, customer and vendor apps. Run: npm run e2e:moves
 */
import assert from 'node:assert/strict';
import { browser, call, desk, E, problems, SHOTS, step, T, token } from './desk.mjs';

const CUSTOMER = process.env.CUSTOMER_URL ?? 'http://localhost:4200';
const VENDOR = process.env.VENDOR_URL ?? 'http://localhost:4300';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = { lat: 13.63, lng: 79.42 };
let page;
const phone = async (name, url, mobile, start) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const p = await ctx.newPage();
  page = p;
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  const D = await (await fetch(`${url}/i18n/ta.json`)).json();
  const visible = (sel) => p.locator(`.ion-page:not(.ion-page-hidden) ${sel}`).locator('visible=true');
  const press = (t) => p.locator('button, a, ion-tab-button').filter({ hasText: t }).locator('visible=true').last().click();
  const sees = (t) => p.getByText(t).locator('visible=true').first().waitFor({ timeout: 12000 });
  await p.goto(url);
  await press('தமிழ்');
  await press(D['common.next']);
  await press(D['welcome.read_yes']);
  if (start) await start({ p, press });
  await visible('input[name=mobile]').fill(mobile);
  await press(D['login.send']);
  await visible('button.note').click();
  return { p, D, visible, press, sees, shot: async (n) => { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}.png` }); } };
};
try {
  const v = await phone('vendor', VENDOR, '9100000001');
  await v.sees(v.D['tab.jobs']);
  await v.p.goto(`${VENDOR}/tabs/me`);
  await v.press(v.D['town.title']);
  await v.visible('.big').filter({ hasText: v.D['town.days'] }).click();
  await v.press('திருப்பதி');
  assert.equal(await v.visible('.chips button').filter({ hasText: 'சென்னை' }).count(), 0); // not the own town
  await v.press(v.D['town.n_days'].replace('{n}', '3'));
  await v.visible('.two').scrollIntoViewIfNeeded();
  await v.shot('70-town-ask');
  await v.press(v.D['town.send']);
  await v.sees(v.D['town.REQUESTED']);
  await v.shot('71-town-waiting');
  step('vendor asks to work in Tirupati for three days');

  const a = await desk('tirupati', '9000000021');
  page = a.page;
  await a.seen('a.need').filter({ hasText: E['today.moves'] }).click();
  await a.sees(E['mv.title']);
  await a.sees('Murugan K');
  await a.shot('72-move-request');
  await a.tap(E['mv.yes'], 'button');
  await a.sees(E['common.saved']);
  await a.page.getByText(E['mv.title']).waitFor({ state: 'detached' });
  await a.seen('.tabs button').filter({ hasText: E['kyc.APPROVED'] }).click();
  await a.seen('tr').filter({ hasText: 'Murugan K' }).getByText(E['mv.guest'].split('{')[0].trim()).waitFor();
  await a.shot('73-guest-list');
  await a.seen('tr a').filter({ hasText: 'Murugan K' }).click();
  await a.sees(E['mv.guest_sub']);
  step('Tirupati accepts; the guest is marked in its list, without papers');

  const admin = await token('9000000021', 'staff');
  const vt = await token('9100000001', 'vendor');
  const ct = await token('9800000001', 'customer');
  const tpt = (await call('GET', 'staff/orgs', admin))[0].id;
  const guest = (await call('GET', 'staff/vendors?kycStatus=APPROVED', admin)).find((x) => x.type === 'GUEST');
  const item = (await call('GET', `catalog/tree?orgId=${tpt}&lang=en`))[0].subcategories[0].services[0].variants[0];
  const lead = await call('POST', 'staff/leads', admin, { orgId: tpt, mobile: '9800000001', source: 'PHONE' });
  const ymd = new Date(Date.now() + 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const o = await call('POST', `staff/leads/${lead.id}/convert`, admin, { address: { line1: '5 Temple Road', area: 'Tirupati centre', city: 'Tirupati', pincode: '517501', ...at }, items: [{ variantId: item.id, qty: 1 }], slotStart: `${ymd}T04:30:00.000Z`, membershipId: guest.membershipId });
  await v.p.goto(`${VENDOR}/tabs/jobs`);
  await v.sees('Tirupati centre');
  const job = (p, body = {}) => call('POST', `vendor/jobs/${o.id}/${p}`, vt, body);
  await job('on-the-way');
  await job('arrived', at);
  await job('start', { otp: (await call('GET', `orders/${o.id}`, ct)).startOtp });
  for (const kind of ['BEFORE', 'AFTER']) {
    const f = new FormData();
    for (const [k, x] of Object.entries({ kind, ...at, takenAt: new Date().toISOString() })) f.append(k, String(x));
    f.append('file', new Blob([PNG], { type: 'image/png' }), 'p.png');
    await job('photos', f);
  }
  // Extra work is offered at Tirupati's prices, where exhaust fans are switched off
  await v.p.goto(`${VENDOR}/job/${o.id}`);
  await v.press(v.D['job.extra']);
  const V = await call('GET', `catalog/tree?orgId=${tpt}&lang=ta`);
  const names = V.filter((c) => c.code !== 'painting').flatMap((c) => c.subcategories.flatMap((s) => s.services.flatMap((x) => x.variants.map((y) => y.name))));
  await v.p.waitForFunction((n) => document.querySelectorAll('ion-modal .list button').length === n, names.length);
  await v.press(v.D['common.close']);
  await job('complete');
  await job('collect', { amountPaise: item.pricePaise, method: 'CASH' });
  await v.p.goto(`${VENDOR}/tabs/money`);
  await v.visible('section h2').filter({ hasText: 'Tirupati' }).waitFor();
  await v.visible('section h2').filter({ hasText: 'Chennai' }).waitFor();
  await v.shot('74-money-two-branches');
  step('a job in Tirupati: its prices, and its money apart from Chennai’s');

  await v.p.goto(`${VENDOR}/town`);
  await v.sees(v.D['town.APPROVED']);
  await v.shot('75-town-running');
  await v.press(v.D['town.end']);
  await v.visible('.big').first().waitFor();
  await v.p.goto(`${VENDOR}/tabs/me`);
  await v.press(v.D['del.button']);
  await v.p.locator('ion-alert button').filter({ hasText: v.D['del.yes'] }).click();
  await v.sees(v.D['errors.money_open']);
  step('back home early; the account cannot be deleted while money is open');

  const c = await phone('customer', CUSTOMER, '9844455566', async ({ p, press }) => {
    await press('சென்னை');
    await p.locator('.cats').waitFor();
    await p.goto(`${CUSTOMER}/login?next=/tabs/account`);
  });
  await c.visible('input[name=name]').fill('Kala');
  await c.press(c.D['common.next']);
  await c.sees('Kala');
  await c.press(c.D['del.button']);
  await c.p.locator('ion-alert').getByText(c.D['del.customer']).waitFor();
  await c.shot('76-delete-ask');
  await c.p.locator('ion-alert button').filter({ hasText: c.D['del.yes'] }).click();
  await c.sees(c.D['del.done']);
  await c.p.getByText('Kala').waitFor({ state: 'detached' });
  assert.equal(await c.p.evaluate(() => localStorage.getItem('hs.mobile')), null);
  step('customer deletes the account; nothing is left on the phone');

  await a.page.goto(new URL('/vendors', a.page.url()).href);
  await a.page.locator('header button[lang=ta]').click();
  await a.sees(T['menu.vendors']);
  if (problems.length) throw new Error(problems.join('\n'));
  console.log('ALL PASSED');
} catch (e) {
  console.error('✗', e.message, problems.join('\n'));
  await page?.screenshot({ path: `${SHOTS}/failure.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
