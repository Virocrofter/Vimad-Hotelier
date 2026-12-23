/* 9A browser evidence — waiter till: splits, PIN approvals, guest card.
 * Real Chromium at the :5173 origin driving :3001 (staff token in NODE
 * scope — never printed; the manager PIN is sent but never logged).
 * Fixtures derive from the property business date; cleanup deletes stay
 * rows too. No tokens, PINs, or key=<value> strings in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/9a-till';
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
let room = null, origStatus = null, resId = null, folioId = null;
const PIN = `9a-pin-${Date.now().toString(36)}`; // generated per run, never printed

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
    return { status: r.status, token: j?.data?.token ?? j?.token ?? '', userId: j?.data?.user?.id ?? j?.user?.id };
  });
  const staff = login.token;
  ok('E0-staff-login', login.status === 200 && Boolean(staff), `login ${login.status}`);

  const shot = async (name, data) => {
    await page.evaluate((d) => { document.body.innerHTML = ''; const pre = document.createElement('pre'); pre.style.cssText = 'font:12px monospace;padding:16px;white-space:pre-wrap'; pre.textContent = JSON.stringify(d, null, 2); document.body.appendChild(pre); }, data);
    await page.screenshot({ path: `${DIR}/viewports/9a-${name}.png`, fullPage: true });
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
  const guest = await call('POST', '/v1/guests', { firstName: 'NINEA', lastName: 'Evidence' }, staff);
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  const created = await call('POST', '/v1/reservations', {
    propertyId: PROPERTY_ID, guestId, roomTypeId: room.roomTypeId, ratePlanId: plan.id,
    arrivalDate: addDays(BD, -2), departureDate: addDays(BD, 1), nights: 3, adults: 1, roomIds: [room.id],
  }, staff);
  resId = created.body?.data?.id;
  if (!resId) throw new Error('fixture reservation failed');
  await call('POST', `/v1/reservations/${resId}/check-in`, { idDocType: 'passport', idDocNumber: '9A-EV-1' }, staff);
  await dbExec(`INSERT INTO folios (id, "tenantId", "reservationId", status, "totalCharges", "totalPayments", balance, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${resId}', 'open', 0, 0, 0, now(), now()) ON CONFLICT DO NOTHING`);
  folioId = (await dbQuery(`SELECT id FROM folios WHERE "reservationId"='${resId}' ORDER BY "createdAt" ASC LIMIT 1`))[0]?.id;

  // Manager PIN (generated per run; sent but never logged).
  const pinSet = await call('PUT', '/v1/till/pins/mine', { pin: PIN }, staff);
  ok('E1-manager-pin-set', pinSet.status === 200, `pin set ${pinSet.status}`);

  const mkCheck = async (label) => {
    const c = await call('POST', '/v1/till/checks', { propertyId: PROPERTY_ID, label }, staff);
    return c.body?.data?.id;
  };
  const addItem = async (checkId, body) =>
    call('POST', `/v1/till/checks/${checkId}/items`, body, staff);

  // ── E2: open check with seats + by-seat shares ──
  const chkSplit = await mkCheck(`9A-SPLIT-${Date.now().toString(36)}`);
  await addItem(chkSplit, { name: 'Coffee', unitPrice: 25, quantity: 2, seat: 1 });
  await addItem(chkSplit, { name: 'Cake', unitPrice: 30, quantity: 1, seat: 2 });
  const shares = await call('GET', `/v1/till/checks/${chkSplit}/shares?type=by_seat`, null, staff);
  ok('E2-by-seat-shares', shares.status === 200 && shares.body?.data?.shares?.[0]?.totalMinor === 5000 && shares.body?.data?.shares?.[1]?.totalMinor === 3000, JSON.stringify(shares.body?.data?.shares?.map((s) => s.totalMinor)));
  await shot('e2-shares', shares.body?.data);

  const s1 = await call('POST', `/v1/till/checks/${chkSplit}/shares/1/settle`, { payments: [{ method: 'cash', amountMinor: 5000 }] }, staff);
  const s2 = await call('POST', `/v1/till/checks/${chkSplit}/shares/2/settle`, { payments: [{ method: 'card', amountMinor: 3000 }] }, staff);
  const chkAfter = await dbQuery(`SELECT status FROM till_checks WHERE id='${chkSplit}'`);
  ok('E3-share-settlement-closes', s1.status === 200 && s2.status === 200 && chkAfter[0]?.status === 'closed', `s1=${s1.status} s2=${s2.status} status=${chkAfter[0]?.status}`);
  await shot('e3-settled', { s1: s1.body?.data, s2: s2.body?.data, status: chkAfter[0]?.status });

  // ── E4: discount with PIN (wrong → 403, right → 200 + audit) ──
  const chkDisc = await mkCheck(`9A-DISC-${Date.now().toString(36)}`);
  await addItem(chkDisc, { name: 'Steak', unitPrice: 120, quantity: 1 });
  const wrong = await call('POST', `/v1/till/checks/${chkDisc}/discount`, { amountMinor: 2000, reason: 'VIP', pin: 'definitely-wrong' }, staff);
  const right = await call('POST', `/v1/till/checks/${chkDisc}/discount`, { amountMinor: 2000, reason: 'VIP', pin: PIN }, staff);
  const discAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='till_discount' AND "entityId"='${chkDisc}'`);
  ok('E4-discount-pin-audit', wrong.status === 403 && right.status === 200 && discAudit[0]?.c === 1, `wrong=${wrong.status} right=${right.status} audit=${discAudit[0]?.c}`);

  // ── E5: reopen with PIN ──
  await call('POST', `/v1/till/checks/${chkDisc}/close`, { payments: [{ method: 'cash', amountMinor: 10000 }] }, staff);
  const reopened = await call('POST', `/v1/till/checks/${chkDisc}/reopen`, { pin: PIN, reason: 'guest returned' }, staff);
  const reopenAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='till_reopen' AND "entityId"='${chkDisc}'`);
  ok('E5-reopen-pin-audit', reopened.status === 200 && reopened.body?.data?.status === 'open' && reopenAudit[0]?.c === 1, `reopen=${reopened.status} audit=${reopenAudit[0]?.c}`);

  // ── E6: transfer with PIN ──
  const tableA = await dbQuery(`INSERT INTO "fnb_tables" (id, "tenantId", "propertyId", label, status, "checkId", "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${PROPERTY_ID}', '9A-A', 'occupied', '${chkDisc}', now(), now()) RETURNING id`);
  const tableB = await dbQuery(`INSERT INTO "fnb_tables" (id, "tenantId", "propertyId", label, status, "checkId", "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${PROPERTY_ID}', '9A-B', 'free', NULL, now(), now()) RETURNING id`);
  const moved = await call('POST', `/v1/till/checks/${chkDisc}/transfer`, { toTableId: tableB[0].id, pin: PIN, reason: 'bigger party' }, staff);
  const bNow = await dbQuery(`SELECT "checkId" FROM "fnb_tables" WHERE id='${tableB[0].id}'`);
  const transferAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='till_transfer' AND "entityId"='${chkDisc}'`);
  ok('E6-transfer-pin-audit', moved.status === 200 && bNow[0]?.checkId === chkDisc && transferAudit[0]?.c === 1, `moved=${moved.status} audit=${transferAudit[0]?.c}`);

  // ── E7: guest card to the explicit in-house folio ──
  const chkCard = await mkCheck(`9A-CARD-${Date.now().toString(36)}`);
  await addItem(chkCard, { name: 'Dinner', unitPrice: 87.5, quantity: 1 });
  const card = await call('POST', `/v1/till/checks/${chkCard}/guest-card`, { folioId }, staff);
  const folio = await call('GET', `/v1/folios/${folioId}`, null, staff);
  const line = (folio.body?.data?.items ?? []).find((i) => i.description?.includes('9A-CARD'));
  const cardCheck = await dbQuery(`SELECT status FROM till_checks WHERE id='${chkCard}'`);
  ok('E7-guest-card', card.status === 200 && card.body?.data?.amountMinor === 8750 && line?.amountMinor === 8750 && cardCheck[0]?.status === 'closed', `card=${card.status} amountMinor=${card.body?.data?.amountMinor} line=${line?.amountMinor}`);
  await shot('e7-guest-card', { card: card.body?.data, folioLine: line ? { description: line.description, amountMinor: line.amountMinor } : null });

  // ── E8: phase-gated rejection shape ──
  const preRes = await call('POST', '/v1/reservations', {
    propertyId: PROPERTY_ID, guestId, roomTypeId: room.roomTypeId, ratePlanId: plan.id,
    arrivalDate: addDays(BD, 5), departureDate: addDays(BD, 7), nights: 2, adults: 1,
  }, staff);
  const preFolioInsert = await dbQuery(`INSERT INTO folios (id, "tenantId", "reservationId", status, "totalCharges", "totalPayments", balance, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${preRes.body.data.id}', 'open', 0, 0, 0, now(), now()) RETURNING id`);
  const chkBlock = await mkCheck(`9A-BLK-${Date.now().toString(36)}`);
  await addItem(chkBlock, { name: 'Coffee', unitPrice: 20, quantity: 1 });
  const blocked = await call('POST', `/v1/till/checks/${chkBlock}/guest-card`, { folioId: preFolioInsert[0].id }, staff);
  ok('E8-phase-blocked-shape', blocked.status === 409 && blocked.body?.error?.code === 'PHASE_BLOCKED' && blocked.body?.error?.details?.phase === 'pre_arrival', `blocked=${blocked.status}`);
  await shot('e8-phase-blocked', blocked.body);
  await dbExec(`DELETE FROM "reservation_stays" WHERE "reservationId"='${preRes.body.data.id}'`);
  await dbExec(`UPDATE reservations SET status='cancelled' WHERE id='${preRes.body.data.id}'`);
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
