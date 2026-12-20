/* F4-05 guest shell evidence — synthetic stay payloads, no credentials or login. */
import { chromium } from 'playwright';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f4-05-guest-shell/viewports';
const LABELS = ['Home', 'Stay', 'Billing', 'Messages', 'More'];
mkdirSync(OUT, { recursive: true });
const results = [];

function record(name, ok, detail = '') {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
}

function stayPayload(digitalKey) {
  return {
    token: 'synthetic-f4-05-token',
    guestName: 'Doe, Jane',
    roomNumber: '101',
    arrivalDate: '2026-12-20',
    departureDate: '2026-12-24',
    checkedIn: true,
    digitalKeyReady: digitalKey,
    status: 'checked_in',
    confirmationNumber: 'DEMO-F405',
    propertyName: 'Demo Hotel',
    propertyContact: null,
    roomTypeName: 'Deluxe King',
    nights: 4,
    adults: 2,
    children: 0,
    totalAmount: 4000,
    balance: 0,
    currency: 'ZAR',
  };
}

const browser = await chromium.launch({ headless: true });

async function makeContext({
  width,
  height = 844,
  digitalKey = false,
  mode = 'ready',
  withToken = true,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  if (withToken) {
    await context.addInitScript(() => {
      sessionStorage.setItem('gp_token', 'synthetic-f4-05-token');
    });
  }
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const isApi = request.resourceType() === 'fetch' || request.resourceType() === 'xhr';
    if (!isApi) {
      await route.continue();
      return;
    }
    if (url.pathname.endsWith('/refresh')) {
      if (mode === 'expired') {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'PORTAL_TOKEN_INVALID', message: 'Expired' } }),
        });
        return;
      }
    }
    if (url.pathname.includes('/guest-portal/stay/')) {
      if (mode === 'expired') {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'PORTAL_TOKEN_INVALID', message: 'Expired' } }),
        });
        return;
      }
      if (mode === 'wrong') {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'STAY_NOT_FOUND', message: 'Unavailable' } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: stayPayload(digitalKey) }),
      });
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'SHELL_EVIDENCE_STUB', message: 'Shell-only synthetic stub' },
      }),
    });
  });
  return context;
}

async function visitShell(page, path = '/guest-portal') {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await page
    .locator('[data-testid="guest-mobile-nav"]:visible, [data-testid="guest-desktop-nav"]:visible')
    .waitFor({
      state: 'visible',
      timeout: 30_000,
    });
  await page.waitForTimeout(500);
}

