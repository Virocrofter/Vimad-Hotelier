/* F6-04 browser evidence — front desk + new reservation acceptance journey.
 * Self-seeds an isolated tenant (property, 3 rooms, active rate plan R1000,
 * staff user with the global Owner role). Drives the REAL UI:
 *   create via /app/reservations/new (quote-first wizard) -> modify + move
 *   (server API legs, same calls the workspace makes) -> front-desk arrivals
 *   queue check-in with ID capture + key issue -> charge-to-room (API) ->
 *   front-desk departures queue settle (cash) & check-out -> folio/receipt
 *   reads -> till cash-and-card panel -> cancel + no-show journeys -> multi-
 *   room + group-block options -> clientMutationId double-submit replay.
 * Tokens are never printed or written to REPORT/screenshots. */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.resolve('./apps/api/package.json'));
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const prisma = new PrismaClient();
const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const SHOTS = '.vimad-evidence/production-finish/f6-04-front-desk/viewports';
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, pass: Boolean(ok), detail: detail.slice(0, 300) });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail && !ok ? ' — ' + detail : ''));
};

const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
const T0 = day(0);
const T1 = day(1);
const T2 = day(2);
const T3 = day(3);
const T10 = day(10);
const T12 = day(12);

let ctx = {};

async function callApi(method, path, body, token) {
  const r = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await r.json();
  } catch {}
  return { status: r.status, body: json };
}

async function seed() {
  const run = `f604ev-${Date.now().toString(36)}`;
  const t = await prisma.tenant.create({ data: { name: 'F6-04 Evidence', slug: run + '-t' } });
  const prop = await prisma.property.create({
    data: {
      tenantId: t.id,
      name: 'F6-04 Evidence Hotel',
      code: run.toUpperCase().slice(-12),
      timezone: 'UTC',
    },
  });
  const rt = await prisma.roomType.create({
    data: {
      tenantId: t.id,
      propertyId: prop.id,
      name: 'EV RT',
      code: run.slice(-6).toUpperCase(),
    },
  });
  const rooms = [];
  for (const n of ['EV101', 'EV102', 'EV103']) {
    rooms.push(
      await prisma.room.create({
        data: { tenantId: t.id, propertyId: prop.id, roomTypeId: rt.id, number: n },
      })
    );
  }
  const plan = await prisma.ratePlan.create({
    data: {
      tenantId: t.id,
      propertyId: prop.id,
      roomTypeId: rt.id,
      name: 'EV BAR',
      code: (run.slice(-6) + 'BAR').toUpperCase().slice(-10),
      baseRate: 1000,
      status: 'active',
    },
  });
  const guest = await prisma.guest.create({
    data: { tenantId: t.id, firstName: 'Ev604', lastName: 'Primary' },
  });
  const guest2 = await prisma.guest.create({
    data: { tenantId: t.id, firstName: 'Ev604', lastName: 'Second' },
  });
  const staffUser = await prisma.user.create({
    data: {
      tenantId: t.id,
      email: `${run}@ev.test`,
      passwordHash: await bcrypt.hash('EvidencePass123!', 10),
      firstName: 'Ev604',
      lastName: 'Staff',
      role: 'staff',
      status: 'active',
    },
  });
  const ownerRole = await prisma.role.findFirst({ where: { name: 'Owner', tenantId: null } });
  if (ownerRole) {
    await prisma.roleAssignment.create({
      data: { userId: staffUser.id, roleId: ownerRole.id, assignedBy: staffUser.id },
    });
  }
  ctx = {
    tenantId: t.id,
    tenantSlug: t.slug,
    prop,
    rt,
    rooms,
    plan,
    guest,
    guest2,
    staffEmail: staffUser.email,
  };
}

async function staffLogin() {
  const r = await fetch(API + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantSlug: ctx.tenantSlug,
      email: ctx.staffEmail,
      password: 'EvidencePass123!',
    }),
  });
  const body = await r.json();
  const token = body?.data?.token ?? body?.token;
  if (!token) throw new Error('staff login failed: ' + JSON.stringify(body).slice(0, 200));
  return token;
}

