/* F5-02 shared alert model evidence — synthetic auth, no login. */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f5-02-alert-model/viewports';
mkdirSync(OUT, { recursive: true });
const results = [];
const record = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
};

const PERMISSIONS = [
  'folio:read',
  'reservation:read',
  'housekeeping:read',
  'task:read',
  'report:read',
  'crm:read',
  'ar:read',
  'exception:read',
  'rate_plan:read',
];

const stats = {
  businessDate: '2026-12-20',
  property: { id: 'prop-1', name: 'Demo Hotel', currency: 'ZAR' },
  occupancyRate: 70,
  adr: 900,
  revpar: 630,
  totalRevenue: 10000,
  monthToDateRevenue: 20000,
  arrivalsToday: 5,
  departuresToday: 4,
  inHouseGuests: 12,
  availableRooms: 20,
  occupiedRooms: 25,
  outOfOrderRooms: 1,
  dirtyRooms: 4,
  totalRooms: 40,
  pendingTasks: 3,
  newReservationsToday: 2,
  nightAudit: null,
  revenueByDay: [],
  recentReservations: [],
};
const today = {
  property: {
    id: 'prop-1',
    name: 'Demo Hotel',
    code: 'DEMO',
    timezone: 'Africa/Johannesburg',
    currency: 'ZAR',
  },
  today: { arrivals: 5, dueOut: 4, inHouse: 10 },
  frontDesk: { arrivals: [], dueOut: [] },
  revenue: { roomRevenueToday: 10000, occupancyPct: 70 },
  critical: [],
  activity: [],
};
const frontDesk = { rooms: [], arrivals: [], departures: [] };
const ops = {
  rooms: { dirty: 1, inspected: 0, turnedToday: 0, turnaroundTarget: 5 },
  tasks: { open: 2, inProgress: 1, slaBreached: 0, top: [] },
  exceptions: [],
  unsettledDepartures: { count: 0, items: [] },
  vipArrivals: [],
};
const exceptionsData = {
  items: [
    {
      id: 'e1',
      title: 'High priority exception E1',
      detail: 'Canonical exception row 1',
      severity: 'critical',
      status: 'open',
      actionUrl: '/app/exceptions',
    },
    {
      id: 'e2',
      title: 'Medium exception E2',
      detail: 'Canonical exception row 2',
      severity: 'medium',
      status: 'open',
      actionUrl: '/app/exceptions',
    },
  ],
  counts: { open: 2, acknowledged: 0, resolved: 0, critical: 1 },
};
const alertsData = [
  {
    id: 'a1',
    severity: 'info',
    title: 'Dashboard alert A1',
    message: 'Shared alert stream item',
    source: 'dashboard',
    actionUrl: '/app/reports',
    timestamp: '2026-12-20T08:00:00Z',
    acknowledged: false,
  },
];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
let exceptionRequests = 0;
await context.route('**/*', async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  if (!['fetch', 'xhr'].includes(request.resourceType())) return route.continue();
  const p = url.pathname;
  const send = (body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (p.endsWith('/exceptions')) {
    exceptionRequests += 1;
    return send({ data: { items: exceptionsData.items, counts: exceptionsData.counts } });
  }
  if (p.endsWith('/dashboard/stats')) return send(stats);
  if (p.endsWith('/dashboard/front-desk')) return send(frontDesk);
  if (p.endsWith('/dashboard/activity')) return send({ data: [] });
  if (p.endsWith('/dashboard/alerts')) return send({ data: alertsData });
  if (p.includes('/dashboard/today')) return send({ data: today });
  if (p.includes('ops-today') || (p.includes('ops') && p.includes('today'))) return send(ops);
  if (p.includes('/auth/permissions')) return send({ data: PERMISSIONS });
  if (p.includes('/auth/me') || p.includes('/auth/verify'))
    return send({
      data: { id: 'owner-1', email: 'owner@demo.test', role: 'owner', tenantId: 't1' },
    });
  if (p.includes('/flags/evaluate')) return send({ values: {}, meta: {} });
  return send(
    { error: { code: 'SYNTHETIC_STUB', message: 'Default 503 for non-shell calls' } },
    503
  );
});

