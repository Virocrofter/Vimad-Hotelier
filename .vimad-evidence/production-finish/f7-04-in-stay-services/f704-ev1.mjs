/* F7-04 browser evidence — in-stay services on the guest portal.
 * Real Chromium at :5173 (gp_token in sessionStorage, staff token in NODE
 * scope, guest JWT minted in-memory — never printed). Drives the REAL guest
 * home Services section plus the gated API surface; fixtures derive from the
 * property business date; raw-SQL fixture cleanup also deletes stay rows.
 * No tokens or key=<value> strings in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/f7-04-in-stay-services';
const PROPERTY_ID = 'cmwz5702o0006owy8e8c1j00x';
const results = [];
const ok = (id, pass, detail) => { results.push({ id, pass, detail: String(detail).slice(0, 300) }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`); };

const dbQuery = (sql) => {
  const script = "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasources:{db:{url:process.env.DSN}}});p.$queryRawUnsafe(process.env.SQL).then(r=>{console.log(JSON.stringify(r));return p.$disconnect()}).catch(e=>{console.error(String(e));process.exit(1)})";
  const out = execFileSync('node', ['-e', script], { cwd: 'apps/api', env: { ...process.env, DSN: process.env.VIMAD_DSN, SQL: sql }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  return JSON.parse(out.trim().split('\n').pop());
};
const dbExec = (sql) => {
  const script = "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasources:{db:{url:process.env.DSN}}});p.$executeRawUnsafe(process.env.SQL).then(r=>{console.log('rows='+r);return p.$disconnect()}).catch(e=>{console.error(String(e));process.exit(1)})";
  return execFileSync('node', ['-e', script], { cwd: 'apps/api', env: { ...process.env, DSN: process.env.VIMAD_DSN, SQL: sql }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
};

const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00.000Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

let browser, page;
let room = null, origStatus = null, resId = null, preResId = null;

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  const secret = fs.readFileSync('apps/api/.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  if (!secret || !process.env.VIMAD_DSN) throw new Error('JWT_SECRET or VIMAD_DSN missing');

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (e) => console.log('PAGEERR:', String(e).slice(0, 240)));
  page.on('response', async (r) => {
    if (/menu$/.test(r.url())) {
      const j = await r.json().catch(() => null);
      console.log('NET', r.status(), 'menuLen=', (j?.data?.menu ?? []).length);
    }
  });
  await page.goto(WEB + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 60_000 });

  const call = async (method, path, body, token) => page.evaluate(async ({ method, path, body, token }) => {
    const r = await fetch('http://localhost:3001' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { method, path, body: body ?? null, token: token ?? null });

  const login = await page.evaluate(async () => {
    const r = await fetch('http://localhost:3001/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantSlug: 'demo-hotel', email: 'owner@demo.com', password: 'owner123' }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, token: j?.data?.token ?? j?.token ?? '' };
  });
  const staff = login.token;
  ok('E0-staff-login', login.status === 200 && Boolean(staff), `login ${login.status}`);

  const shot = async (name, data) => {
    await page.evaluate((d) => { document.body.innerHTML = ''; const pre = document.createElement('pre'); pre.style.cssText = 'font:12px monospace;padding:16px;white-space:pre-wrap'; pre.textContent = JSON.stringify(d, null, 2); document.body.appendChild(pre); }, data);
    await page.screenshot({ path: `${DIR}/viewports/f704-${name}.png`, fullPage: true });
  };
  const bodyText = () => page.evaluate(() => document.body.innerText).then((t) => t.replace(/\s+/g, ' '));

  // ── Fixtures ──
  const [prop] = await dbQuery(`SELECT "tenantId", "currentBusinessDate"::text AS bd FROM properties WHERE id='${PROPERTY_ID}'`);
  const BD = prop.bd.slice(0, 10);
  const rooms = await dbQuery(`SELECT r.id, r.number, r."roomTypeId", r."housekeepingStatus" FROM rooms r WHERE r."propertyId"='${PROPERTY_ID}' AND NOT EXISTS (SELECT 1 FROM "reservation_stays" s WHERE s."roomId"=r.id AND s.date BETWEEN '${addDays(BD, -2)}' AND '${addDays(BD, 1)}') ORDER BY r.number LIMIT 5`);
  if (rooms.length < 1) throw new Error('no free fixture room');
  room = rooms[0];
  origStatus = room.housekeepingStatus;
  await dbExec(`UPDATE rooms SET "housekeepingStatus"='ready' WHERE id='${room.id}'`);
  const plans = await call('GET', `/v1/rates/plans?propertyId=${PROPERTY_ID}`, null, staff);
  const planList = plans.body?.data ?? plans.body ?? [];
  const plan = (Array.isArray(planList) ? planList : []).find((p) => !p.roomTypeId || p.roomTypeId === room.roomTypeId);
  const guest = await call('POST', '/v1/guests', { firstName: 'F7FOUR', lastName: 'Evidence' }, staff);
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  const mk = async (arrival, departure, nights) => {
    const r = await call('POST', '/v1/reservations', {
      propertyId: PROPERTY_ID, guestId, roomTypeId: room.roomTypeId, ratePlanId: plan.id,
      arrivalDate: arrival, departureDate: departure, nights, adults: 1, roomIds: [room.id],
    }, staff);
    const id = r.body?.data?.id;
    if (!id) throw new Error('fixture reservation failed: ' + JSON.stringify(r.body).slice(0, 200));
    return id;
  };
  resId = await mk(addDays(BD, -2), addDays(BD, 1), 3);
  await call('POST', `/v1/reservations/${resId}/check-in`, { idDocType: 'passport', idDocNumber: 'F704-EV-1' }, staff);
  await dbExec(`INSERT INTO folios (id, "tenantId", "reservationId", status, "totalCharges", "totalPayments", balance, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${resId}', 'open', 0, 0, 0, now(), now()) ON CONFLICT DO NOTHING`);
  preResId = await mk(addDays(BD, 5), addDays(BD, 7), 2);
  // Free the pre-arrival fixture's room nights so the room release holds.
  await dbExec(`DELETE FROM "reservation_stays" WHERE "reservationId"='${preResId}'`);

  const menuRow = await dbQuery(`INSERT INTO "menu_items" (id, "tenantId", "propertyId", name, category, price, "availableFrom", "availableTo", status, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${PROPERTY_ID}', 'F704 evidence sandwich', 'food', 85, '00:00', '23:59', 'active', now(), now()) RETURNING id`);
  const menuItemId = menuRow[0]?.id;
  const gtoken = jwt.sign({ reservationId: resId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);
  const preToken = jwt.sign({ reservationId: preResId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);

  // Seed a trip-enabled concierge item (staff-side) so the projection shows
  // trip/flight metadata.
  await call('POST', '/v1/concierge/', {
    propertyId: PROPERTY_ID, reservationId: resId, guestId, type: 'transfer', title: 'Airport pickup',
    scheduledAt: new Date(BD + 'T14:00:00.000Z').toISOString(), flightNumber: 'FA704', tripStatus: 'confirmed',
  }, staff);

  // ── E1: guest home renders the Services section (in_house) ──
  await page.evaluate((tk) => sessionStorage.setItem('gp_token', tk), gtoken);
  await page.goto(WEB + '/guest-portal', { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForTimeout(1500);
  let txt = (await bodyText()).toLowerCase();
  ok('E1-services-section-renders', /services/.test(txt) && /concierge/.test(txt) && /room service/.test(txt), txt.slice(0, 160));
  await page.screenshot({ path: `${DIR}/viewports/f704-e1-services.png`, fullPage: true });

  // ── E2: place a concierge request through the UI ──
  await page.getByLabel('Title').fill('Evidence dinner booking');
  await page.getByRole('button', { name: 'Send request' }).click();
  let placed = true;
  try {
    await page.getByText(/Request sent/i).waitFor({ timeout: 15_000 });
    await page.getByText(/Evidence dinner booking/i).waitFor({ timeout: 15_000 });
  } catch {
    placed = false;
  }
  ok('E2-concierge-request-placed', placed, placed ? 'request visible in My requests' : 'request did not appear');
  await page.screenshot({ path: `${DIR}/viewports/f704-e2-request-placed.png`, fullPage: true });

  // ── E3: room service order through the UI ──
  if (menuItemId) {
    // The strict commerce limiter is double-mounted (standing debt) and prior
    // evidence runs count against the same window — wait it out, then let the
    // UI itself make the ONLY commerce call of this run (no probe).
    await page.waitForTimeout(90_000);
    await page.getByRole('button', { name: 'Room service', exact: true }).click();
    // Wait for the menu network round-trip itself, not a fixed sleep.
    let menuFired = true;
    try {
      await page.waitForResponse((r) => /\/commerce\/.*\/menu$/.test(r.url()) && r.status() === 200, { timeout: 20_000 });
      await page.waitForTimeout(800);
    } catch {
      menuFired = false;
    }
    console.log('MENU_FIRED:', menuFired, 'URL:', page.url());
    await page.screenshot({ path: DIR + '/viewports/f704-e3-after-click.png', fullPage: true });
    const menuNames = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll('h2')].find((h) => /services/i.test(h.textContent ?? ''));
      return h2 ? h2.parentElement.textContent : 'NO SECTION';
    });
    console.log('MENU_SECTION:', menuNames.replace(/\s+/g, ' ').slice(0, 400));
    const qty = page.getByLabel(/Quantity for/);
    if (await qty.count() > 0) {
      await qty.first().fill('1');
      await page.getByRole('button', { name: 'Place order' }).click();
      await page.getByText(/Order placed/i).waitFor({ timeout: 15_000 }).catch(() => {});
      txt = (await bodyText()).toLowerCase();
      ok('E3-room-service-order-placed', /order placed/.test(txt), txt.slice(100, 300));
    } else {
      await page.screenshot({ path: `${DIR}/viewports/f704-e3-debug.png`, fullPage: true });
      const svcHtml = await page.evaluate(() => {
        const h2 = [...document.querySelectorAll('h2')].find((h) => /services/i.test(h.textContent ?? ''));
        return h2 ? h2.parentElement.innerText.slice(0, 400) : 'NO SERVICES SECTION';
      });
      ok('E3-room-service-order-placed', false, `room-service form never rendered :: ${svcHtml.replace(/\s+/g, ' ').slice(0, 250)}`);
    }
    await page.screenshot({ path: `${DIR}/viewports/f704-e3-order.png`, fullPage: true });
  } else {
    ok('E3-room-service-order-placed', false, 'no menu item available for the fixture');
  }

  // ── E4: live status chips in the unified list ──
  const list = await call('GET', `/v1/guest-portal/stay/${gtoken}/requests`);
  const rows = list.body?.data ?? [];
  const chipStatuses = rows.map((r) => `${r.kind}:${r.status}`);
  const hasTrip = rows.some((r) => r.kind === 'concierge' && r.flightNumber === 'FA704' && r.tripStatus != null);
  ok('E4-status-chips-and-trip-projection', list.status === 200 && rows.length >= 2 && hasTrip, JSON.stringify(chipStatuses));
  await shot('e4-unified-list', rows.map((r) => ({ kind: r.kind, title: r.title, status: r.status, tripStatus: r.tripStatus ?? null })));

  // ── E5: phase gate — pre_arrival blocks non-pickup, allows pickup ──
  const blocked = await call('POST', `/v1/guest-portal/stay/${preToken}/requests`, { kind: 'concierge', type: 'restaurant_booking', title: 'Too early' });
  const pickup = await call('POST', `/v1/guest-portal/stay/${preToken}/requests`, { kind: 'concierge', type: 'airport_pickup', title: 'Arrival pickup' });
  ok('E5-phase-gate-pre-arrival', blocked.status === 409 && blocked.body?.error?.code === 'PHASE_BLOCKED' && blocked.body?.error?.details?.phase === 'pre_arrival' && pickup.status === 201, `blocked=${blocked.status} pickup=${pickup.status}`);
  await shot('e5-phase-blocked', blocked.body);

  // ── E6: flight status read-back (tenant-scoped shape) ──
  const tripRows = await dbQuery(`SELECT id FROM "concierge_items" WHERE "reservationId"='${resId}' AND "flightNumber"='FA704' ORDER BY "createdAt" DESC LIMIT 1`);
  const tripId = tripRows[0]?.id;
  const flight = tripId ? await call('GET', `/v1/concierge/flights/status/${tripId}`, null, staff) : { status: 0, body: null };
  ok('E6-flight-readback', flight.status === 200 && flight.body?.data?.flightNumber === 'FA704', `flight ${flight.status}`);
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  process.exitCode = 1;
}).finally(async () => {
  try {
    if (room) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origStatus ?? 'ready'}' WHERE id='${room.id}'`);
    for (const id of [resId, preResId].filter(Boolean)) {
      await dbExec(`DELETE FROM "reservation_stays" WHERE "reservationId"='${id}'`);
      await dbExec(`UPDATE reservations SET status='cancelled' WHERE id='${id}'`);
    }
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
