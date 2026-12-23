/* F9-01 browser evidence — money reconciliation: the full tender journey
 * through the Payment chokepoint with minor units at the API boundary.
 * Real Chromium at the :5173 origin driving :3001 (staff token in NODE
 * scope; guest JWT minted in-memory — never printed). Fixtures derive from
 * the property business date; cleanup deletes stay rows too. No tokens or
 * key=<value> strings in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/f9-01-money-recon';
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
const B64 = Buffer.from('f9-01 evidence proof bytes').toString('base64');

let browser, page;
let room = null, origStatus = null, resId = null, folioId = null;

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  const secret = fs.readFileSync('apps/api/.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  if (!secret || !process.env.VIMAD_DSN) throw new Error('JWT_SECRET or VIMAD_DSN missing');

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
    await page.screenshot({ path: `${DIR}/viewports/f901-${name}.png`, fullPage: true });
  };

  // ── Fixtures from the property business date ──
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
  const guest = await call('POST', '/v1/guests', { firstName: 'F9ONE', lastName: 'Evidence' }, staff);
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  const created = await call('POST', '/v1/reservations', {
    propertyId: PROPERTY_ID, guestId, roomTypeId: room.roomTypeId, ratePlanId: plan.id,
    arrivalDate: addDays(BD, -2), departureDate: addDays(BD, 1), nights: 3, adults: 1, roomIds: [room.id],
  }, staff);
  resId = created.body?.data?.id;
  if (!resId) throw new Error('fixture reservation failed: ' + JSON.stringify(created.body).slice(0, 200));
  await call('POST', `/v1/reservations/${resId}/check-in`, { idDocType: 'passport', idDocNumber: 'F901-EV-1' }, staff);
  await dbExec(`INSERT INTO folios (id, "tenantId", "reservationId", status, "totalCharges", "totalPayments", balance, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${resId}', 'open', 0, 0, 0, now(), now()) ON CONFLICT DO NOTHING`);
  const folioRow = await dbQuery(`SELECT id FROM folios WHERE "reservationId"='${resId}' ORDER BY "createdAt" ASC LIMIT 1`);
  folioId = folioRow[0]?.id;
  const gtoken = jwt.sign({ reservationId: resId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);

  // Balance baseline BEFORE any money moves (the folio opens at the quote).
  const baseRow = await dbQuery(`SELECT balance::text AS b FROM folios WHERE id='${folioId}'`);
  const startMinor = Math.round(Number(baseRow[0].b) * 100);

  // ── E1: charge-to-room in minor units ──
  const charge = await call('POST', '/v1/folios/charge-to-room', { reservationId: resId, description: 'F9-01 spa', amountMinor: 5500, currency: 'ZAR' }, staff);
  ok('E1-charge-minor-boundary', charge.status === 200 && charge.body?.data?.amountMinor === 5500 && charge.body?.data?.amount === undefined, `charge ${charge.status} amountMinor=${charge.body?.data?.amountMinor}`);

  // ── E2: guest uploads an EFT proof; staff approves it (chokepoint) ──
  const up = await call('POST', `/v1/guest-portal/stay/${gtoken}/payment-proofs`, { contentBase64: B64, fileName: 'pop.pdf', amount: 105.5, reference: 'F901-EV-POP-' + Date.now() });
  ok('E2-guest-proof-upload', up.status === 201, `upload ${up.status}`);
  const inbox = await call('GET', '/v1/payment-proofs?status=pending', null, staff);
  const proof = (inbox.body?.data ?? []).find((p) => /^F901-EV-POP-/.test(p.reference ?? ''));
  ok('E3-proof-inbox-amountMinor', Boolean(proof) && proof.amountMinor === 10550 && proof.amount === undefined, `proof amountMinor=${proof?.amountMinor}`);
  const verify = await call('POST', `/v1/payment-proofs/${proof.id}/verify`, { folioId }, staff);
  ok('E4-proof-approval-chokepoint', verify.status === 200 && verify.body?.data?.amountMinor === 10550, `verify ${verify.status}`);
  const paymentRow = await dbQuery(`SELECT "amountMinor", "postedToFolio", type FROM payments WHERE "tenantId"='${prop.tenantId}' AND "folioId"='${folioId}' ORDER BY "createdAt" DESC LIMIT 1`);
  ok('E5-approval-created-payment-row', paymentRow[0]?.amountMinor === 10550 && paymentRow[0]?.postedToFolio === true, JSON.stringify(paymentRow[0] ?? {}));
  await shot('e5-approval', verify.body);

  // ── E3: desk cash tender + refund through the chokepoint ──
  const cash = await call('POST', `/v1/folios/${folioId}/payments`, { type: 'cash', amount: 2000, description: 'F9-01 cash' }, staff);
  const refund = await call('POST', `/v1/folios/${folioId}/payments`, { type: 'refund', amount: 500, description: 'F9-01 refund' }, staff);
  ok('E6-tenders-post', cash.status === 201 && refund.status === 201, `cash ${cash.status} refund ${refund.status}`);

  // ── E4: folio boundary is amountMinor-only; ledger delta exact ──
  const detail = await call('GET', `/v1/folios/${folioId}`, null, staff);
  const f = detail.body?.data ?? {};
  // delta: +55.00 charge -105.50 proof -20.00 cash +5.00 refund
  const expectedMinor = startMinor + 5500 - 10550 - 2000 + 500;
  ok('E7-folio-boundary-normalised', detail.status === 200 && f.balanceMinor === expectedMinor && f.balance === undefined && f.items?.every((i) => i.amount === undefined && typeof i.amountMinor === 'number'), `balanceMinor=${f.balanceMinor} expected=${expectedMinor}`);
  await shot('e7-folio', { balanceMinor: f.balanceMinor, totalChargesMinor: f.totalChargesMinor, totalPaymentsMinor: f.totalPaymentsMinor, items: (f.items ?? []).map((i) => ({ type: i.type, amountMinor: i.amountMinor })) });

  // ── E5: stay-phase label formats from balanceMinor ──
  fs.writeFileSync('apps/api/.f901-phase-ev.ts', "import { deriveStayPhase } from './src/modules/guest-portal/stay-phase.js';\n" +
    "const r = deriveStayPhase({ status: 'checked_in', departureDate: new Date('2027-01-02'), roomReady: true, balanceMinor: 15000, businessDate: new Date('2027-01-02') });\n" +
    "console.log(JSON.stringify(r.primaryAction));\n");
  let label = null;
  try {
    const out = execFileSync('npx', ['tsx', '.f901-phase-ev.ts'], { cwd: 'apps/api', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim().split('\n').pop();
    label = JSON.parse(out)?.label ?? null;
  } finally {
    fs.rmSync('apps/api/.f901-phase-ev.ts', { force: true });
  }
  ok('E8-pay-label-from-balanceMinor', Boolean(label) && /Pay\sR\s?150[.,]00 & check out/.test(label), String(label));
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  process.exitCode = 1;
}).finally(async () => {
  try {
    if (room) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origStatus ?? 'ready'}' WHERE id='${room.id}'`);
    if (resId) {
      await dbExec(`DELETE FROM "reservation_stays" WHERE "reservationId"='${resId}'`);
      await dbExec(`UPDATE reservations SET status='cancelled' WHERE id='${resId}'`);
    }
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