for (const viewport of [
  { width: 320, height: 720 },
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1024, height: 800 },
  { width: 1440, height: 900 },
]) {
  const context = await makeContext(viewport);
  const page = await context.newPage();
  const errors = [];
  const errorPath = `${OUT}/${viewport.width}-ERROR.txt`;
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 400)));
  try {
    await visitShell(page);
    const mobile = await page.getByTestId('guest-mobile-nav').isVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    record(`${viewport.width}/no horizontal page overflow`, !overflow);

    if (mobile) {
      const audit = await page.getByTestId('guest-mobile-nav').evaluate((nav) => {
        const spans = [...nav.querySelectorAll('[data-nav-label]')];
        return {
          labels: spans.map((span) => span.textContent?.trim()),
          fits: spans.every(
            (span) =>
              span.scrollWidth <= span.clientWidth + 1 && span.getBoundingClientRect().width > 0
          ),
          fontsOk: spans.every((span) => Number.parseFloat(getComputedStyle(span).fontSize) >= 11),
          targetsOk: [...nav.children].every((child) => {
            const rect = child.getBoundingClientRect();
            return rect.height >= 44 && rect.left >= 0 && rect.right <= window.innerWidth + 1;
          }),
        };
      });
      record(
        `${viewport.width}/five exact labels`,
        JSON.stringify(audit.labels) === JSON.stringify(LABELS),
        JSON.stringify(audit.labels)
      );
      record(`${viewport.width}/labels do not truncate`, audit.fits);
      record(`${viewport.width}/labels at least 11px`, audit.fontsOk);
      record(`${viewport.width}/44px+ targets inside viewport`, audit.targetsOk);

      const moreButton = page.getByRole('button', { name: 'More', exact: true });
      record(`${viewport.width}/single More trigger`, (await moreButton.count()) === 1);
      await moreButton.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible', timeout: 10_000 });
      record(
        `${viewport.width}/More dialog has expected links`,
        (await dialog.getByRole('link', { name: 'My Bookings', exact: true }).count()) === 1 &&
          (await dialog.getByRole('link', { name: 'Settings', exact: true }).count()) === 1
      );
      record(
        `${viewport.width}/Digital Key hidden when server flag false`,
        (await dialog.getByRole('link', { name: 'Digital Key', exact: true }).count()) === 0
      );
      await page.screenshot({ path: `${OUT}/more-${viewport.width}.png`, animations: 'disabled' });

      for (let index = 0; index < 10; index += 1) await page.keyboard.press('Tab');
      const focusInside = await dialog.evaluate((element) =>
        element.contains(document.activeElement)
      );
      record(`${viewport.width}/More dialog traps Tab focus`, focusInside);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden', timeout: 5_000 });
      const focusHandle = await moreButton.elementHandle();
      const focusReturned = await page
        .waitForFunction((button) => document.activeElement === button, focusHandle, {
          timeout: 3_000,
        })
        .then(() => true)
        .catch(() => false);
      const activeDetail = await page.evaluate(() => {
        const active = document.activeElement;
        return active
          ? `${active.tagName.toLowerCase()}:${(active.textContent || '').trim().slice(0, 40)}`
          : 'null';
      });
      record(
        `${viewport.width}/Escape returns focus to More`,
        focusReturned,
        focusReturned ? '' : `active=${activeDetail}`
      );

      await moreButton.click();
      await dialog.waitFor({ state: 'visible' });
      await page.mouse.click(2, 2);
      await dialog.waitFor({ state: 'hidden', timeout: 5_000 });
      record(`${viewport.width}/outside press dismisses More`, true);

      await moreButton.click();
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByRole('link', { name: 'My Bookings', exact: true }).click();
      await page.waitForURL(/\/guest-portal\/my-stays/, { timeout: 10_000 });
      record(
        `${viewport.width}/More uses client-side router links`,
        page.url().endsWith('/guest-portal/my-stays') && (await dialog.isHidden())
      );
    } else {
      const desktopLabels = await page
        .getByTestId('guest-desktop-nav')
        .locator('a')
        .allTextContents();
      record(
        `${viewport.width}/desktop rail exposes primary destinations`,
        LABELS.slice(0, 4).every((label) => desktopLabels.some((text) => text.includes(label))),
        desktopLabels.join('|')
      );
      await page.getByRole('button', { name: 'Collapse navigation' }).click();
      await page.getByRole('button', { name: 'Expand navigation' }).waitFor();
      await page.getByRole('button', { name: 'Expand navigation' }).click();
      record(`${viewport.width}/desktop collapse and expand work`, true);
    }

    await visitShell(page, '/guest-portal/billing');
    const activeBilling = await page
      .getByRole('link', { name: 'Billing', exact: true })
      .evaluateAll(
        (links) => links.filter((link) => link.getAttribute('aria-current') === 'page').length
      );
    record(
      `${viewport.width}/Billing deep link has aria-current`,
      activeBilling >= 1,
      String(activeBilling)
    );
    await page.screenshot({ path: `${OUT}/shell-${viewport.width}.png`, animations: 'disabled' });
    record(
      `${viewport.width}/no uncaught browser errors`,
      errors.length === 0,
      errors.join(' | ').slice(0, 240)
    );
    rmSync(errorPath, { force: true });
  } catch (error) {
    record(`${viewport.width}/evidence aborted`, false, String(error).slice(0, 260));
    writeFileSync(
      errorPath,
      `URL: ${page.url()}\nErrors: ${errors.join(' | ')}\n${String(error)}\n`
    );
  } finally {
    await context.close();
  }
}

try {
  const context = await makeContext({ width: 390, digitalKey: true });
  const page = await context.newPage();
  await visitShell(page);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('link', { name: 'Digital Key', exact: true })
    .waitFor({ state: 'visible' });
  record('390/Digital Key appears when server flag true', true);
  await page.screenshot({ path: `${OUT}/more-digital-key-390.png`, animations: 'disabled' });
  await context.close();
} catch (error) {
  record('390/Digital Key positive case', false, String(error).slice(0, 220));
}

for (const state of [
  {
    name: 'signin',
    mode: 'ready',
    withToken: false,
    path: '/guest/booking',
    stateName: 'signin',
    title: 'Sign in to your stay',
  },
  {
    name: 'expired',
    mode: 'expired',
    withToken: true,
    path: '/guest-portal',
    stateName: 'expired',
    title: 'Your stay session needs re-verification',
  },
  {
    name: 'wrong-stay',
    mode: 'wrong',
    withToken: true,
    path: '/guest-portal',
    stateName: 'wrong-stay',
    title: 'This stay is unavailable',
  },
]) {
  const context = await makeContext({ width: 390, mode: state.mode, withToken: state.withToken });
  const page = await context.newPage();
  try {
    await visitShell(page, state.path);
    await page
      .locator(`[data-session-state="${state.stateName}"]`)
      .waitFor({ state: 'visible', timeout: 15_000 });
    const text = await page.locator(`[data-session-state="${state.stateName}"]`).textContent();
    record(
      `390/${state.name} designed state`,
      Boolean(text && text.includes(state.title)),
      text || ''
    );
    await page.screenshot({ path: `${OUT}/state-${state.name}-390.png`, animations: 'disabled' });
  } catch (error) {
    record(`390/${state.name} designed state`, false, String(error).slice(0, 220));
  } finally {
    await context.close();
  }
}

await browser.close();
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} F4-05 browser checks passed — ${OUT}`);
if (failed) process.exit(1);