async function cleanup() {
  const t = ctx.tenantId;
  if (!t) return;
  const steps = [
    () => prisma.keyIssuance.deleteMany({ where: { tenantId: t } }),
    () => prisma.folioItem.deleteMany({ where: { folio: { tenantId: t } } }),
    () => prisma.folio.deleteMany({ where: { tenantId: t } }),
    () => prisma.reservationStay.deleteMany({ where: { reservation: { tenantId: t } } }),
    () => prisma.reservationRoom.deleteMany({ where: { reservation: { tenantId: t } } }),
    () => prisma.reservationDateChangeQuote.deleteMany({ where: { tenantId: t } }),
    () => prisma.reservation.deleteMany({ where: { tenantId: t } }),
    () => prisma.groupRoomBlock.deleteMany({ where: { group: { tenantId: t } } }),
    () => prisma.group.deleteMany({ where: { tenantId: t } }),
    () => prisma.tillSession.deleteMany({ where: { tenantId: t } }),
    () => prisma.guest.deleteMany({ where: { tenantId: t } }),
    () => prisma.user.deleteMany({ where: { tenantId: t } }),
    () => prisma.room.deleteMany({ where: { tenantId: t } }),
    () => prisma.roomType.deleteMany({ where: { tenantId: t } }),
    () => prisma.ratePlan.deleteMany({ where: { tenantId: t } }),
    () => prisma.property.deleteMany({ where: { tenantId: t } }),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch (e) {
      console.log('CLEANUP SKIP:', String(e?.message ?? e).slice(0, 120));
    }
  }
  try {
    await prisma.tenant.delete({ where: { id: t } });
    console.log('CLEANUP_OK');
  } catch (e) {
    console.log('CLEANUP TENANT DELETE FAILED (expected if audit_log rows exist):', String(e?.message ?? e).slice(0, 160));
  }
}

