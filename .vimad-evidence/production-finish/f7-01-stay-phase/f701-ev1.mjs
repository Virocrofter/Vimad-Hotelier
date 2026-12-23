/* F7-01 browser evidence — stay phase API. Real browser (Chromium) against
 * :5173 origin fetching :3001 directly. The stuck business date is the
 * fixture: server clock 2026-12-23 vs businessDate 2026-11-27 proves the
 * property date is authoritative. No tokens or key material in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const results = [];
const ok = (id, pass, detail) => { results.push({ id, pass, detail: String(detail).slice(0, 300) }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`); };
const pageErrors = [];
let browser, page;
const DIR = '.vimad-evidence/production-finish/f7-01-stay-phase';

// execFileSync with an argv array — no shell, no $-escaping pitfalls.
const dbQuery = (sql) => {
  const script = "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasources:{db:{url:process.env.DSN}}});p.$queryRawUnsafe(process.env.SQL).then(r=>{console.log(JSON.stringify(r));return p.$disconnect()}).catch(e=>{console.error(String(e));process.exit(1)})";
  const out = execFileSync('node', ['-e', script], { cwd: 'apps/api', env: { ...process.env, DSN: process.env.VIMAD_DSN, SQL: sql }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  return JSON.parse(out.trim().split('\n').pop());
};
const dbExec = (sql) => {
  const script = "const{PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasources:{db:{url:process.env.DSN}}});p.$executeRawUnsafe(process.env.SQL).then(r=>{console.log('rows='+r);return p.$disconnect()}).catch(e=>{console.error(String(e));process.exit(1)})";
  return execFileSync('node', ['-e', script], { cwd: 'apps/api', env: { ...process.env, DSN: process.env.VIMAD_DSN, SQL: sql }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
};

const VIMAD_DSN = process.env.VIMAD_DSN;
const PROPERTY_ID = 'cmwz5702o0006owy8e8c1j00x';

async function apiFetch(path, token) {
  return page.evaluate(async ({ path, token }) => {
    try {
      const r = await fetch('http://localhost:3001' + path, { headers: { Authorization: 'Bearer ' + token } });
      return { status: r.status, body: await r.json().catch(() => null) };
    } catch (e) {
      return { status: 0, body: null, error: String(e).slice(0, 200) };
    }
  }, { path, token });
}

async function shot(name, data) {
  await page.evaluate((d) => { document.body.innerHTML = ''; const pre = document.createElement('pre'); pre.style.cssText = 'font:12px monospace;padding:16px;white-space:pre-wrap'; pre.textContent = JSON.stringify(d, null, 2); document.body.appendChild(pre); }, data);
  await page.screenshot({ path: `${DIR}/viewports/f701-${name}.png`, fullPage: true });
}

const dOnly = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00.000Z'); d.setUTCDate(d.getUTCDate() + n); return dOnly(d); };

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 1600 } });
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
  await page.goto(WEB + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const secret = fs.readFileSync('apps/api/.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  if (!secret || !VIMAD_DSN) throw new Error('JWT_SECRET or VIMAD_DSN missing');

  // ── Fixture: property business date + rooms (read-only) ──
  const [prop] = await dbQuery(`SELECT "tenantId", "currentBusinessDate"::text AS bd, "timezone" FROM properties WHERE id='${PROPERTY_ID}'`);
  if (!prop) throw new Error('DEMO-01 property not found');
  const BD = prop.bd.slice(0, 10);
  // Rooms FREE across the whole fixture window (BD-2 .. BD+1) — the demo DB
  // has live reservations around the stuck business date, so the first rooms
  // by number may be occupied.
  const rooms = await dbQuery(`SELECT r.id, r.number, r."roomTypeId", r."housekeepingStatus" FROM rooms r WHERE r."propertyId"='${PROPERTY_ID}' AND NOT EXISTS (SELECT 1 FROM "reservation_stays" s WHERE s."roomId"=r.id AND s.date BETWEEN '${addDays(BD, -2)}' AND '${addDays(BD, 1)}') ORDER BY r.number LIMIT 25`);
  if (rooms.length < 1) throw new Error('no free rooms on DEMO-01 for the fixture window');
  const roomA = rooms[0];
  // B must share A's room type so one rate plan binds both.
  const roomsSameType = rooms.filter((r) => r.roomTypeId === roomA.roomTypeId);
  const roomB = roomsSameType[1] ?? null;
  if (!roomB) throw new Error('only one free room of the fixture room type');
  const origA = roomA.housekeepingStatus;
  const origB = roomB ? roomB.housekeepingStatus : null;
  await dbExec(`UPDATE rooms SET "housekeepingStatus"='ready' WHERE id IN ('${[roomA.id, roomB?.id].filter(Boolean).join("','")}')`);

  // ── Staff session ──
  const login = await page.evaluate(async () => {
    const r = await fetch('http://localhost:3001/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantSlug: 'demo-hotel', email: 'owner@demo.com', password: 'owner123' }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  });
  const staffToken = login.body?.data?.token ?? login.body?.token;
  if (login.status !== 200 || !staffToken) throw new Error('staff login failed: ' + login.status);
  ok('E0-staff-login', true, `login ${login.status}`);

  const staff = async (method, path, body) => page.evaluate(async ({ method, path, body, staffToken }) => {
    const r = await fetch('http://localhost:3001' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + staffToken }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { method, path, body: body ?? null, staffToken });

  // ── Fixtures: guest, rate plan, reservations A (in_house) / B (departure) / C (cancel) ──
  const guest = await staff('POST', '/v1/guests', { firstName: 'F7', lastName: 'Evidence' });
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  if (!guestId) throw new Error('guest create failed: ' + JSON.stringify(guest.body).slice(0, 200));
  const plans = await staff('GET', `/v1/rates/plans?propertyId=${PROPERTY_ID}`);
  const planList = plans.body?.data ?? plans.body ?? [];
  const plan = (Array.isArray(planList) ? planList : []).find(
    (p) => !p.roomTypeId || p.roomTypeId === roomA.roomTypeId
  );
  if (!plan) throw new Error('no active rate plan for room type ' + roomA.roomTypeId);

  const mkRes = async (label, arrival, departure, nights) => {
    const body = { propertyId: PROPERTY_ID, guestId, roomTypeId: roomA.roomTypeId ?? undefined, ratePlanId: plan.id, arrivalDate: arrival, departureDate: departure, nights, adults: 1 };
    if (label === 'A') body.roomIds = [roomA.id];
    if (label === 'B' && roomB) body.roomIds = [roomB.id];
    const r = await staff('POST', '/v1/reservations', body);
    const id = r.body?.data?.id ?? r.body?.id;
    if (r.status !== 201 && r.status !== 200) throw new Error(`reservation ${label} create ${r.status}: ` + JSON.stringify(r.body).slice(0, 300));
    return id;
  };
  const resA = await mkRes('A', addDays(BD, -2), addDays(BD, 1), 3);
  const resB = await mkRes('B', addDays(BD, -2), BD, 2);
  const resC = await mkRes('C', addDays(BD, 10), addDays(BD, 12), 2);
  const mintGuest = (reservationId) => jwt.sign({ reservationId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);

  // ── E1: pre_arrival, full phase block ──
  let r = await apiFetch(`/v1/guest-portal/stay/${mintGuest(resA)}`, '');
  const d1 = r.body?.data ?? {};
  const baseMinor = Math.round(Number(d1.totalAmount ?? 0) * 100); // folio opens at the quote total
  ok('E1-phase-block', r.status === 200 && d1.phase === 'pre_arrival' && d1.businessDate === BD && d1.propertyTimeZone === prop.timezone && d1.primaryAction?.action === 'start_checkin' && d1.guest?.name === 'F7 Evidence' && d1.property?.timezone === prop.timezone && d1.balanceMinor === baseMinor && d1.digitalKey?.ready === false && d1.guestName === 'Evidence, F7' && d1.roomNumber === roomA.number, `phase=${d1.phase} bd=${d1.businessDate} tz=${d1.propertyTimeZone} balanceMinor=${d1.balanceMinor} (base ${baseMinor}) room=${d1.roomNumber} legacy-ok=${d1.guestName === 'Evidence, F7'}`);
  await shot('e1-pre-arrival', d1);

  // ── check-in A (ID capture), then E2: in_house = business-date authority ──
  const ci = await staff('POST', `/v1/reservations/${resA}/check-in`, { idDocType: 'passport', idDocNumber: 'F7-EV-001' });
  ok('E2-checkin-id-capture', ci.status === 200, `check-in ${ci.status}`);
  r = await apiFetch(`/v1/guest-portal/stay/${mintGuest(resA)}`, '');
  const d2 = r.body?.data ?? {};
  const serverToday = dOnly(new Date());
  ok('E3-business-date-authority', d2.phase === 'in_house' && d2.primaryAction?.action === 'digital_key' && d2.digitalKey?.ready === true && d2.digitalKey?.roomNumber === roomA.number && d2.digitalKey?.activeFrom === d2.arrivalDate && d2.digitalKey?.activeUntil === d2.departureDate, `phase=${d2.phase} on bd=${d2.businessDate} while server date=${serverToday} (departure ${d2.departureDate})`);
  await shot('e3-in-house-authority', d2);

  // ── charge, then balance/label + banner agreement ──
  const chg = await staff('POST', '/v1/folios/charge-to-room', { reservationId: resA, description: 'F7-01 evidence charge', amountMinor: 15000, currency: 'ZAR' });
  ok('E4-charge-to-room', chg.status === 200 || chg.status === 201, `charge ${chg.status}`);
  r = await apiFetch(`/v1/guest-portal/stay/${mintGuest(resA)}`, '');
  const d3 = r.body?.data ?? {};
  const banner = await apiFetch(`/v1/guest-portal/banner/${mintGuest(resA)}`, '');
  const b3 = banner.body?.data ?? {};
  ok('E5-balance-and-banner-agreement', d3.phase === 'in_house' && d3.balanceMinor === baseMinor + 15000 && d3.primaryAction?.action === 'digital_key' && b3.state === d3.phase && b3.cta?.action === d3.primaryAction?.action && b3.businessDate === BD, `balanceMinor=${d3.balanceMinor} (base ${baseMinor} + 15000) banner.state=${b3.state} agree=${b3.state === d3.phase}`);
  await shot('e5-balance-banner', { stay: d3, banner: b3 });

  // ── E6: departure on business date (zero balance) ──
  const ciB = await staff('POST', `/v1/reservations/${resB}/check-in`, { idDocType: 'passport', idDocNumber: 'F7-EV-002' });
  ok('E6-checkin-b', ciB.status === 200, `check-in B ${ciB.status}`);
  // Settle B's folio first — the zero-balance 'Check out' CTA is what's asserted.
  const foliosB = await staff('GET', `/v1/folios?reservationId=${resB}`);
  const folioB = (foliosB.body?.data ?? [])[0];
  if (folioB && Number(folioB.balance) > 0) {
    await staff('POST', `/v1/folios/${folioB.id}/payments`, { type: 'cash', amount: Math.round(Number(folioB.balance)) });
  }
  r = await apiFetch(`/v1/guest-portal/stay/${mintGuest(resB)}`, '');
  const d4 = r.body?.data ?? {};
  ok('E7-departure-zero-balance', d4.phase === 'departure' && d4.balanceMinor === 0 && d4.primaryAction?.label === 'Check out' && d4.primaryAction?.action === 'express_checkout', `phase=${d4.phase} balanceMinor=${d4.balanceMinor} label="${d4.primaryAction?.label}"`);
  await shot('e7-departure', d4);

  // ── E8: cancelled stay stays out of the phase enum (D2) ──
  await dbExec(`UPDATE reservations SET status='cancelled' WHERE id='${resC}'`);
  r = await apiFetch(`/v1/guest-portal/stay/${mintGuest(resC)}`, '');
  const d5 = r.body?.data ?? {};
  ok('E8-cancelled-d2', r.status === 200 && d5.status === 'cancelled' && d5.phase === 'pre_arrival', `status=${d5.status} phase=${d5.phase}`);

  // ── cleanup: restore rooms, cancel fixtures ──
  try { await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origA}' WHERE id='${roomA.id}'`); if (roomB) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origB}' WHERE id='${roomB.id}'`); await dbExec(`UPDATE reservations SET status='cancelled' WHERE id IN ('${resA}','${resB}')`); } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
})().catch((e) => { console.error('RUNNER_FAIL', String(e).slice(0, 300)); console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800)); process.exitCode = 1; }).finally(async () => {
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), businessDate: process.env.__BD ?? null, results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
