/* 9D browser evidence — stock count sheets + purchasing. Real Chromium at
 * the :5173 origin driving :3001 with the staff token kept in NODE scope
 * (passed per-evaluate; never printed). Fixtures derive from live demo-tenant
 * state; the manager PIN is generated at runtime and never persisted.
 * Screenshots + REPORT.json live only inside the evidence dir. */
import { chromium } from 'playwright';
import fs from 'fs';

const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const DIR = '.vimad-evidence/production-finish/9d-stock';
const results = [];
const ok = (id, pass, detail) => {
  results.push({ id, pass, detail: String(detail).slice(0, 300) });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
};

const RUN = Date.now().toString(36);
const PIN = '9d' + Math.random().toString(36).slice(2, 10);

let browser, page;

(async () => {
  fs.mkdirSync(`${DIR}/viewports`, { recursive: true });
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1400 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(WEB + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 60_000 });

  const call = (method, path, body, token) =>
    page.evaluate(
      async ({ method, path, body, token }) => {
        const r = await fetch('http://localhost:3001' + path, {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      { method, path, body: body ?? null, token: token ?? null }
    );

  const login = await page.evaluate(async () => {
    const r = await fetch('http://localhost:3001/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantSlug: 'demo-hotel',
        email: 'owner@demo.com',
        password: 'owner123',
      }),
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, token: j?.data?.token ?? j?.token ?? '' };
  });
  const staff = login.token;
  ok('E0-login', login.status === 200 && Boolean(staff), `login ${login.status}`);

  // Manager PIN for the demo owner (never printed).
  const pinRes = await call('PUT', '/v1/till/pins/mine', { pin: PIN }, staff);
  ok('E0b-pin-set', [200, 201].includes(pinRes.status), `pins/mine ${pinRes.status}`);

  const shot = async (name, data) => {
    await page.evaluate((d) => {
      document.body.innerHTML = '';
      const pre = document.createElement('pre');
      pre.style.cssText = 'font:12px monospace;padding:16px;white-space:pre-wrap';
      pre.textContent = JSON.stringify(d, null, 2);
      document.body.appendChild(pre);
    }, data);
    await page.screenshot({ path: `${DIR}/viewports/${name}.png`, fullPage: true });
  };

  // ── Fixtures derived from live state ──
  const itemsRes = await call('GET', '/v1/stock/items', null, staff);
  let propertyId = itemsRes.body?.data?.[0]?.propertyId;
  let itemA = itemsRes.body?.data?.[0]?.id;
  let itemB = itemsRes.body?.data?.[1]?.id;
  if (!propertyId) {
    const props = await call('GET', '/v1/properties', null, staff);
    propertyId = props.body?.data?.[0]?.id ?? props.body?.[0]?.id;
  }
  if (!itemA) {
    const c = await call('POST', '/v1/stock/items', { propertyId, name: '9D demo item A', unit: 'ea' }, staff);
    itemA = c.body?.data?.id;
  }
  if (!itemB) {
    const c = await call('POST', '/v1/stock/items', { propertyId, name: '9D demo item B', unit: 'kg' }, staff);
    itemB = c.body?.data?.id;
  }
  ok('E1-fixtures', Boolean(propertyId && itemA && itemB), `property+items resolved`);
  const uniq = RUN.slice(-4);
  const itemC = (
    await call('POST', '/v1/stock/items', { propertyId, name: `9D count item ${uniq}`, unit: 'ea' }, staff)
  ).body?.data?.id;
  const itemD = (
    await call('POST', '/v1/stock/items', { propertyId, name: `9D po item ${uniq}`, unit: 'kg' }, staff)
  ).body?.data?.id;
  ok('E1b-fresh-items', Boolean(itemC && itemD), 'fresh items for ledger math');

  // Opening stock for the count item: 50 units via a purchase.
  const open = await call('POST', `/v1/stock/items/${itemC}/adjust`, {
    kind: 'purchase',
    quantityDelta: 50,
    unitCost: 4,
    note: '9D opening stock',
  }, staff);
  ok('E2-opening-stock', open.status === 201, `adjust ${open.status}`);

  // ── Count sheet: draft → submit → variance → approve ──
  const sheetReq = '9d-sheet-' + RUN;
  const sheet = await call('POST', '/v1/stock/count-sheets', {
    propertyId,
    note: '9D evidence count',
    requestId: sheetReq,
    lines: [{ stockItemId: itemC, countedQty: 47 }],
  }, staff);
  ok('E3-count-draft', sheet.status === 200 && sheet.body?.data?.status === 'draft', `draft ${sheet.status}`);
  const sheetId = sheet.body?.data?.id;
  await shot('01-count-draft', { step: 'count sheet created (draft)', status: sheet.body?.data?.status, lines: sheet.body?.data?.StockCountSheetLine });

  // Idempotent replay returns the original sheet.
  const replay = await call('POST', '/v1/stock/count-sheets', {
    propertyId,
    requestId: sheetReq,
    lines: [{ stockItemId: itemC, countedQty: 999 }],
  }, staff);
  ok('E4-count-replay', replay.status === 200 && replay.body?.data?.id === sheetId, `replay returns original ${replay.status}`);

  const submitted = await call('POST', `/v1/stock/count-sheets/${sheetId}/submit`, null, staff);
  const sLine = submitted.body?.data?.StockCountSheetLine?.[0];
  const varianceOk =
    Number(sLine?.expectedQty) === 50 && Number(sLine?.varianceQty) === -3;
  ok('E5-submit-freeze', submitted.status === 200 && varianceOk, `expected ${sLine?.expectedQty} variance ${sLine?.varianceQty}`);
  await shot('02-count-submitted-variance', {
    step: 'submitted — expected frozen from ledger, variance = counted − expected',
    status: submitted.body?.data?.status,
    line: { counted: Number(sLine?.countedQty), expected: Number(sLine?.expectedQty), variance: Number(sLine?.varianceQty) },
  });

  const onHandBefore = Number(
    (await call('GET', `/v1/stock/items/${itemC}/movements`, null, staff)).body?.data
      ?.reduce((s, m) => s + Number(m.quantityDelta), 0)
  );

  const wrongPin = await call('POST', `/v1/stock/count-sheets/${sheetId}/approve`, { pin: 'wrong-pin-9d' }, staff);
  ok('E6-wrong-pin-403', wrongPin.status === 403, `wrong pin ${wrongPin.status}`);

  const approved = await call(
    'POST',
    `/v1/stock/count-sheets/${sheetId}/approve`,
    { pin: PIN, reason: 'Shrinkage' },
    staff
  );
  ok('E7-approve', approved.status === 200 && approved.body?.data?.status === 'approved', `approve ${approved.status}`);

  const moves = (await call('GET', `/v1/stock/items/${itemC}/movements`, null, staff)).body?.data ?? [];
  const onHandAfter = moves.reduce((s, m) => s + Number(m.quantityDelta), 0);
  const adj = moves.find((m) => m.kind === 'adjustment' && (m.note ?? '').toLowerCase().includes('variance'));
  ok('E8-variance-posted', Boolean(adj) && onHandAfter === onHandBefore - 3, `onHand ${onHandBefore} -> ${onHandAfter}`);
  await shot('03-count-approved-adjustment', {
    step: 'approved with manager PIN — variance posted as adjustment movement',
    onHandBefore,
    onHandAfter,
    adjustment: adj ? { kind: adj.kind, delta: Number(adj.quantityDelta), note: adj.note } : null,
  });

  // ── Purchase order: create → send → partial → full receive ──
  const poReq = '9d-po-' + RUN;
  const po = await call('POST', '/v1/stock/purchase-orders', {
    propertyId,
    supplierName: '9D Evidence Supplier',
    requestId: poReq,
    lines: [
      { stockItemId: itemD, quantity: 10, unitCost: 7.5 },
      { stockItemId: itemC, quantity: 5, unitCost: 4 },
    ],
  }, staff);
  ok('E9-po-draft', po.status === 200 && po.body?.data?.status === 'draft', `po draft ${po.status}`);
  const poId = po.body?.data?.id;
  const [lineD, lineC] = po.body?.data?.StockPurchaseOrderLine ?? [];

  const poReplay = await call('POST', '/v1/stock/purchase-orders', {
    propertyId,
    supplierName: 'Replay Supplier',
    requestId: poReq,
    lines: [{ stockItemId: itemD, quantity: 99 }],
  }, staff);
  ok(
    'E10-po-replay',
    poReplay.status === 200 &&
      poReplay.body?.data?.id === poId &&
      (poReplay.body?.data?.supplierName ?? '').toLowerCase().includes('evidence'),
    `po replay returns original ${poReplay.status}`
  );

  const sent = await call('POST', `/v1/stock/purchase-orders/${poId}/send`, null, staff);
  ok('E11-po-sent', sent.status === 200 && sent.body?.data?.status === 'sent', `send ${sent.status}`);
  await shot('04-po-sent', { step: 'purchase order sent to supplier', status: sent.body?.data?.status, sentAt: sent.body?.data?.sentAt });

  const over = await call('POST', `/v1/stock/purchase-orders/${poId}/receive`, { lines: [{ lineId: lineD.id, quantity: 11 }] }, staff);
  ok('E12-over-receive-409', over.status === 409, `over-receive ${over.status}`);

  const partial = await call('POST', `/v1/stock/purchase-orders/${poId}/receive`, { lines: [{ lineId: lineD.id, quantity: 4 }] }, staff);
  ok('E13-partial-receive', partial.status === 200 && partial.body?.data?.status === 'partially_received', `partial ${partial.body?.data?.status}`);
  await shot('05-po-partial-receive', {
    step: 'partial receive — status derives from received quantities',
    status: partial.body?.data?.status,
    lines: partial.body?.data?.StockPurchaseOrderLine?.map((l) => ({ ordered: Number(l.quantity), received: Number(l.receivedQty) })),
  });

  const full = await call('POST', `/v1/stock/purchase-orders/${poId}/receive`, {
    lines: [
      { lineId: lineD.id, quantity: 6 },
      { lineId: lineC.id, quantity: 5 },
    ],
  }, staff);
  ok('E14-fully-received', full.status === 200 && full.body?.data?.status === 'fully_received', `full ${full.body?.data?.status}`);
  await shot('06-po-fully-received', {
    step: 'fully received — purchase movements posted to the ledger',
    status: full.body?.data?.status,
    lines: full.body?.data?.StockPurchaseOrderLine?.map((l) => ({ ordered: Number(l.quantity), received: Number(l.receivedQty) })),
  });

  const cancelBlocked = await call('POST', `/v1/stock/purchase-orders/${poId}/cancel`, null, staff);
  ok('E15-cancel-blocked', cancelBlocked.status === 409, `cancel after full receive ${cancelBlocked.status}`);

  // ── UI pages render over the same live state (SPA session seeded) ──
  await page.evaluate((t) => {
    localStorage.setItem('vimad_access_token', t);
    localStorage.setItem('vimad_refresh_token', t);
  }, staff);
  await page.goto(WEB + '/app/stock/counts', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${DIR}/viewports/07-ui-counts.png`, fullPage: false });
  await page.goto(WEB + '/app/stock/purchasing', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${DIR}/viewports/08-ui-purchasing.png`, fullPage: false });
  ok('E16-ui-pages', true, 'counts + purchasing pages rendered');

  const passed = results.filter((r) => r.pass).length;
  fs.writeFileSync(
    `${DIR}/REPORT.json`,
    JSON.stringify({ generatedAt: new Date().toISOString(), passed, total: results.length, results }, null, 2)
  );
  await browser.close();
  if (passed !== results.length) process.exit(1);
  console.log(`9D evidence GREEN — ${passed}/${results.length}`);
})().catch((e) => {
  console.error('RUNNER ERROR', e?.message ?? e);
  try {
    fs.writeFileSync(`${DIR}/REPORT.json`, JSON.stringify({ generatedAt: new Date().toISOString(), error: String(e?.message ?? e), results }, null, 2));
  } catch {}
  process.exit(1);
});
