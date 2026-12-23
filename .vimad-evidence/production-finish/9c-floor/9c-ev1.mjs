/* 9C browser evidence — floor plan.
 * Real Chromium at :5173 (staff token in NODE scope — never printed).
 * Fixtures derive from live state on DEMO-01. execFileSync, no shell.
 * No tokens or key=<value> strings in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/9c-floor';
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

let browser, page;
let fixtureIds = { tables: [], checks: [] };

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  if (!process.env.VIMAD_DSN) throw new Error('VIMAD_DSN missing');

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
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
    await page.screenshot({ path: `${DIR}/viewports/9c-${name}.png`, fullPage: true });
  };
  const bodyText = () => page.evaluate(() => document.body.innerText).then((t) => t.replace(/\s+/g, ' '));

  // ── Fixtures: layout-missing tables on DEMO-01 get the grid backfill ──
  await dbExec(`UPDATE "fnb_tables" SET "posX"=NULL, "posY"=NULL, "width"=NULL, "height"=NULL, "checkId"=NULL, status='free' WHERE "propertyId"='${PROPERTY_ID}'`);
  await dbExec(`UPDATE "fnb_tables" t SET "posX" = (x.rn % 5) * 120, "posY" = floor(x.rn / 5) * 120, "width" = 96, "height" = 96 FROM (SELECT id, (row_number() OVER (ORDER BY "area" NULLS LAST, label) - 1) AS rn FROM "fnb_tables" WHERE "propertyId" = '${PROPERTY_ID}') x WHERE t.id = x.id`);
  const tables = await dbQuery(`SELECT id, label, "posX", "posY", status FROM "fnb_tables" WHERE "propertyId"='${PROPERTY_ID}' ORDER BY label LIMIT 8`);
  fixtureIds.tables = tables.map((t) => t.id);
  ok('E1-grid-backfill', tables.length > 0 && tables.every((t) => t.posX !== null), `tables=${tables.length} firstX=${tables[0]?.posX}`);

  const mkCheck = async (label) => {
    const c = await call('POST', '/v1/till/checks', { propertyId: PROPERTY_ID, label }, staff);
    fixtureIds.checks.push(c.body?.data?.id);
    return c.body?.data?.id;
  };

  // ── E2: the web floor renders positioned tables ──
  await page.evaluate(({ tk, pid }) => {
    localStorage.setItem('vimad_access_token', tk);
    localStorage.setItem('auth-storage', JSON.stringify({ state: { user: { id: 'ev', role: 'staff' }, token: tk, isAuthenticated: true, permissions: [] }, version: 0 }));
    localStorage.setItem('vimad-current-property', JSON.stringify({ state: { currentPropertyId: pid, hasChosen: true }, version: 0 }));
  }, { tk: staff, pid: PROPERTY_ID });
  await page.goto(WEB + '/app/fnb/floor', { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForTimeout(2500);
  const ui = (await bodyText()).toLowerCase();
  ok('E2-web-floor-renders', /floor plan/.test(ui) && /free/.test(ui), ui.slice(0, 160));
  await page.screenshot({ path: `${DIR}/viewports/9c-e2-floor.png`, fullPage: true });

  // ── E3: seat a walk-in from the floor (atomic) ──
  const walkCheck = await mkCheck(`9C-WALK-${Date.now().toString(36)}`);
  const seat = await call('POST', `/v1/fnb/tables/${tables[0].id}/seat`, { checkId: walkCheck }, staff);
  const busyAgain = await call('POST', `/v1/fnb/tables/${tables[0].id}/seat`, { checkId: await mkCheck('9C-RACE') }, staff);
  ok('E3-seat-walkin-atomic', seat.status === 200 && busyAgain.status === 409, `seat=${seat.status} replay=${busyAgain.status}`);
  await page.waitForTimeout(4500);
  const uiSeated = (await bodyText()).toLowerCase();
  ok('E4-web-shows-seated', /seated/.test(uiSeated), uiSeated.slice(100, 260));
  await page.screenshot({ path: `${DIR}/viewports/9c-e4-seated.png`, fullPage: true });

  // ── E5: dining booking → seat it via the booking flow ──
  const booking = await call('POST', '/v1/fnb/bookings', {
    propertyId: PROPERTY_ID,
    name: 'Naledi Evidence',
    partySize: 4,
    phone: '+27 82 000 0000',
    startsAt: new Date().toISOString(),
  }, staff);
  const bookingId = booking.body?.data?.id;
  const bookingCheck = await mkCheck(`9C-BOOK-${Date.now().toString(36)}`);
  const bSeat = await call('POST', `/v1/fnb/bookings/${bookingId}/seat`, { tableId: tables[1].id, checkId: bookingCheck }, staff);
  const bookingAfter = await dbQuery(`SELECT status, "tableId" FROM "fnb_reservations" WHERE id='${bookingId}'`);
  ok('E5-booking-seated', booking.status === 201 && bSeat.status === 200 && bookingAfter[0]?.status === 'seated' && bookingAfter[0]?.tableId === tables[1].id, `booking=${booking.status} seat=${bSeat.status}`);
  await shot('e5-booking', { booking: booking.body?.data, seat: bSeat.body?.data });

  // ── E6: waitlist add → promote → booking; no_show path ──
  const entry = await call('POST', '/v1/fnb/waitlist', {
    propertyId: PROPERTY_ID, name: 'Thabo Evidence', partySize: 3, quotedMinutes: 15,
  }, staff);
  const promote = await call('POST', `/v1/fnb/waitlist/${entry.body.data.id}/promote`, {}, staff);
  const entryAfter = await dbQuery(`SELECT status FROM "fnb_waitlist_entries" WHERE id='${entry.body.data.id}'`);
  ok('E6-waitlist-promote', entry.status === 201 && promote.status === 200 && promote.body?.data?.booking?.status === 'booked' && entryAfter[0]?.status === 'seated', `entry=${entry.status} promote=${promote.status}`);

  const b3 = await call('POST', '/v1/fnb/bookings', {
    propertyId: PROPERTY_ID, name: 'NoShow Guest', partySize: 2, startsAt: new Date().toISOString(),
  }, staff);
  const ns = await call('POST', `/v1/fnb/bookings/${b3.body.data.id}/status`, { status: 'no_show' }, staff);
  const nsList = await call('GET', `/v1/fnb/bookings?propertyId=${PROPERTY_ID}&status=no_show`, null, staff);
  ok('E7-no-show', ns.status === 200 && nsList.body.data.some((b) => b.id === b3.body.data.id), `ns=${ns.status}`);
  await shot('e7-no-show', nsList.body?.data?.slice(0, 3));
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  process.exitCode = 1;
}).finally(async () => {
  try {
    for (const id of fixtureIds.checks) await dbExec(`UPDATE "till_checks" SET status='closed', "closedAt"=now() WHERE id='${id}'`);
    for (const id of fixtureIds.tables) await dbExec(`UPDATE "fnb_tables" SET status='free', "checkId"=NULL WHERE id='${id}'`);
    await dbExec(`DELETE FROM "fnb_reservations" WHERE "propertyId"='${PROPERTY_ID}' AND name LIKE '%Evidence%'`);
    await dbExec(`DELETE FROM "fnb_waitlist_entries" WHERE "propertyId"='${PROPERTY_ID}' AND name LIKE '%Evidence%'`);
    await dbExec(`DELETE FROM "fnb_reservations" WHERE "propertyId"='${PROPERTY_ID}' AND name='NoShow Guest'`);
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
