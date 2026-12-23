/* F7-03 browser evidence — check-in / key / billing / split composition.
 * Real Chromium at the :5173 origin driving :3001 (staff token in NODE scope,
 * guest JWT minted in-memory — never printed). Backend-only batch: stages
 * drive the HTTP API through the page bridge; the bounded partial preauth
 * capture runs through the real service code via a tsx child (the HTTP
 * capture leg is live-gateway-gated, exactly as on main). Assertions read
 * rendered JSON + DB state; fixtures derive from the property business date.
 * No tokens or key=<value> strings anywhere in output. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/f7-03-checkin-billing';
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
// Service-level leg for the gateway-gated partial capture: runs the REAL
// claimCaptured against the dev DB (same code the capture route invokes).
const tsxEvalFile = (file) => execFileSync('npx', ['tsx', file], { cwd: 'apps/api', env: { ...process.env, DATABASE_URL: process.env.VIMAD_DSN }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00.000Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const B64 = Buffer.from('f7-03 evidence proof bytes').toString('base64');

let browser, page;
let room = null, origStatus = null, resId = null, folioId = null, holdId = null;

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
    await page.screenshot({ path: `${DIR}/viewports/f703-${name}.png`, fullPage: true });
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
  const guest = await call('POST', '/v1/guests', { firstName: 'F7TRE', lastName: 'Evidence' }, staff);
  const guestId = guest.body?.data?.id ?? guest.body?.id;
  const created = await call('POST', '/v1/reservations', {
    propertyId: PROPERTY_ID, guestId, roomTypeId: room.roomTypeId, ratePlanId: plan.id,
    arrivalDate: addDays(BD, -2), departureDate: addDays(BD, 1), nights: 3, adults: 1, roomIds: [room.id],
  }, staff);
  resId = created.body?.data?.id;
  if (!resId) throw new Error('fixture reservation failed: ' + JSON.stringify(created.body).slice(0, 200));
  await call('POST', `/v1/reservations/${resId}/check-in`, { idDocType: 'passport', idDocNumber: 'F703-EV-1' }, staff);
  const folios = await call('GET', `/v1/folios?reservationId=${resId}`, null, staff);
  folioId = (folios.body?.data ?? [])[0]?.id;
  const gtoken = jwt.sign({ reservationId: resId, tenantId: prop.tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' }, secret);

  // ── E1-E3: guest proof upload → staff verify once → folio moves once ──
  const up = await call('POST', `/v1/guest-portal/stay/${gtoken}/payment-proofs`, { contentBase64: B64, fileName: 'pop.pdf', amount: 150, reference: 'F703-EV-POP' });
  ok('E1-guest-proof-upload', up.status === 201 && up.body?.data?.status === 'pending', `upload ${up.status}`);
  const inbox = await call('GET', '/v1/payment-proofs?status=pending', null, staff);
  const seen = (inbox.body?.data ?? []).some((p) => p.id === up.body?.data?.id);
  ok('E2-staff-inbox-sees-proof', inbox.status === 200 && seen, `inbox ${inbox.status} seen=${seen}`);
  await shot('e2-proof-inbox', inbox.body?.data?.filter((p) => p.id === up.body?.data?.id) ?? []);

  const balBefore = Number((await dbQuery(`SELECT balance::text AS b FROM folios WHERE id='${folioId}'`))[0].b);
  const verify = await call('POST', `/v1/payment-proofs/${up.body.data.id}/verify`, { folioId }, staff);
  const balAfter = Number((await dbQuery(`SELECT balance::text AS b FROM folios WHERE id='${folioId}'`))[0].b);
  const payCount = (await dbQuery(`SELECT count(*)::int AS c FROM "folio_items" WHERE "folioId"='${folioId}' AND type='payment'`))[0].c;
  ok('E3-verify-moves-folio-once', verify.status === 200 && verify.body?.data?.status === 'verified' && Math.round((balBefore - balAfter) * 100) === 15000 && payCount === 1, `verify ${verify.status} moved=${(balBefore - balAfter).toFixed(2)} payments=${payCount}`);
  const replay = await call('POST', `/v1/payment-proofs/${up.body.data.id}/verify`, { folioId }, staff);
  const payCount2 = (await dbQuery(`SELECT count(*)::int AS c FROM "folio_items" WHERE "folioId"='${folioId}' AND type='payment'`))[0].c;
  ok('E4-verify-replay-409-no-double-post', replay.status === 409 && payCount2 === 1, `replay ${replay.status} payments=${payCount2}`);

  // ── E5-E7: preauth hold → property proof → guest holds → bounded partial capture ──
  const mismatch = await call('POST', '/v1/preauth/', { propertyId: 'not-the-reservation-property', reservationId: resId, email: 'f703@ev.test', amountMinor: 50000 }, staff);
  ok('E5-createhold-property-proof', mismatch.status === 403 && mismatch.body?.error?.code === 'PROPERTY_MISMATCH', `mismatch ${mismatch.status}`);
  const hold = await call('POST', '/v1/preauth/', { propertyId: PROPERTY_ID, reservationId: resId, email: 'f703@ev.test', amountMinor: 50000 }, staff);
  holdId = hold.body?.data?.id;
  ok('E6-createhold-ok', hold.status === 201 && Boolean(holdId), `hold ${hold.status}`);
  const holds = await call('GET', `/v1/guest-portal/stay/${gtoken}/holds`);
  const mine = (holds.body?.data ?? []).find((h) => h.id === holdId);
  ok('E7-guest-holds-projection', holds.status === 200 && mine?.amountMinor === 50000, `holds ${holds.status}`);
  await shot('e7-guest-holds', holds.body?.data ?? []);

  const capScript = "import { claimCaptured } from './src/modules/preauth/preauth.service.js';\n" +
    "claimCaptured('" + holdId + "', undefined, { amountMinor: 20000, folioId: '" + folioId + "', reason: 'evidence partial capture' })\n" +
    "  .then((h) => { console.log('CAPTURED_MINOR=' + (h as any).capturedMinor + ' STATUS=' + (h as any).status); process.exit(0); })\n" +
    "  .catch((e) => { console.error('CAPTURE_FAIL ' + String(e?.message ?? e).slice(0, 200)); process.exit(1); });\n";
  fs.writeFileSync('apps/api/.f703-capture-ev.ts', capScript);
  let capOut = '';
  try {
    capOut = tsxEvalFile('.f703-capture-ev.ts').toString();
  } finally {
    fs.rmSync('apps/api/.f703-capture-ev.ts', { force: true });
  }
  const capRow = await dbQuery(`SELECT "capturedMinor"::text AS c, status FROM preauths WHERE id='${holdId}'`);
  const capAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='preauth_capture' AND "entityId"='${holdId}'`);
  const capItem = await dbQuery(`SELECT description FROM "folio_items" WHERE "folioId"='${folioId}' AND type='preauth_capture'`);
  ok('E8-bounded-partial-capture', /CAPTURED_MINOR=20000/.test(capOut) && capRow[0].c === '20000' && capRow[0].status === 'open' && capAudit[0].c >= 1 && /evidence partial capture/.test(capItem[0]?.description ?? ''), capOut.trim().split('\n').pop() + ` status=${capRow[0].status} audit=${capAudit[0].c}`);

  // ── E9-E11: key registry — issue/return/void with audit ──
  const issue = await call('POST', '/v1/keys/issue', { roomId: room.id, reservationId: resId, guestName: 'F7TRE Evidence' }, staff);
  const keyId = issue.body?.data?.id;
  const auditIssued = (await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='key_issued' AND "entityId"='${keyId}'`))[0].c;
  ok('E9-key-issue-audited', issue.status === 201 && auditIssued === 1, `issue ${issue.status} audit=${auditIssued}`);
  const ret = await call('POST', `/v1/keys/${keyId}/return`, {}, staff);
  const auditReturned = (await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='key_returned' AND "entityId"='${keyId}'`))[0].c;
  ok('E10-key-return-audited', ret.status === 200 && auditReturned === 1, `return ${ret.status}`);
  const issue2 = await call('POST', '/v1/keys/issue', { roomId: room.id, reservationId: resId }, staff);
  const voided = await call('POST', `/v1/keys/${issue2.body.data.id}/void`, { reason: 'evidence void' }, staff);
  const auditVoid = (await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='key_voided' AND "entityId"='${issue2.body.data.id}'`))[0].c;
  ok('E11-key-void-audited', voided.status === 200 && voided.body?.data?.status === 'voided' && auditVoid === 1, `void ${voided.status}`);

  // ── E12-E13: document tenancy + scoped signature ──
  const foreign = await call('POST', '/v1/files/documents', { reservationId: 'nonexistent-reservation', name: 'x.pdf', contentBase64: B64 }, staff);
  ok('E12-document-tenancy-proof', foreign.status === 404, `foreign ${foreign.status}`);
  const doc = await call('POST', '/v1/files/documents', { reservationId: resId, name: 'registration-card.pdf', contentBase64: B64 }, staff);
  const docId = doc.body?.data?.id;
  const sign = await call('POST', `/v1/guest-portal/stay/${gtoken}/documents/${docId}/sign`, { contentBase64: B64 });
  const docRow = await dbQuery(`SELECT "signatureStatus", "signedKey" IS NOT NULL AS signed FROM "reservation_documents" WHERE id='${docId}'`);
  const signAudit = (await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='document_signed' AND "entityId"='${docId}'`))[0].c;
  ok('E13-scoped-document-sign', doc.status === 200 && sign.status === 200 && docRow[0].signatureStatus === 'signed' && docRow[0].signed === true && signAudit === 1, `doc ${doc.status} sign ${sign.status} audit=${signAudit}`);

  // ── E14-E16: split — explicit folio, decline reason, true second folio, inbox ──
  const split = await call('POST', `/v1/guest-portal/pay/${gtoken}/split`, { toName: 'Split Guest', toEmail: 'split@ev.test', amount: 100, folioId }, );
  ok('E14-split-explicit-folio', split.status === 200 && Boolean(split.body?.data?.id), `split ${split.status}`);
  const splitId = split.body?.data?.id;
  const dec = await call('POST', `/v1/guest-portal/pay/${gtoken}/split/${splitId}/respond`, { action: 'decline', note: 'evidence decline' });
  const decRow = await dbQuery(`SELECT status, "declineReason" FROM "folio_split_requests" WHERE id='${splitId}'`);
  ok('E15-decline-reason-persisted', dec.status === 200 && decRow[0].status === 'declined' && decRow[0].declineReason === 'evidence decline', `dec ${dec.status}`);

  const split2 = await call('POST', `/v1/guest-portal/pay/${gtoken}/split`, { toName: 'Split Guest', toEmail: 'split@ev.test', amount: 100, folioId });
  const acc = await call('POST', `/v1/guest-portal/pay/${gtoken}/split/${split2.body.data.id}/respond`, { action: 'accept' });
  const splitRow = await dbQuery(`SELECT status, "targetFolioId" IS NOT NULL AS targeted, "appliedAt" IS NOT NULL AS applied FROM "folio_split_requests" WHERE id='${split2.body.data.id}'`);
  const folioCount = (await dbQuery(`SELECT count(*)::int AS c FROM folios WHERE "reservationId"='${resId}'`))[0].c;
  const inboxSplits = await call('GET', '/v1/folios/split-requests', null, staff);
  const inInbox = (inboxSplits.body?.data ?? []).some((s) => s.id === split2.body.data.id);
  ok('E16-true-second-folio-split', acc.status === 200 && splitRow[0].status === 'accepted' && splitRow[0].targeted === true && splitRow[0].applied === true && folioCount === 2, `accept ${acc.status} folios=${folioCount}`);
  ok('E17-staff-split-inbox', inboxSplits.status === 200 && inInbox, `inbox ${inboxSplits.status}`);
  await shot('e17-split-inbox', (inboxSplits.body?.data ?? []).filter((s) => s.id === split2.body.data.id));
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  process.exitCode = 1;
}).finally(async () => {
  try {
    if (room) await dbExec(`UPDATE rooms SET "housekeepingStatus"='${origStatus ?? 'ready'}' WHERE id='${room.id}'`);
    if (resId) { await dbExec(`DELETE FROM "reservation_stays" WHERE "reservationId"='${resId}'`); await dbExec(`UPDATE reservations SET status='cancelled' WHERE id='${resId}'`); }
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
