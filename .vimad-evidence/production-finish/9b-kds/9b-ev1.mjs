/* 9B browser evidence — KDS: board grouped by station, age colours crossing
 * warn/urgent, fire → recall → bump, illegal transition 409.
 * Real Chromium at :5173 (staff token in NODE scope — never printed).
 * Fixtures derive from live state (menu items seeded on DEMO-01; orders
 * seeded via the PUBLIC endpoint exactly like a guest, then paid via DB the
 * way p53 does). execFileSync, no shell. No tokens or key=<value> strings. */
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/9b-kds';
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
let orderIds = [];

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
    await page.screenshot({ path: `${DIR}/viewports/9b-${name}.png`, fullPage: true });
  };
  const bodyText = () => page.evaluate(() => document.body.innerText).then((t) => t.replace(/\s+/g, ' '));

  // ── Fixtures: menu items + guest orders with station/course routing ──
  const [prop] = await dbQuery(`SELECT "tenantId", code FROM properties WHERE id='${PROPERTY_ID}'`);
  const [burger] = await dbQuery(`INSERT INTO "upsell_products" (id, "tenantId", "propertyId", name, category, price, status, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${PROPERTY_ID}', '9B Evidence Burger', 'food', 95, 'active', now(), now()) RETURNING id`);
  const [salad] = await dbQuery(`INSERT INTO "upsell_products" (id, "tenantId", "propertyId", name, category, price, status, "createdAt", "updatedAt") VALUES (gen_random_uuid()::text, '${prop.tenantId}', '${PROPERTY_ID}', '9B Evidence Salad', 'food', 55, 'active', now(), now()) RETURNING id`);
  const mkOrder = async (lines) => {
    const r = await call('POST', `/v1/fnb/orders/${prop.code}`, { items: lines, email: `k9b-${Date.now()}@ev.test`, tableLabel: 'Pass 9B' });
    const id = r.body?.data?.orderId;
    if (!id) throw new Error('order create failed: ' + JSON.stringify(r.body).slice(0, 200));
    await dbExec(`UPDATE "fnb_orders" SET status='paid' WHERE id='${id}'`);
    orderIds.push(id);
    return id;
  };
  const o1 = await mkOrder([
    { productId: burger.id, quantity: 1, station: 'grill', course: 'mains' },
    { productId: salad.id, quantity: 1, station: 'cold', course: 'starters' },
  ]);
  const o2 = await mkOrder([{ productId: salad.id, quantity: 2, station: 'cold' }]);

  // ── E1: stations seed + the board groups by station ──
  const board = await call('GET', `/v1/fnb/staff/kds/board?propertyId=${PROPERTY_ID}`, null, staff);
  const stations = (board.body?.data?.stations ?? []).map((s) => s.name);
  ok('E1-stations-seeded', board.status === 200 && ['grill', 'cold', 'hot', 'pass'].every((d) => stations.includes(d)), JSON.stringify(stations));

  await call('POST', `/v1/fnb/staff/orders/${o1}/status`, { status: 'preparing' }, staff);
  await call('POST', `/v1/fnb/staff/orders/${o2}/status`, { status: 'preparing' }, staff);
  const board2 = await call('GET', `/v1/fnb/staff/kds/board?propertyId=${PROPERTY_ID}`, null, staff);
  const b1 = board2.body?.data?.orders?.find((x) => x.id === o1);
  ok('E2-board-grouped', Boolean(b1) && b1.stations.includes('grill') && b1.flag === 'ok' && b1.items.some((i) => i.course === 'mains'), JSON.stringify(b1?.stations));

  // ── E2b: the web board renders grouped by station ──
  await page.evaluate((tk) => {
    localStorage.setItem('vimad_access_token', tk);
    localStorage.setItem('auth-storage', JSON.stringify({ state: { user: { id: 'ev', role: 'staff' }, token: tk, isAuthenticated: true, permissions: [] }, version: 0 }));
    localStorage.setItem('vimad-current-property', JSON.stringify({ state: { currentPropertyId: 'cmwz5702o0006owy8e8c1j00x', hasChosen: true }, version: 0 }));
  }, staff);
  await page.goto(WEB + '/app/fnb/kds', { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForTimeout(2500);
  const ui = (await bodyText()).toLowerCase();
  ok('E3-web-board-renders', /kitchen display/.test(ui) && /grill/.test(ui) && /cold/.test(ui), ui.slice(0, 160));
  await page.screenshot({ path: `${DIR}/viewports/9b-e3-board.png`, fullPage: true });

  // ── E4: age colours cross warn then urgent (thresholds via property) ──
  await dbExec(`UPDATE properties SET "kdsWarnAfterMinutes"=1, "kdsUrgentAfterMinutes"=2 WHERE id='${PROPERTY_ID}'`);
  await dbExec(`UPDATE "fnb_orders" SET "preparingAt"=now() - interval '90 seconds' WHERE id='${o2}'`);
  const warn = await call('GET', `/v1/fnb/staff/kds/board?propertyId=${PROPERTY_ID}`, null, staff);
  const w2 = warn.body?.data?.orders?.find((x) => x.id === o2);
  ok('E4-age-warn', w2?.flag === 'warn' && w2?.ageMinutes >= 1, `flag=${w2?.flag} age=${w2?.ageMinutes}`);
  await page.waitForTimeout(4500); // let the web poll pick it up
  const ui2 = (await bodyText()).toLowerCase();
  ok('E5-web-warn-colour', /warn/.test(ui2), ui2.slice(0, 200));
  await page.screenshot({ path: `${DIR}/viewports/9b-e5-warn.png`, fullPage: true });

  await dbExec(`UPDATE "fnb_orders" SET "preparingAt"=now() - interval '150 seconds' WHERE id='${o2}'`);
  const urgent = await call('GET', `/v1/fnb/staff/kds/board?propertyId=${PROPERTY_ID}`, null, staff);
  const u2 = urgent.body?.data?.orders?.find((x) => x.id === o2);
  ok('E6-age-urgent', u2?.flag === 'urgent', `flag=${u2?.flag}`);
  await page.waitForTimeout(4500);
  const ui3 = (await bodyText()).toLowerCase();
  ok('E7-web-urgent-colour', /urgent/.test(ui3), ui3.slice(0, 200));
  await page.screenshot({ path: `${DIR}/viewports/9b-e7-urgent.png`, fullPage: true });

  // ── E8: fire (course) → serve → bump → recall audited ──
  const fire = await call('POST', `/v1/fnb/staff/orders/${o1}/fire`, { course: 'mains' }, staff);
  const served = await call('POST', `/v1/fnb/staff/orders/${o1}/status`, { status: 'served' }, staff);
  const bump = await call('POST', `/v1/fnb/staff/orders/${o1}/bump`, {}, staff);
  const firedCourses = await dbQuery(`SELECT "firedCourses"::text AS fc, "bumpedAt" IS NOT NULL AS bumped FROM "fnb_orders" WHERE id='${o1}'`);
  ok('E8-fire-serve-bump', fire.status === 200 && served.status === 200 && bump.status === 200 && /mains/.test(firedCourses[0]?.fc ?? '') && firedCourses[0]?.bumped === true, `fire=${fire.status} served=${served.status} bump=${bump.status}`);
  const bumpAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='kds_bump' AND "entityId"='${o1}'`);
  ok('E9-bump-audited', bumpAudit[0]?.c === 1, `audit=${bumpAudit[0]?.c}`);

  const recall = await call('POST', `/v1/fnb/staff/orders/${o1}/status`, { status: 'preparing' }, staff);
  const recallAudit = await dbQuery(`SELECT count(*)::int AS c FROM "audit_logs" WHERE action='kds_recall' AND "entityId"='${o1}'`);
  ok('E10-recall-audited', recall.status === 200 && recallAudit[0]?.c === 1, `recall=${recall.status} audit=${recallAudit[0]?.c}`);

  // ── E11: illegal jump 409 with the allowed set ──
  await call('POST', `/v1/fnb/staff/orders/${o2}/status`, { status: 'served' }, staff);
  const illegal = await call('POST', `/v1/fnb/staff/orders/${o2}/status`, { status: 'fired' }, staff);
  ok('E11-illegal-409-allowed', illegal.status === 409 && Array.isArray(illegal.body?.error?.details?.allowed), `illegal=${illegal.status} allowed=${JSON.stringify(illegal.body?.error?.details?.allowed)}`);
  await shot('e11-illegal', illegal.body);

  // restore thresholds
  await dbExec(`UPDATE properties SET "kdsWarnAfterMinutes"=10, "kdsUrgentAfterMinutes"=20 WHERE id='${PROPERTY_ID}'`);
})().catch((e) => {
  console.error('RUNNER_FAIL', String(e).slice(0, 300));
  console.error('CHILD_STDERR', String(e.stderr || '').slice(0, 800));
  process.exitCode = 1;
}).finally(async () => {
  try {
    for (const id of orderIds) await dbExec(`UPDATE "fnb_orders" SET status='cancelled' WHERE id='${id}'`);
    await dbExec(`DELETE FROM "upsell_products" WHERE name LIKE '9B Evidence %'`);
    await dbExec(`DELETE FROM "fnb_stations" WHERE "propertyId"='${PROPERTY_ID}'`);
    await dbExec(`UPDATE properties SET "kdsWarnAfterMinutes"=10, "kdsUrgentAfterMinutes"=20 WHERE id='${PROPERTY_ID}'`);
  } catch (e) { console.log('cleanup warning:', String(e).slice(0, 120)); }
  fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  const passed = results.filter((x) => x.pass).length;
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length && !process.exitCode ? 'GREEN' : 'RED'}`);
  if (browser) await browser.close();
});
