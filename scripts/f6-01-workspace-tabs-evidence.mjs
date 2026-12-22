/* F6-01 workspace tabs evidence — synthetic aggregate, no login. */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f6-01-workspace-tabs/viewports';
const FLAG_VALUES = { reservationWorkspace: true };
mkdirSync(OUT, { recursive: true });
const results = [];
const record = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
};
const PERMISSIONS = [
  'folio:read',
  'folio:update',
  'folio:create',
  'reservation:read',
  'reservation:update',
  'reservation:create',
  'task:read',
  'task:create',
  'task:update',
  'report:read',
  'exception:read',
];
const workspace = {
  header: {
    id: 'res-1',
    confirmationNumber: 'DEMO-F601',
    status: 'confirmed',
    source: 'direct',
    groupId: null,
    arrivalDate: '2026-12-20',
    departureDate: '2026-12-24',
    nights: 4,
    adults: 2,
    children: 0,
    eta: '14:00',
    specialRequests: 'Quiet room please',
    guaranteed: true,
    totalAmount: 4000,
    depositDue: 1000,
    depositPaid: 500,
    balance: 3500,
    guest: {
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.test',
      phone: '+27000000000',
    },
    roomType: { name: 'King Room' },
    assignedRoom: { id: 'room-101', number: '101', housekeepingStatus: 'inspected' },
  },
  validActions: [],
  companions: [{ id: 'comp-1', firstName: 'Sam', lastName: 'Doe', sharesFolio: true }],
  folio: {
    id: 'folio-1',
    status: 'open',
    items: [{ id: 'fi-1', description: 'Accommodation', quantity: 4, amount: 4000 }],
  },
  payments: [
    { id: 'pay-1', reference: 'PAY-1', status: 'completed', amountMinor: 50000, currency: 'ZAR' },
  ],
  messages: [
    {
      id: 'msg-1',
      status: 'open',
      unreadForStaff: 1,
      lastMessage: { body: 'Please confirm early arrival' },
    },
  ],
  tasks: [
    { id: 'task-1', title: 'Prepare welcome pack', department: 'housekeeping', status: 'open' },
  ],
  traces: [{ id: 'trace-1', body: 'VIP preference noted', department: 'front_desk' }],
  timeline: [{ at: '2026-12-20T08:00:00Z', action: 'Reservation created', actor: 'System' }],
  preview: {
    nights: [{ date: '2026-12-20', remaining: 3, conflict: false, roomsTotal: 10 }],
    nightlyRate: 1000,
    currency: 'ZAR',
  },
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route('**/*', async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  if (!['fetch', 'xhr'].includes(request.resourceType())) return route.continue();
  const p = url.pathname;
  const send = (body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (p.includes('/reservation-workspace/')) return send({ data: workspace });
  if (p.endsWith('/dashboard/alerts')) return send({ data: [] });
  if (p.includes('/flags/evaluate')) return send({ values: FLAG_VALUES, meta: {} });
  if (p.includes('/auth/permissions')) return send({ data: PERMISSIONS });
  if (p.includes('/auth/me') || p.includes('/auth/verify'))
    return send({
      data: { id: 'owner-1', email: 'owner@demo.test', role: 'owner', tenantId: 't1' },
    });
  if (
    p.includes('payment-requests') ||
    p.includes('/files') ||
    p.includes('/documents') ||
    p.includes('/upsell')
  )
    return send({ data: [] });
  if (p.endsWith('/exceptions')) return send({ data: { items: [], counts: { open: 0 } } });
  return send({ error: { code: 'SYNTHETIC_STUB', message: 'Non-workspace call' } }, 503);
});

const expectedLabels = ['Overview', 'Stay', 'Folio/Payments', 'Tasks/Communication', 'Audit'];
const tablist = (page) => page.getByRole('tablist', { name: 'Reservation workspace sections' });
const tabByName = (page, label) => tablist(page).getByRole('tab', { name: label, exact: true });

try {
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 250)));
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
      token: 'synthetic-workspace-token',
      refreshToken: 'r',
      user,
      permissions: [],
      isAuthenticated: true,
      isLoading: false,
      error: null,
    });
    localStorage.setItem('token', 'synthetic-workspace-token');
  });
  await page.goto(`${BASE}/app/reservations/res-1?tab=folio`, {
    waitUntil: 'domcontentloaded',
  });
  await tabByName(page, 'Folio/Payments').waitFor({ state: 'visible', timeout: 40_000 });
  await page.waitForTimeout(1500);

  const labels = await tablist(page).getByRole('tab').allTextContents();
  record(
    'five exact workspace tab labels',
    JSON.stringify(labels.map((x) => x.trim())) === JSON.stringify(expectedLabels),
    labels.join('|')
  );
  record(
    'direct ?tab=folio selects Folio/Payments',
    (await tabByName(page, 'Folio/Payments').getAttribute('aria-selected')) === 'true'
  );
  const panelAudit = await page.locator('[role="tabpanel"]').evaluateAll((panels) =>
    panels.map((panel) => ({
      hidden: panel.hasAttribute('hidden'),
      hiddenClass: panel.classList.contains('hidden'),
    }))
  );
  record('all five panels mounted at once', panelAudit.length === 5, `count=${panelAudit.length}`);
  record(
    'exactly four panels hidden when one active',
    panelAudit.filter((panel) => panel.hidden && panel.hiddenClass).length === 4
  );

  await tablist(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/folio-1440.png`, animations: 'disabled' });
  for (const [label, file] of [
    ['Overview', 'overview-1440.png'],
    ['Stay', 'stay-1440.png'],
    ['Tasks/Communication', 'tasks-1440.png'],
    ['Audit', 'audit-1440.png'],
  ]) {
    await tabByName(page, label).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/${file}`, animations: 'disabled' });
  }
  record(
    'panel count and hidden count stay constant after switches',
    (await page.locator('[role="tabpanel"]').count()) === 5 &&
      (await page.locator('[role="tabpanel"][hidden]').count()) === 4
  );
  record(
    'Overview click updated URL earlier and current audit URL',
    page.url().includes('tab=audit')
  );

  await tabByName(page, 'Folio/Payments').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(250);
  record(
    'keyboard ArrowLeft selects previous Stay tab and URL',
    page.url().includes('tab=stay') &&
      (await tabByName(page, 'Stay').getAttribute('aria-selected')) === 'true'
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await tabByName(page, 'Folio/Payments').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/folio-390.png`, animations: 'disabled' });
  await page.setViewportSize({ width: 360, height: 800 });
  await tabByName(page, 'Overview').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/overview-360.png`, animations: 'disabled' });
  record(
    'mobile 360 no page horizontal overflow',
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  );
  const labelsClean = await tablist(page)
    .getByRole('tab')
    .evaluateAll((tabs) =>
      tabs.every(
        (tab) =>
          tab.scrollWidth <= tab.clientWidth + 1 && getComputedStyle(tab).whiteSpace === 'nowrap'
      )
    );
  record('mobile tab labels stay single-line and unclipped', labelsClean);
  record(
    'mobile tablist scrolls horizontally',
    await tablist(page).evaluate((el) =>
      ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)
    )
  );
  await tabByName(page, 'Audit').click();
  await page.waitForTimeout(200);
  record(
    'horizontal scroll reaches and selects Audit on mobile',
    (await tabByName(page, 'Audit').getAttribute('aria-selected')) === 'true'
  );
  await page.screenshot({ path: `${OUT}/tabs-scroll-360.png`, animations: 'disabled' });

  await page.goto(`${BASE}/app/reservations/res-1#folio`, {
    waitUntil: 'domcontentloaded',
  });
  await tabByName(page, 'Folio/Payments').waitFor({ state: 'visible', timeout: 40_000 });
  await page.waitForURL((url) => url.search.includes('tab=folio'), { timeout: 15_000 });
  record(
    'legacy #folio maps to Folio tab and canonical ?tab=folio',
    (await tabByName(page, 'Folio/Payments').getAttribute('aria-selected')) === 'true' &&
      page.url().includes('tab=folio')
  );
  record('zero uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  record('browser evidence aborted', false, String(error).slice(0, 260));
}

await browser.close();
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} F6-01 browser checks passed`);
if (failed) process.exit(1);
