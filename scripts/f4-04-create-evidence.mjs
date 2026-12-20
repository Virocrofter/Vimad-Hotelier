/* F4-04 2c — read-only real-browser evidence. Opens and closes every Create
 * dialog at four widths; no create/send/payment submission is performed. */
import { chromium } from 'playwright';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f4-04-staff-shell/viewports';
const ACTIONS = [
  ['new-reservation', 'New reservation'],
  ['new-guest', 'Add guest'],
  ['new-task', 'Create task'],
  ['take-payment', 'Record payment'],
  ['room-charge', 'Charge to room'],
  ['guest-message', 'Message guest'],
];
const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
};
const browser = await chromium.launch({ headless: true });
let storageState;

for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    ...(storageState ? { storageState } : {}),
  });
  const page = await context.newPage();
  const runtimeErrors = [];
  const errorPath = `${OUT}/${viewport.width}-ERROR.txt`;
  let loginStatus = storageState ? 'reused in-memory session' : 'pending';
  page.on('pageerror', (error) => runtimeErrors.push(String(error).slice(0, 500)));
  try {
    if (storageState) {
      await page.goto(`${BASE}/app/dashboard`, { waitUntil: 'domcontentloaded' });
    } else {
      await page.goto(`${BASE}/auth/login`, { waitUntil: 'domcontentloaded' });
      await page.locator('#tenantSlug').fill('demo-hotel');
      await page.locator('#email').fill('admin@demo.com');
      await page.locator('#password').fill('admin123');
      const loginResponsePromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/auth/login',
        { timeout: 60_000 }
      );
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      const loginResponse = await loginResponsePromise;
      loginStatus = String(loginResponse.status());
      if (!loginResponse.ok()) throw new Error(`Login returned HTTP ${loginStatus}`);
    }
    await page.waitForURL(/\/app\/dashboard/, {
      timeout: 60_000,
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('button', { name: 'Create', exact: true }).waitFor({ timeout: 20_000 });
    if (!storageState) storageState = await context.storageState();

    for (const [id, label] of ACTIONS) {
      const create = page.getByRole('button', { name: 'Create', exact: true });
      await create.click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
      const dialog = page.getByRole('dialog').last();
      await dialog.waitFor({ state: 'visible', timeout: 20_000 });
      await page.waitForTimeout(350);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      check(`${viewport.width}/${id} visible without page overflow`, !overflow);
      await dialog.screenshot({
        path: `${OUT}/${viewport.width}-${id}.png`,
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden', timeout: 5_000 });
      const focus = await create.evaluate((button) => {
        const active = document.activeElement;
        return {
          returned: active === button,
          active:
            active instanceof HTMLElement
              ? {
                  tag: active.tagName.toLowerCase(),
                  id: active.id || null,
                  role: active.getAttribute('role'),
                  label: active.getAttribute('aria-label'),
                  connected: active.isConnected,
                }
              : null,
        };
      });
      check(
        `${viewport.width}/${id} Escape returns focus to Create`,
        focus.returned,
        focus.returned ? '' : `active=${JSON.stringify(focus.active)}`
      );
    }

    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.waitFor({ state: 'visible' });
    await palette.locator('input').fill('Message guest');
    await palette.getByRole('option', { name: /Message guest/ }).waitFor();
    await page.keyboard.press('Enter');
    const messageDialog = page.getByRole('dialog').last();
    await messageDialog.waitFor({ state: 'visible', timeout: 20_000 });
    check(
      `${viewport.width}/palette uses shared Message guest dialog`,
      (await messageDialog.getByText('Message guest', { exact: true }).count()) > 0
    );
    await page.keyboard.press('Escape');
    check(
      `${viewport.width}/no uncaught browser errors`,
      runtimeErrors.length === 0,
      runtimeErrors.join(' | ').slice(0, 240)
    );
    rmSync(errorPath, { force: true });
  } catch (error) {
    check(`${viewport.width}/browser evidence aborted`, false, String(error).slice(0, 240));
    writeFileSync(
      errorPath,
      [
        `URL: ${page.url()}`,
        `Login HTTP: ${loginStatus}`,
        `Runtime errors: ${runtimeErrors.join(' | ') || '(none captured)'}`,
        `Playwright: ${String(error)}`,
        '',
      ].join('\n')
    );
  } finally {
    await context.close();
  }
}

await browser.close();
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} browser checks passed — ${OUT}`);
if (failed) process.exit(1);
