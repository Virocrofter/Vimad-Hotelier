/* F5-01 role dashboard evidence — clean synthetic role sessions, no login. */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.WEB_URL || 'http://localhost:5173';
const OUT = '.vimad-evidence/production-finish/f5-01-role-dashboard/viewports';
const ONLY = process.env.EVIDENCE_ONLY || '';
const results = [];
mkdirSync(OUT, { recursive: true });
const record = (name, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`;
  results.push(line);
  console.log(line);
};

const PERMISSIONS = [
  'folio:read',
  'folio:create',
  'folio:update',
  'reservation:read',
  'reservation:create',
  'housekeeping:read',
  'task:read',
  'report:read',
  'crm:read',
  'ar:read',
  'rate_plan:read',
];

function fixtures() {
  const rooms = [
    {
      id: 'r1',
      number: '101',
      floor: '1',
      status: 'available',
      housekeepingStatus: 'dirty',
      currentGuest: null,
      currentReservation: null,
    },
    {
      id: 'r2',
      number: '102',
      floor: '1',
      status: 'occupied',
      housekeepingStatus: 'cleaning',
      currentGuest: { firstName: 'Ada', lastName: 'Ndlovu' },
      currentReservation: {
        id: 'res-1',
        departureDate: '2026-12-20',
        confirmationNumber: 'DEMO-1',
      },
    },
    {
      id: 'r3',
      number: '103',
      floor: '1',
      status: 'available',
      housekeepingStatus: 'inspected',
      currentGuest: null,
      currentReservation: null,
    },
    {
      id: 'r4',
      number: '104',
      floor: '1',
      status: 'out_of_order',
      housekeepingStatus: 'dirty',
      currentGuest: null,
      currentReservation: null,
    },
  ];
  const arrivals = [
    {
      id: 'arr-1',
      confirmationNumber: 'DEMO-ARR-1',
      guestName: 'Naledi Khumalo',
      arrivalDate: '2026-12-20',
      roomType: 'King',
      roomNumber: null,
      status: 'confirmed',
      balance: 450,
      link: '/app/reservations/detail?id=arr-1',
      flags: ['vip'],
      eta: '14:00',
    },
  ];
  const departures = [
    {
      id: 'dep-1',
      confirmationNumber: 'DEMO-DEP-1',
      guestName: 'Musa Dlamini',
      departureDate: '2026-12-20',
      roomNumber: '102',
      status: 'in_house',
      balance: 120,
      link: '/app/reservations/detail?id=dep-1',
      flags: [],
    },
  ];
  const stats = {
    businessDate: '2026-12-20',
    property: { id: 'prop-1', name: 'Demo Hotel', currency: 'ZAR' },
    occupancyRate: 72.5,
    adr: 950,
    revpar: 689,
    totalRevenue: 12345.67,
    monthToDateRevenue: 250000,
    arrivalsToday: 8,
    departuresToday: 6,
    inHouseGuests: 18,
    availableRooms: 22,
    occupiedRooms: 30,
    outOfOrderRooms: 2,
    dirtyRooms: 5,
    totalRooms: 42,
    pendingTasks: 7,
    newReservationsToday: 3,
    nightAudit: null,
    revenueByDay: [
      { date: '2026-12-19', revenue: 9500 },
      { date: '2026-12-20', revenue: 12345.67 },
    ],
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
    today: { arrivals: 8, dueOut: 6, inHouse: 12 },
    frontDesk: { arrivals, dueOut: departures },
    revenue: { roomRevenueToday: 12345.67, occupancyPct: 72.5, adr: 950, revpar: 689 },
    critical: [],
    activity: [],
  };
  const ops = {
    rooms: { dirty: 2, inspected: 1, turnedToday: 4, turnaroundTarget: 8 },
    tasks: {
      open: 5,
      inProgress: 2,
      slaBreached: 1,
      top: [
        { id: 'task-1', title: 'Clean room 101', department: 'housekeeping', priority: 'high' },
      ],
    },
    exceptions: [
      {
        id: 'ex-1',
        type: 'arrivals_without_room',
        severity: 'warning',
        title: 'Arrivals without room',
        detail: 'Two arrivals need room assignment',
        count: 2,
        entityType: 'front_desk',
        entityId: null,
      },
    ],
    unsettledDepartures: { count: 2, totalBalance: 340, items: [] },
    vipArrivals: [],
  };
  return {
    stats,
    today,
    ops,
    frontDesk: { rooms, arrivals, departures },
    alerts: [
      {
        id: 'al-1',
        severity: 'info',
        title: 'Night audit complete',
        message: 'Last night audit completed on time',
        source: 'night_audit',
        actionUrl: '/app/night-audit',
        timestamp: '2026-12-20T00:05:00Z',
        acknowledged: false,
      },
    ],
    activity: [
      {
        id: 'act-1',
        action: 'reservation.checked_in',
        entity: 'Reservation',
        entityId: 'res-1',
        user: 'Front Desk Agent',
        time: new Date().toISOString(),
        metadata: {},
      },
    ],
    reconciliation: {
      buckets: {
        pendingTooLong: 2,
        localSuccessUnposted: 3,
        verificationMismatches: 1,
        failedAfterPosting: 0,
        stuckInboundEvents: 1,
        orphanEvents: 0,
        overdueRequests: 1,
      },
    },
    ar: { overdue: 4567.89, overdueCount: 6 },
  };
}

const ROLES = [
  {
    key: 'owner',
    composition: 'manager',
    labels: ['Arrivals', 'Departures', 'Occupancy', 'Room revenue'],
  },
  {
    key: 'front_desk',
    composition: 'front-desk',
    labels: ['Arrivals', 'Departures', 'In house', 'Arrival/departure blockers'],
  },
  {
    key: 'housekeeper',
    composition: 'housekeeping',
    labels: ['Dirty', 'In progress', 'Inspected / ready', 'Out of order'],
  },
  {
    key: 'finance',
    composition: 'finance',
    labels: ['Unsettled departures', 'Payments to reconcile', 'AR overdue', 'Posted revenue'],
  },
];

async function runOne(role, viewport, data) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const user = {
    id: `user-${role.key}`,
    email: `${role.key}@demo.test`,
    role: role.key,
    tenantId: 'tenant-demo',
    firstName: 'Role',
    lastName: 'Test',
  };
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.continue();
    const p = url.pathname;
    const send = (body, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p.endsWith('/dashboard/stats')) return send(data.stats);
    if (p.endsWith('/dashboard/front-desk')) return send(data.frontDesk);
    if (p.endsWith('/dashboard/activity')) return send({ data: data.activity });
    if (p.endsWith('/dashboard/alerts')) return send({ data: data.alerts });
    if (p.includes('/dashboard/today')) return send({ data: data.today });
    if (p.includes('ops-today') || (p.includes('ops') && p.includes('today')))
      return send(data.ops);
    if (p.includes('/payments/reconciliation')) return send(data.reconciliation);
    if (p.includes('/ar/summary')) return send(data.ar);
    if (p.includes('/auth/permissions')) return send({ data: PERMISSIONS });
    if (p.includes('/auth/me') || p.includes('/auth/verify')) return send({ data: user });
    if (p.includes('/flags/evaluate')) return send({ values: {}, meta: {} });
    return send({ error: { code: 'STUB', message: 'synthetic default 503' } }, 503);
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 250)));
  const name = `${role.composition}-${viewport.width}`;
  try {
    await page.goto(`${BASE}/auth/login`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(
      async ({ user }) => {
        const mod = await import('/src/stores/authStores.ts');
        const state = {
          token: 'synthetic-staff-token',
          refreshToken: 'synthetic-refresh',
          user,
          permissions: [],
          isAuthenticated: true,
          isLoading: false,
          error: null,
        };
        mod.useAuthStore.setState(state);
        localStorage.setItem('token', state.token);
        sessionStorage.setItem('token', state.token);
      },
      { user }
    );
    await page.goto(`${BASE}/app/dashboard`, { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('heading', { name: 'Today at Demo Hotel', exact: true })
      .waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(2500);

    record(
      `${name}/heading`,
      (await page.getByRole('heading', { name: 'Today at Demo Hotel', exact: true }).count()) === 1
    );
    record(
      `${name}/correct DOM composition`,
      (await page.locator(`[data-composition="${role.composition}"]`).count()) === 1
    );
    const summaryText =
      (await page.locator('section[aria-label="Now summary"]').textContent()) || '';
    record(
      `${name}/four role measures`,
      role.labels.every((label) => summaryText.includes(label)),
      summaryText.slice(0, 160)
    );
    const valuesFit = await page
      .locator('section[aria-label="Now summary"] a > .tnum')
      .evaluateAll((values) =>
        values.every(
          (value) =>
            value.scrollWidth <= value.clientWidth + 1 && value.getBoundingClientRect().height <= 33
        )
      );
    record(`${name}/Now values fit on one line without clipping`, valuesFit);
    record(
      `${name}/one worklist and one Needs Attention`,
      (await page.locator('section[aria-label="Priority Worklist"]').count()) === 1 &&
        (await page.locator('section[aria-label="Needs Attention"]').count()) === 1
    );
    const hasOrderStyle = await page.evaluate(() =>
      [...document.querySelectorAll('[style]')].some((el) => Boolean(el.style.order))
    );
    record(`${name}/no inline order styling`, !hasOrderStyle);
    record(
      `${name}/no horizontal overflow`,
      !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1))
    );

    if (role.composition === 'housekeeping') {
      const hkText = (await page.locator('[data-composition="housekeeping"]').textContent()) || '';
      record(
        `${name}/housekeeping RoomBoard content and no StayTabs or BusinessSnapshot`,
        hkText.includes('101') &&
          hkText.includes('102') &&
          (await page.getByRole('tablist', { name: 'Stay lists' }).count()) === 0 &&
          (await page.getByText('Business snapshot', { exact: true }).count()) === 0
      );
    }
    if (role.composition === 'finance') {
      record(
        `${name}/finance departures only`,
        (await page.getByRole('tab', { name: 'Departures', exact: true }).count()) === 1 &&
          (await page.getByRole('tab', { name: 'In house', exact: true }).count()) === 0
      );
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled' });
    if (role.composition === 'front-desk' && viewport.width === 390) {
      await page.getByRole('tab', { name: 'Departures', exact: true }).click();
      record(
        `${name}/StayTab state persists in URL`,
        page.url().includes('stayTab=departures') &&
          (await page
            .getByRole('tab', { name: 'Departures', exact: true })
            .getAttribute('aria-selected')) === 'true'
      );
    }
    if (
      (role.composition === 'manager' || role.composition === 'front-desk') &&
      viewport.width === 1440
    ) {
      const box = page.locator('details').filter({ hasText: 'Business snapshot' }).first();
      const alreadyOpen = await box.evaluate((element) => element.open);
      if (!alreadyOpen) await box.locator('summary').click();
      await box.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await box.screenshot({
        path: `${OUT}/business-${role.composition}.png`,
        animations: 'disabled',
      });
    }
    record(`${name}/no uncaught page errors`, errors.length === 0, errors.join(' | '));
  } catch (error) {
    record(`${name}/aborted`, false, String(error).slice(0, 220));
    writeFileSync(
      `${OUT}/${name}-ERROR.txt`,
      `${String(error)}\nURL: ${page.url()}\nBODY: ${(
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(0, 1200)}\nPage errors: ${errors.join(' | ')}\n`
    );
  } finally {
    await browser.close();
  }
}

const viewports = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1024, height: 800 },
  { width: 1440, height: 900 },
];
const data = fixtures();
for (const role of ROLES) {
  for (const viewport of viewports) {
    if (ONLY && `${role.composition}-${viewport.width}` !== ONLY) continue;
    await runOne(role, viewport, data);
  }
}
writeFileSync(`${OUT}/RESULTS.txt`, `${results.join('\n')}\n`);
const failed = results.filter((line) => line.startsWith('FAIL')).length;
console.log(`${results.length - failed}/${results.length} F5-01 browser checks passed`);
if (failed) process.exit(1);
