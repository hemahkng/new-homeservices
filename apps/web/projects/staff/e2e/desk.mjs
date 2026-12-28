/** Shared by the staff panel's browser tests: a logged-in desktop per person, and small API helpers. */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

export const PANEL = process.env.STAFF_URL ?? 'http://localhost:4400';
export const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
export const SHOTS = process.env.SHOTS ?? 'projects/staff/e2e/shots';
mkdirSync(SHOTS, { recursive: true });
export const E = await (await fetch(`${PANEL}/i18n/en.json`)).json();
export const T = await (await fetch(`${PANEL}/i18n/ta.json`)).json();
export const digits = String(Date.now()).slice(-8);
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path d="M0 0h256v256H0z" fill="#e6e8ef"/><path d="M0 90h256M120 0v256" stroke="#fff" stroke-width="14"/></svg>';
export const step = (s) => console.log('✓', s);
export const problems = [];

export const call = async (method, path, token, body) => {
  const form = body instanceof FormData;
  const r = await fetch(`${API}/${path}`, { method, headers: { ...(!form && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: form ? body : body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
export const token = async (mobile, app) => {
  const { devCode } = await call('POST', 'auth/otp/send', null, { mobile });
  return (await call('POST', 'auth/otp/verify', null, { mobile, code: devCode, app, deviceId: 'e2e' })).accessToken;
};

export const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
export async function desk(name, mobile) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const page = await ctx.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: TILE }));
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${name}: ${m.text()}`));
  const seen = (sel) => page.locator(`.ion-page:not(.ion-page-hidden) ${sel}`).locator('visible=true');
  const d = {
    page, seen,
    tap: async (text, sel = 'button, a') => { await seen(`:is(${sel})`).filter({ hasText: text }).last().click(); },
    menu: async (key, dict = E) => { await page.locator('nav a').filter({ hasText: dict[`menu.${key}`] }).click(); await page.locator('main h1').filter({ hasText: dict[`menu.${key}`] }).waitFor(); },
    sees: (text, timeout = 12000) => page.getByText(text).locator('visible=true').first().waitFor({ timeout }),
    shot: async (n) => {
      await page.waitForTimeout(450);
      const wide = await page.evaluate(() => { const m = document.querySelector('main'); return m ? m.scrollWidth - m.clientWidth : 0; });
      if (wide > 1) problems.push(`${name} ${n}: page is ${wide}px too wide`);
      await page.screenshot({ path: `${SHOTS}/${n}.png` });
    },
  };
  await page.goto(PANEL);
  await d.sees(E['login.ask_mobile']);
  await seen('input[name=mobile]').fill(mobile);
  await d.tap(E['login.send']);
  await d.sees(E['login.ask_code']);
  await seen('button.note').click();
  await page.locator('nav .brand').waitFor();
  return d;
}