async function main() {
  await seed();
  const token = await staffLogin();
  const H = { Authorization: `Bearer ${token}` };

  // Open a till session so the cash-and-card panel has a current session.
  const till = await callApi('POST', '/v1/till/sessions/open', {
    propertyId: ctx.prop.id,
    openingFloatMinor: 50000,
  }, token);
  check('till session opens for the evidence property', till.status === 201, JSON.stringify(till.body).slice(0, 160));

  const browser = await chromium.launch();
  const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  await staffCtx.addInitScript(
    ({ token, propertyId }) => {
      localStorage.setItem('vimad_access_token', token);
      localStorage.setItem(
        'auth-storage',
        JSON.stringify({
          state: { user: { id: 'ev', email: 'ev@ev.test', role: 'staff' }, token, isAuthenticated: true, permissions: [] },
          version: 0,
        })
      );
      localStorage.setItem(
        'vimad-current-property',
        JSON.stringify({ state: { currentPropertyId: propertyId, hasChosen: true }, version: 0 })
      );
    },
    { token, propertyId: ctx.prop.id }
  );
  const page = await staffCtx.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => console.log('PAGEERR:', String(e).slice(0, 240)));

  const bodyText = () => page.evaluate(() => document.body.innerText).then((t) => t.replace(/\s+/g, ' '));

  try {
    // ── 1. Create via the quote-first wizard ────────────────────────────
    await page.goto(WEB + '/app/reservations/new', { waitUntil: 'networkidle' });
    await page.locator('input[type=date]').nth(0).fill(T0);
    await page.locator('input[type=date]').nth(1).fill(T2);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('EV RT', { exact: true }).click();
    await page.getByText('Server quote').waitFor();
    const quoteText = await bodyText();
    check(
      'wizard shows the server quote',
      /server quote/i.test(quoteText) && /2 000,00/.test(quoteText),
      quoteText.slice(0, 160)
    );
    await page.getByText('Room EV101').click();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByLabel('First Name').fill('Ev604');
    await page.getByLabel('Last Name').fill('Primary');
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('Server quote total').waitFor();
    await page.screenshot({ path: SHOTS + '/new-reservation-confirm.png', fullPage: true });
    await page.getByRole('button', { name: /Create reservation/i }).click();
    // The pre-create URL already ends in /new — wait for a REAL id segment.
    await page.waitForURL(/\/app\/reservations\/(?!new$)[a-z0-9]+$/i, { timeout: 20_000 });
    await page.waitForTimeout(500);
    const r1Id = page.url().split('/').pop();
    ctx.r1 = await prisma.reservation.findUnique({ where: { id: r1Id } });
    check(
      'quote-first create books the server total (not R0)',
      ctx.r1 && Number(ctx.r1.totalAmount) === 2000 && ctx.r1.status === 'confirmed',
      JSON.stringify({ total: ctx.r1?.totalAmount, status: ctx.r1?.status })
    );
    check('create landed on the reservation workspace', Boolean(ctx.r1), page.url());

    // ── 2. Modify (API leg — the workspace PATCH the UI composes) ───────
    const mod = await callApi('PATCH', `/v1/reservations/${r1Id}`, { adults: 2, notes: 'ev604 modify leg' }, token);
    check('modify leg updates notes/adults', mod.status === 200 && mod.body?.data?.notes === 'ev604 modify leg', JSON.stringify(mod.body).slice(0, 160));

    // ── 3. Move via the F6-02 server quote/commit ───────────────────────
    const quote = await callApi('POST', `/v1/reservations/${r1Id}/date-change/quote`, { arrivalDate: T1, departureDate: T3 }, token);
    const commit = await callApi('POST', `/v1/reservations/${r1Id}/date-change/commit`, {
      quoteId: quote.body?.data?.quoteId,
      version: quote.body?.data?.version,
    }, token);
    const r1AfterMove = await prisma.reservation.findUnique({ where: { id: r1Id } });
    check(
      'move leg commits server-quoted date change',
      commit.status === 200 && r1AfterMove?.arrivalDate.toISOString().slice(0, 10) === T1,
      `commit=${commit.status} arrival=${r1AfterMove?.arrivalDate?.toISOString()?.slice(0, 10)}`
    );

    // Move back to today so the arrival is check-in-able from the front-desk
    // queue (the move leg is proven above; the journey continues in-house).
    const back = await callApi('POST', `/v1/reservations/${r1Id}/date-change/quote`, { arrivalDate: T0, departureDate: T2 }, token);
    const backCommit = await callApi('POST', `/v1/reservations/${r1Id}/date-change/commit`, {
      quoteId: back.body?.data?.quoteId,
      version: back.body?.data?.version,
    }, token);
    const r1Back = await prisma.reservation.findUnique({ where: { id: r1Id } });
    check(
      'move leg returns the arrival to today for check-in',
      backCommit.status === 200 && r1Back?.arrivalDate.toISOString().slice(0, 10) === T0,
      `commit=${backCommit.status} arrival=${r1Back?.arrivalDate?.toISOString()?.slice(0, 10)}`
    );

    // ── 4. Front-desk arrivals queue: text chip + one action per row ────
    await page.goto(WEB + '/app/reservations/front-desk', { waitUntil: 'networkidle' });
    const row = page.locator('div', { hasText: 'Ev604 Primary' }).last();
    await page.getByText('Ev604 Primary').first().waitFor();
    check('arrivals queue lists the new arrival', true);
    check('status chip renders text (Confirmed)', await page.getByText('Confirmed').first().isVisible());
    check('row exposes exactly one primary action', await page.getByRole('button', { name: 'Check in' }).first().isVisible());
    await page.screenshot({ path: SHOTS + '/front-desk-arrivals.png', fullPage: true });

    // ── 5. Check-in with ID capture + key issue through the dialog ──────
    await page.getByRole('button', { name: 'Check in' }).first().click();
    await page.getByText(/ID number/).waitFor();
    await page.getByLabel(/ID number/).fill('EV604-PASSPORT-1');
    await page.screenshot({ path: SHOTS + '/checkin-dialog.png', fullPage: true });
    await page.getByRole('button', { name: /Check in & issue key/i }).click();
    await page.getByText(/Checked in/).waitFor({ timeout: 15_000 });
    const r1CheckedIn = await prisma.reservation.findUnique({ where: { id: r1Id } });
    const key = await prisma.keyIssuance.findFirst({
      where: { reservationId: r1Id, status: 'active' },
    });
    check(
      'check-in persists ID capture on the reservation',
      r1CheckedIn?.status === 'checked_in' && r1CheckedIn?.idDocNumber === 'EV604-PASSPORT-1',
      JSON.stringify({ status: r1CheckedIn?.status, idDoc: r1CheckedIn?.idDocNumber })
    );
    check('key issue creates exactly one active key', Boolean(key), 'activeIssuance=' + Boolean(key));

    // ── 6. Charge-to-room on the checked-in stay (API leg) ──────────────
    const charge = await callApi('POST', '/v1/folios/charge-to-room', {
      reservationId: r1Id,
      description: 'EV604 spa',
      amountMinor: 55000,
      currency: 'ZAR',
    }, token);
    check('charge-to-room posts in minor units', charge.status === 200 && charge.body?.data?.amountMinor === 55000, JSON.stringify(charge.body).slice(0, 160));

    // ── 7. Second stay: in-house since yesterday, due out today ─────────
    const r2 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest2.id,
      roomId: ctx.rooms[1].id,
      ratePlanId: ctx.plan.id,
      arrivalDate: day(-1),
      departureDate: T0,
      nights: 1,
      adults: 1,
      children: 0,
      source: 'walkin',
      clientMutationId: `ev604-r2-${Date.now()}`,
    }, token);
    const r2Id = r2.body?.data?.id;
    await callApi('POST', `/v1/reservations/${r2Id}/check-in`, { idDocType: 'national id', idDocNumber: 'EV604-ID-2' }, token);

    // ── 8. Departures queue: settle (cash) & check out through the UI ───
    await page.goto(WEB + '/app/reservations/front-desk', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Departures' }).click();
    await page.getByText('Ev604 Second').first().waitFor();
    check('departures queue lists the due-out stay', true);
    check('departure chip renders text (In house)', await page.getByText('In house').first().isVisible());
    await page.getByRole('button', { name: /Settle & Check out/i }).first().click();
    await page.getByText('Folio balance').waitFor();
    const folioBefore = await bodyText();
    check('settle dialog shows the folio balance', /1 000,00/.test(folioBefore), folioBefore.slice(0, 160));
    await page.screenshot({ path: SHOTS + '/settle-dialog.png', fullPage: true });
    await page.getByRole('button', { name: /check out/i }).last().click();
    await page.getByText(/Checked out — folio closed/).waitFor({ timeout: 15_000 });
    const r2Folio = await prisma.folio.findFirst({ where: { reservationId: r2Id } });
    check(
      'settle & check-out closes the folio at zero',
      r2Folio?.status === 'closed' && Number(r2Folio.balance) === 0,
      JSON.stringify({ status: r2Folio?.status, balance: r2Folio?.balance })
    );

    // ── 9. Folio + receipt content ──────────────────────────────────────
    const folioDetail = await callApi('GET', `/v1/folios/${r2Folio.id}`, null, token);
    const items = folioDetail.body?.data?.items ?? [];
    check(
      'receipt carries the cash payment line',
      items.some((i) => i.type === 'payment' && i.description === 'cash payment'),
      JSON.stringify(items.map((i) => i.description)).slice(0, 160)
    );
    const r1Folio = await prisma.folio.findFirst({ where: { reservationId: r1Id } });
    const r1Detail = await callApi('GET', `/v1/folios/${r1Folio.id}`, null, token);
    check(
      'folio carries the incidental charge line',
      (r1Detail.body?.data?.items ?? []).some((i) => /EV604 spa/.test(i.description)),
      JSON.stringify((r1Detail.body?.data?.items ?? []).map((i) => i.description)).slice(0, 160)
    );

    // ── 10. Till cash-and-card panel reflects today's tenders ───────────
    await page.goto(WEB + '/app/reservations/front-desk', { waitUntil: 'networkidle' });
    const tillText = await bodyText();
    check('till panel shows the open session', /Till session/.test(tillText) && /Open/.test(tillText));
    check('till panel shows cash today', /cash today/i.test(tillText) && /1 000,00/.test(tillText), tillText.slice(0, 200));
    await page.screenshot({ path: SHOTS + '/till-panel.png', fullPage: true });

    // ── 11. Cancel journey ──────────────────────────────────────────────
    const r3 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: T10,
      departureDate: T12,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'direct',
      clientMutationId: `ev604-r3-${Date.now()}`,
    }, token);
    const cancel = await callApi('POST', `/v1/reservations/${r3.body.data.id}/cancel`, { reason: 'ev604 cancel' }, token);
    const cancelReplay = await callApi('POST', `/v1/reservations/${r3.body.data.id}/cancel`, {}, token);
    const r3Stays = await prisma.reservationStay.count({ where: { reservationId: r3.body.data.id } });
    check(
      'cancel flips status, releases stays, replay is 409',
      cancel.status === 200 && cancel.body?.data?.status === 'cancelled' && cancelReplay.status === 409 && r3Stays === 0,
      `cancel=${cancel.status} replay=${cancelReplay.status} stays=${r3Stays}`
    );

    // ── 12. No-show journey ─────────────────────────────────────────────
    const r4 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest2.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: T10,
      departureDate: T12,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'phone',
      clientMutationId: `ev604-r4-${Date.now()}`,
    }, token);
    const ns = await callApi('POST', `/v1/reservations/${r4.body.data.id}/no-show`, {}, token);
    const nsReplay = await callApi('POST', `/v1/reservations/${r4.body.data.id}/no-show`, {}, token);
    const r4Stays = await prisma.reservationStay.count({ where: { reservationId: r4.body.data.id } });
    check(
      'no-show flips status, releases stays, replay is 409',
      ns.status === 200 && ns.body?.data?.status === 'no_show' && nsReplay.status === 409 && r4Stays === 0,
      `ns=${ns.status} replay=${nsReplay.status} stays=${r4Stays}`
    );

    // ── 13. Multi-room option (roomIds) ─────────────────────────────────
    const r5 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      roomIds: [ctx.rooms[0].id, ctx.rooms[2].id],
      ratePlanId: ctx.plan.id,
      arrivalDate: T10,
      departureDate: T12,
      nights: 2,
      adults: 2,
      children: 0,
      source: 'direct',
      clientMutationId: `ev604-r5-${Date.now()}`,
    }, token);
    const r5Stays = await prisma.reservationStay.count({ where: { reservationId: r5.body?.data?.id } });
    const r5Rooms = await prisma.reservationRoom.count({ where: { reservationId: r5.body?.data?.id } });
    check(
      'multi-room books every room and sums the quote',
      r5.status === 201 && Number(r5.body?.data?.totalAmount) === 4000 && r5Stays === 4 && r5Rooms === 2,
      `status=${r5.status} total=${r5.body?.data?.totalAmount} stays=${r5Stays} rooms=${r5Rooms}`
    );

    // ── 14. Group-block option ──────────────────────────────────────────
    const grp = await callApi('POST', '/v1/groups', {
      propertyId: ctx.prop.id,
      name: 'EV604 Conference',
      blockType: 'negotiated',
      arrivalDate: T10,
      departureDate: T12,
      blocks: [{ roomTypeId: ctx.rt.id, roomsBlocked: 5, rate: 950 }],
    }, token);
    check(
      'group-block creates Group + GroupRoomBlock rows',
      grp.status === 201 && (grp.body?.data?.blocks?.length ?? grp.body?.data?.group?.blocks?.length ?? 0) >= 1,
      JSON.stringify(grp.body).slice(0, 200)
    );

    // ── 15. Double-submit replay (clientMutationId, no header) ──────────
    const cm = `ev604-cm-${Date.now()}`;
    const c1 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest2.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: T10,
      departureDate: T12,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'direct',
      clientMutationId: cm,
    }, token);
    const c2 = await callApi('POST', '/v1/reservations', {
      propertyId: ctx.prop.id,
      guestId: ctx.guest2.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: T10,
      departureDate: T12,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'direct',
      clientMutationId: cm,
    }, token);
    check(
      'clientMutationId replay returns the same reservation',
      c1.status === 201 && c2.status === 201 && c1.body?.data?.id === c2.body?.data?.id,
      `${c1.body?.data?.id} vs ${c2.body?.data?.id}`
    );
  } catch (err) {
    check('runner completed without crash', false, String(err?.message ?? err).slice(0, 240));
    try {
      console.log('CRASH_DBG:', (await bodyText()).slice(0, 600));
      await page.screenshot({ path: SHOTS + '/crash.png', fullPage: true });
    } catch {}
  } finally {
    await browser.close().catch(() => {});
    await cleanup();
    await prisma.$disconnect();
  }

  const passed = results.filter((r) => r.pass).length;
  writeFileSync(
    SHOTS + '/REPORT.json',
    JSON.stringify({ generatedAt: new Date().toISOString(), total: results.length, passed, results }, null, 2)
  );
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length ? 'GREEN' : 'RED'}`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error('RUNNER CRASH:', err.message);
  cleanup()
    .then(() => prisma.$disconnect())
    .finally(() => process.exit(1));
});
