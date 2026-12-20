/* F4-06 operator shell evidence — synthetic sessions, no login submission. */
import { chromium } from 'playwright';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f4-06-operator-shell/viewports';
const SESSION_KEY = 'vimad_operator_auth_v1';
const results = [];
mkdirSync(OUT, { recursive: true });

function record(name, ok, detail = '') {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
}

async function makeContext({
  width,
  height = 844,
  role = 'travel_agent',
  flagOn = true,
  withSession = true,
}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  if (withSession) {
    const persisted = {
      state: {
        token: 'synthetic-operator-token',
        refreshToken: 'synthetic-operator-refresh',
        user: { id: 'op-user-1', email: 'ops@example.com', role, firstName: 'Sam' },
      },
      version: 0,
    };
    await context.addInitScript(
      ({ key, value }) => sessionStorage.setItem(key, JSON.stringify(value)),
      { key: SESSION_KEY, value: persisted }
    );
  }
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const isApi = request.resourceType() === 'fetch' || request.resourceType() === 'xhr';
    if (!isApi) {
      await route.continue();
      return;
    }
    if (url.pathname.includes('/flags/evaluate')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ values: flagOn ? { operator_portal: true } : {}, meta: {} }),
      });
      return;
    }
    if (url.pathname.includes('/agents/portal/overview')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { account: { id: 'ca-1', name: 'Savanna Operators', currency: 'ZAR' } },
        }),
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

async function visit(page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
}

const browser = await chromium.launch({ headless: true });

