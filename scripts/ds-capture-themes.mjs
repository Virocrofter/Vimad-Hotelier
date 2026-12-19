#!/usr/bin/env node
/* ds-capture-themes.mjs — F4-01/D-A2-01 evidence: login + dashboard, both themes.
 * Headless; authenticates against the seeded dev tenant (dev-only credentials,
 * identical to prisma/seed.ts). Requires web dev server + API running.
 * Env: CAPTURE_BASE (default http://localhost:5173), CAPTURE_OUT,
 *      CAPTURE_TENANT (default demo-hotel), CAPTURE_EMAIL (default owner@demo.com),
 *      CAPTURE_PASSWORD (default owner123), MANUAL=1 for headed fallback. */
import fs from 'node:fs';
let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = await import('@playwright/test')); }

const BASE = (process.env.CAPTURE_BASE || 'http://localhost:5173').replace(/\/$/, '');
const OUT = process.env.CAPTURE_OUT || '.vimad-evidence/production-finish/f4-01-tokens';
const TENANT = process.env.CAPTURE_TENANT || 'demo-hotel';
const EMAIL = process.env.CAPTURE_EMAIL || 'owner@demo.com';
const PASSWORD = process.env.CAPTURE_PASSWORD || 'owner123';
const HEADED = process.env.MANUAL === '1';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: !HEADED });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('captured', name); };
const setTheme = async (theme) => {
  await page.evaluate((t) => document.documentElement.classList.toggle('dark', t === 'dark'), theme);
  await page.waitForTimeout(300);
};

await page.goto(`${BASE}/auth/login`, { waitUntil: 'networkidle' });
for (const theme of ['light', 'dark']) { await setTheme(theme); await shot(`01-login-${theme}`); }

if (HEADED) {
  console.log('MANUAL mode: log in within 120s; do not close the window...');
  await page.waitForFunction(() => !location.pathname.startsWith('/auth'), null, { timeout: 120000 });
} else {
  await page.fill('#tenantSlug', TENANT);
  await page.fill('#email', EMAIL);
  await page.fill('#password', PASSWORD);
  const respP = page.waitForResponse((r) => r.url().includes('/auth/login') && r.request().method() === 'POST', { timeout: 15000 }).catch(() => null);
  await page.click('button[type="submit"]');
  const resp = await respP;
  if (resp && resp.status() !== 200) {
    await page.waitForTimeout(800);
    const banner = await page.locator('.auth-form__error').textContent().catch(() => '(no banner)');
    throw new Error(`login failed: HTTP ${resp.status()} — ${banner.trim()}`);
  }
  await page.waitForFunction(() => location.pathname.startsWith('/app') || location.pathname.startsWith('/admin'), null, { timeout: 30000 });
}
await page.waitForLoadState('networkidle');
for (const theme of ['light', 'dark']) { await setTheme(theme); await shot(`02-dashboard-${theme}`); }

await browser.close();
console.log(`done -> ${OUT}`);
