/* F7-02 browser evidence — guest portal hero on the stay-phase API.
 * Real Chromium at :5173 (sessionStorage gp_token injected, never printed);
 * staff fixture calls go through the page-origin fetch bridge. The stuck
 * business date (DEMO-01) is the fixture: dates derive from the property row.
 * Asserts rendered hero text per phase, case-insensitively (en-ZA formats +
 * CSS text-transform bite). No tokens or key=<value> strings in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/f7-02-hero';
const results = [];
const ok = (id, pass, detail) => { results.push({ id, pass, detail: String(detail).slice(0, 300) }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`); };
const PROPERTY_ID = 'cmwz5702o0006owy8e8c1j00x';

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
let roomA = null, roomB = null, origA = null, origB = null, resA = null, resB = null;
const bodyText = () => page.evaluate(() => document.body.innerText).then((t) => t.replace(/\s+/g, ' '));

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  const secret = fs.readFileSync('apps/api/.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  if (!secret || !process.env.VIMAD_DSN) throw new Error('JWT_SECRET or VIMAD_DSN missing');

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  // Establish a :5173 origin BEFORE any fetch (CORS).
  await page.goto(WEB + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 60_000 });

  // Staff login via the page bridge; the token stays in NODE scope and is
  // passed into each evaluate (page globals die on every navigation).
  const login = await page.evaluate(async () => {
    const r = await fetch('http://localhost:3001/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantSlug: 'demo-hotel', email: 'owner@demo.com', password: 'owner123' }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, token: j?.data?.token ?? j?.token ?? '' };
  });
  const staffToken = login.token;
  ok('E0-staff-login', login.status === 200 && Boolean(staffToken), `login ${login.status}`);
  const staffCall = async (method, path, body) => page.evaluate(async ({ method, path, body, token }) => {
    const r = await fetch('http://localhost:3001' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { method, path, body: body ?? null, token: staffToken });

  // ── Fixtures from the property business date (stuck BD is the fixture) ──
  const [prop] = await dbQuery(`SELECT "tenantId", "currentBusinessDate"::text AS bd, "timezone" FROM properties WHERE id='${PROPERTY_ID}'`);
  if (!prop) throw new Error('DEMO-01 property not found');
  const BD = prop.bd.slice(0, 10);
  const rooms = await dbQuery(`SELECT r.id, r.number, r."roomTypeId", r."housekeepingStatus" FROM rooms r WHERE r."propertyId"='${PROPERTY_ID}' AND NOT EXISTS (SELECT 1 FROM "reservation_stays" s WHERE s."roomId"=r.id AND s.date BETWEEN '${addDays(BD, -2)}' AND '${addDays(BD, 1)}') ORDER BY r.number LIMIT 25`);
  roomA = rooms[0];
  roomB = rooms.find((r) => r.roomTypeId === roomA.roomTypeId && r.id !== roomA.id) ?? null;
  if (!roomA || !roomB) throw new Error('need two free rooms of one type for fixtures');
  origA = roomA.housekeepingStatus;
  origB = roomB.housekeepingStatus;
  await dbExec(`UPDATE rooms SET "housekeepingStatus"='ready' WHERE id IN ('${roomA.id}','${roomB.id}')`);

  const plans = await staffCall('GET', `/v1/rates/plans?propertyId=${PROPERTY_ID}`);
  const planList = plans.body?.data ?? plans.body ?? [];
  const plan = (Array.isArray(planList) ? planList : []).find((p) => !p.roomTypeId || p.roomTypeId === roomA.roomTypeId);
  if (!plan) throw new Error('no active rate plan for fixture room type');

  const guest = await staffCall('POST', '/v1/guests', { firstName: 'F7TWO', lastName: 'Hero' });
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  if (!guestId) throw new Error('guest create failed');

  const mkRes = async (arrival, departure, nights, roomId) => {
    const body = { propertyId: PROPERTY_ID, guestId, roomTypeId: roomA.roomTypeId, ratePlanId: plan.id, arrivalDate: arrival, departureDate: departure, nights, adults: 1 };
    if (roomId) body.roomIds = [roomId];
    const r = await staffCall('POST', '/v1/reservations', body);
    const id = r.body?.data?.id ?? r.body?.id;
    if (!id) throw new Error(`reservation create failed ${r.status}: ` + JSON.stringify(r.body).slice(0, 200));
    return id;
  };
  resA = await mkRes(addDays(BD, -2), addDays(BD, 1), 3, roomA.id);
  resB = await mkRes(addDays(BD, -2), BD, 2, roomB.id);
  const resC = await mkRes(addDays(BD, 10), addDays(BD, 12), 2, null);
  const mint = (reservationId) => jwt.sign({ reservationId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);

  const openPortal = async (reservationId) => {
    await page.evaluate((tk) => sessionStorage.setItem('gp_token', tk), mint(reservationId));
    await page.goto(WEB + '/guest-portal', { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForTimeout(1200);
  };
  const heroHas = async (patterns) => {
    const t = (await bodyText()).toLowerCase();
    return patterns.map((p) => [p, p.test(t)]);
  };

  // ── E1: pre_arrival hero ──
  await openPortal(resA);
  let checks = await heroHas([/see you on/i, new RegExp(`check-?in`, 'i')]);
  let txt = await bodyText();
  ok('E1-pre-arrival-hero', checks.every(([, p]) => p), JSON.stringify(checks) + ' :: ' + txt.slice(0, 160));
  await page.screenshot({ path: `${DIR}/viewports/f702-e1-pre-arrival.png`, fullPage: true });

  // ── E2: check in → in_house hero ──
  const ci = await staffCall('POST', `/v1/reservations/${resA}/check-in`, { idDocType: 'passport', idDocNumber: 'F702-EV-1' });
  ok('E2-checkin', ci.status === 200, `check-in ${ci.status}`);
  await openPortal(resA);
  checks = await heroHas([new RegExp(`room ${roomA.number} is ready`, 'i'), /your key is ready/i]);
  ok('E3-in-house-hero', checks.every(([, p]) => p), JSON.stringify(checks));
  await page.screenshot({ path: `${DIR}/viewports/f702-e3-in-house.png`, fullPage: true });

  // ── E3/E4: departure with balance → settle CTA; then zero balance ──
  const ciB = await staffCall('POST', `/v1/reservations/${resB}/check-in`, { idDocType: 'passport', idDocNumber: 'F702-EV-2' });
  ok('E4-checkin-b', ciB.status === 200, `check-in B ${ciB.status}`);
  const chg = await staffCall('POST', '/v1/folios/charge-to-room', { reservationId: resB, description: 'F7-02 evidence charge', amountMinor: 15000, currency: 'ZAR' });
  ok('E5-charge', chg.status === 200, `charge ${chg.status}`);
  // The hero labels the FULL folio balance (quote total + charge), not the
  // charge alone — derive the expectation from the live folio.
  const foliosB = await staffCall('GET', `/v1/folios?reservationId=${resB}`);
  const folioB = (foliosB.body?.data ?? [])[0];
  const expectedMajor = folioB ? Number(folioB.balance) : 0;
  const expectedEsc = expectedMajor.toFixed(2).replace('.', '[.,]');
  await openPortal(resB);
  checks = await heroHas([
    /time to go — settle your folio/i,
    new RegExp(`pay r\\s?${expectedEsc} & check out`, 'i'),
    new RegExp(`outstanding balance: r\\s?${expectedEsc}`, 'i'),
  ]);
  const e6txt = (await bodyText()).slice(0, 400);
  ok('E6-departure-balance-hero', checks.every(([, p]) => p), JSON.stringify(checks) + ` expectedMajor=${expectedMajor} :: ${e6txt}`);
  await page.screenshot({ path: `${DIR}/viewports/f702-e6-departure-balance.png`, fullPage: true });

  if (folioB && Number(folioB.balance) > 0) {
    await staffCall('POST', `/v1/folios/${folioB.id}/payments`, { type: 'cash', amount: Math.round(Number(folioB.balance)) });
  }
  await openPortal(resB);
  checks = await heroHas([/time to go — thank you for staying with us/i, /\bcheck out\b/i]);
  ok('E7-departure-zero-hero', checks.every(([, p]) => p), JSON.stringify(checks));
  await page.screenshot({ path: `${DIR}/viewports/f702-e7-departure-zero.png`, fullPage: true });

  // ── E5: cancelled → honest status, no check-in CTA ──
  await staffCall('POST', `/v1/reservations/${resC}/cancel`, { reason: 'f7-02 evidence' });
  await openPortal(resC);
  const cancelledText = (await bodyText()).toLowerCase();
  ok('E8-cancelled-honest', /cancelled/.test(cancelledText) && !/see you on/i.test(cancelledText) && !/complete check-in/i.test(cancelledText), cancelledText.slice(0, 160));
  await page.screenshot({ path: `${DIR}/viewports/f702-e8-cancelled.png`, fullPage: true });
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  try { page.evaluate(() => document.body.innerText).then((t) => console.error('BODY', t.replace(/\s+/g, ' ').slice(0, 500))); } catch {}
  process.exitCode = 1;
}).finally(async () => {
  // Cleanup (best-effort): restore rooms, cancel fixtures.
  try {
    if (roomA) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origA ?? 'ready'}' WHERE id='${roomA.id}'`);
    if (roomB) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origB ?? 'ready'}' WHERE id='${roomB.id}'`);
    if (resA) await dbExec(`UPDATE reservations SET status='cancelled' WHERE id IN ('${resA}','${resB}')`);
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