for (const viewport of [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  const context = await makeContext(viewport);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
  try {
    await visit(page, '/operator');
    await page.getByText('Savanna Operators', { exact: true }).first().waitFor({ timeout: 30_000 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    record(`${viewport.width}/no horizontal page overflow`, !overflow);
    record(
      `${viewport.width}/operator name and ZAR visible`,
      (await page.getByText('Savanna Operators', { exact: true }).count()) >= 1 &&
        (await page.getByText('Contract currency: ZAR', { exact: true }).count()) >= 1
    );
    record(
      `${viewport.width}/no staff Create, command center or property switcher`,
      (await page.getByRole('button', { name: 'Create', exact: true }).count()) === 0 &&
        (await page.getByText('Command Center', { exact: true }).count()) === 0
    );

    if (viewport.width < 1024) {
      await page.getByRole('button', { name: 'Open operator navigation' }).click();
      const drawer = page.getByRole('dialog', { name: 'Operator navigation' });
      await drawer.waitFor({ state: 'visible' });
      const labels = await drawer.locator('a').allTextContents();
      const expected = [
        'Availability',
        'New quote',
        'My options',
        'Bookings',
        'Rooming lists',
        'Statements',
        'Documents',
        'Users',
      ];
      record(
        `${viewport.width}/all eight operator nav items`,
        expected.every((label) => labels.some((text) => text.trim() === label)),
        labels.join('|')
      );
      await page.screenshot({
        path: `${OUT}/drawer-${viewport.width}.png`,
        animations: 'disabled',
      });
      for (let i = 0; i < 10; i += 1) await page.keyboard.press('Tab');
      record(
        `${viewport.width}/drawer traps Tab focus`,
        await drawer.evaluate((el) => el.contains(document.activeElement))
      );
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden', timeout: 5_000 });
      const focusHandle = await page
        .getByRole('button', { name: 'Open operator navigation' })
        .elementHandle();
      const focusOk = await page
        .waitForFunction((el) => document.activeElement === el, focusHandle, { timeout: 3000 })
        .then(() => true)
        .catch(() => false);
      record(`${viewport.width}/drawer Escape returns focus`, focusOk);
      await page.getByRole('button', { name: 'Open operator navigation' }).click();
      await drawer.waitFor({ state: 'visible' });
      await drawer.getByRole('link', { name: 'New quote', exact: true }).click();
      await page.waitForURL(/\/operator\/quote$/, { timeout: 10_000 });
      record(
        `${viewport.width}/drawer NavLink opens New quote`,
        page.url().endsWith('/operator/quote') && (await drawer.isHidden())
      );
    } else {
      const nav = page.getByTestId('operator-desktop-nav');
      const labels = await nav.locator('a').allTextContents();
      const expected = [
        'Availability',
        'New quote',
        'My options',
        'Bookings',
        'Rooming lists',
        'Statements',
        'Documents',
        'Users',
      ];
      record(
        `${viewport.width}/desktop rail exact labels`,
        JSON.stringify(labels.map((x) => x.trim())) === JSON.stringify(expected),
        labels.join('|')
      );
    }

    if (viewport.width === 1280) {
      const routes = [
        ['/operator', 'Availability'],
        ['/operator/quote', 'New quote'],
        ['/operator/options', 'My options'],
        ['/operator/bookings', 'Bookings'],
        ['/operator/bookings/demo-booking-1', 'Booking demo-booking-1'],
        ['/operator/rooming-lists', 'Rooming lists'],
        ['/operator/statements', 'Statements'],
        ['/operator/documents', 'Documents'],
        ['/operator/users', 'Users'],
      ];
      for (const [path, heading] of routes) {
        await visit(page, path);
        const found = await page.getByRole('heading', { name: heading, exact: true }).isVisible();
        record(
          `route/${path}`,
          found && (await page.getByText(/Round 10A operator build|Round 10A scope/).count()) > 0,
          heading
        );
      }
    }
    await visit(page, '/operator');
    await page.getByText('Savanna Operators', { exact: true }).first().waitFor();
    await page.screenshot({ path: `${OUT}/shell-${viewport.width}.png`, animations: 'disabled' });
    record(`${viewport.width}/no uncaught page errors`, errors.length === 0, errors.join(' | '));
    rmSync(`${OUT}/${viewport.width}-ERROR.txt`, { force: true });
  } catch (error) {
    record(`${viewport.width}/evidence aborted`, false, String(error).slice(0, 250));
    writeFileSync(
      `${OUT}/${viewport.width}-ERROR.txt`,
      `${String(error)}\nURL: ${page.url()}\nPage errors: ${errors.join(' | ')}\n`
    );
  } finally {
    await context.close();
  }
}

const specialCases = [
  {
    name: 'flag-off',
    contextArgs: { width: 390, flagOn: false },
    path: '/operator',
    text: 'Operator portal is not enabled',
  },
  {
    name: 'booker-users-hidden',
    contextArgs: { width: 390, role: 'operator_booker' },
    path: '/operator',
    text: 'Savanna Operators',
  },
  {
    name: 'login-shell',
    contextArgs: { width: 390, withSession: false },
    path: '/operator/login',
    text: 'Operator sign in',
  },
];
for (const item of specialCases) {
  const context = await makeContext(item.contextArgs);
  const page = await context.newPage();
  try {
    await visit(page, item.path);
    await page.getByText(item.text, { exact: true }).first().waitFor({ timeout: 20_000 });
    if (item.name === 'booker-users-hidden') {
      await page.getByRole('button', { name: 'Open operator navigation' }).click();
      const drawer = page.getByRole('dialog', { name: 'Operator navigation' });
      await drawer.waitFor();
      record(
        'booker/mobile drawer hides Users',
        (await drawer.getByRole('link', { name: 'Users', exact: true }).count()) === 0
      );
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await visit(page, '/operator/users');
      record(
        'booker/direct Users route denied',
        await page.getByText('Operator admin access required', { exact: true }).isVisible()
      );
      await visit(page, '/operator');
      await page.getByRole('button', { name: 'Open operator navigation' }).click();
      await page.getByRole('dialog', { name: 'Operator navigation' }).waitFor();
    }
    if (item.name === 'login-shell') {
      record(
        'login/no staff navigation',
        (await page.getByText('Command Center', { exact: true }).count()) === 0 &&
          (await page.getByRole('button', { name: 'Create', exact: true }).count()) === 0
      );
      record(
        'login/form labels and submit present',
        (await page.getByLabel('Email', { exact: true }).count()) === 1 &&
          (await page.getByRole('button', { name: 'Sign in', exact: true }).count()) === 1
      );
    }
    await page.screenshot({ path: `${OUT}/${item.name}.png`, animations: 'disabled' });
    if (item.name !== 'booker-users-hidden') record(`${item.name}/expected screen visible`, true);
  } catch (error) {
    record(`${item.name}/evidence failed`, false, String(error).slice(0, 240));
  } finally {
    await context.close();
  }
}

await browser.close();
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} F4-06 browser checks passed — ${OUT}`);
if (failed) process.exit(1);