async function enterDashboard(page) {
  await page.goto(`${BASE}/auth/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const mod = await import('/src/stores/authStores.ts');
    const user = {
      id: 'owner-1',
      email: 'owner@demo.test',
      role: 'owner',
      tenantId: 't1',
      firstName: 'Owner',
    };
    mod.useAuthStore.setState({
      token: 'synthetic-owner-token',
      refreshToken: 'r',
      user,
      permissions: [],
      isAuthenticated: true,
      isLoading: false,
      error: null,
    });
    localStorage.setItem('token', 'synthetic-owner-token');
  });
  await page.goto(`${BASE}/app/dashboard`, { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('heading', { name: 'Today at Demo Hotel', exact: true })
    .waitFor({ state: 'visible', timeout: 30_000 });
  await page
    .getByTestId('topbar-alert-count')
    .filter({ hasText: /^3$/ })
    .waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(500);
}

try {
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await enterDashboard(page);
  const needs = page.locator('section[aria-label="Needs Attention"]');
  record(
    'initial/shared three items and topbar count 3',
    (await needs.locator('ul li').count()) === 3 &&
      (await page.getByTestId('topbar-alert-count').textContent()) === '3'
  );
  record(
    'shared exception source loaded through shared query',
    exceptionRequests >= 1,
    `requests=${exceptionRequests}`
  );
  await page.screenshot({ path: `${OUT}/before-hide.png`, animations: 'disabled' });

  await needs.getByRole('button', { name: 'Hide on this device' }).first().click();
  await page.getByTestId('topbar-alert-count').filter({ hasText: /^2$/ }).waitFor();
  record(
    'hide/syncs immediately to topbar count and Needs Attention',
    (await needs.locator('ul li').count()) === 2
  );
  await page.screenshot({ path: `${OUT}/after-hide.png`, animations: 'disabled' });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page
    .getByTestId('topbar-alert-count')
    .filter({ hasText: /^2$/ })
    .waitFor({ timeout: 30_000 });
  await page.locator('section[aria-label="Needs Attention"]').waitFor();
  record(
    'reload/device-local hidden state persists and matches topbar',
    (await page.locator('section[aria-label="Needs Attention"]').locator('ul li').count()) === 2
  );
  await page.screenshot({ path: `${OUT}/after-reload.png`, animations: 'disabled' });

  const needsReloaded = page.locator('section[aria-label="Needs Attention"]');
  await needsReloaded.getByRole('button', { name: /Show hidden on this device/ }).click();
  await needsReloaded.getByRole('button', { name: 'Unhide on this device' }).first().click();
  await page.getByTestId('topbar-alert-count').filter({ hasText: /^3$/ }).waitFor();
  record(
    'restore/unhide restores both surfaces to 3',
    (await needsReloaded.locator('ul li').count()) === 3
  );

  const page2 = await context.newPage();
  page2.on('pageerror', (error) => pageErrors.push(String(error)));
  await page2.goto(`${BASE}/app/dashboard`, { waitUntil: 'domcontentloaded' });
  await page2
    .getByTestId('topbar-alert-count')
    .filter({ hasText: /^3$/ })
    .waitFor({ timeout: 30_000 });
  await needs.getByRole('button', { name: 'Hide on this device' }).first().click();
  await page2
    .getByTestId('topbar-alert-count')
    .filter({ hasText: /^2$/ })
    .waitFor({ timeout: 10_000 });
  record(
    'cross-tab/hide in tab 1 updates tab 2 topbar and queue via storage event',
    (await page2.locator('section[aria-label="Needs Attention"]').locator('ul li').count()) === 2
  );
  await page2.screenshot({ path: `${OUT}/cross-tab-second-page.png`, animations: 'disabled' });
  record('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  record('evidence/aborted', false, String(error).slice(0, 260));
}

await browser.close();
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} F5-02 browser checks passed`);
if (failed) process.exit(1);
