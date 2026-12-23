/* F6-04 — front desk + new reservation acceptance journey (red-first).
 * ONE canonical reservation through: quote-first create -> modify -> move
 * (F6-02 quote/commit) -> assign-room -> check-in with ID capture + key issue
 * -> charge-to-room + folio payment settle -> check-out -> folio + receipt.
 * Plus: cancel journey, no-show journey, cross-property denial, double-submit
 * safety (idempotency-key replay, clientMutationId replay, atomic transitions),
 * multi-room create, group-block option, and least-privilege 403s.
 * Money: folio ledger columns are MAJOR-unit decimals (p85 precedent) — the
 * settle leg posts INTEGER MAJOR-unit rand amounts; the p88/D7 minor-unit
 * narrative is the recorded F9-01 normalisation debt, out of scope here.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const R = '/v1/reservations';
const FOLIOS = '/v1/folios';

let app: any;
let agent: any; // T1 owner
let agent2: any; // T2 owner (cross-property)
const ctx: Record<string, any> = {};

const ARRIVE = '2027-03-10';
const DEPART = '2027-03-13'; // 3 nights
const ARRIVE2 = '2027-04-01';
const DEPART2 = '2027-04-03'; // 2 nights (multi-room leg)

const H = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  agent2 = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f604-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: { tenantId: t, name: 'F6-04 Journey', code: `${run}P`.toUpperCase().slice(-12) },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t, propertyId: prop.id, name: 'Journey RT', code: `${run}RT`.toUpperCase().slice(-10) },
  });
  const room1 = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: 'J101' },
  });
  const room2 = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: 'J102' },
  });
  const plan = await prisma.ratePlan.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      roomTypeId: rt.id,
      name: 'Journey BAR',
      code: `${run}BAR`.toUpperCase().slice(-10),
      baseRate: 1000,
      status: 'active',
    },
  });
  const guest = await prisma.guest.create({
    data: { tenantId: t, firstName: 'Journey', lastName: 'Guest' },
  });
  ctx.t = t;
  ctx.prop = prop;
  ctx.rt = rt;
  ctx.room1 = room1;
  ctx.room2 = room2;
  ctx.plan = plan;
  ctx.guest = guest;

  // Cross-property tenant T2 with its own property/room.
  const prop2 = await prisma.property.create({
    data: { tenantId: agent2.tenantId, name: 'F6-04 Other', code: `${run}Q`.toUpperCase().slice(-12) },
  });
  const rt2 = await prisma.roomType.create({
    data: { tenantId: agent2.tenantId, propertyId: prop2.id, name: 'Other RT', code: `${run}OT`.toUpperCase().slice(-10) },
  });
  await prisma.room.create({
    data: { tenantId: agent2.tenantId, propertyId: prop2.id, roomTypeId: rt2.id, number: 'X201' },
  });
  ctx.prop2 = prop2;

  // Least-privilege staff: zero-permission roleAssignment replaces the
  // global-role fallback -> resolvePermissions yields [] -> 403 everywhere.
  const { signToken } = await import('../../src/modules/auth/auth.service.js');
  const bcrypt = (await import('bcryptjs')).default;
  const noneRole = await prisma.role.create({ data: { tenantId: t, name: `f604-noperms-${run}` } });
  const restricted = await prisma.user.create({
    data: {
      tenantId: t,
      email: `f604-restricted-${run}@test.com`,
      passwordHash: await bcrypt.hash('TestPass123!', 10),
      firstName: 'No',
      lastName: 'Perms',
      role: 'staff',
      status: 'active',
    },
  });
  await prisma.roleAssignment.create({
    data: { userId: restricted.id, roleId: noneRole.id, assignedBy: agent.userId },
  });
  ctx.restrictedToken = signToken({
    userId: restricted.id,
    tenantId: t,
    email: restricted.email,
    role: 'staff',
  });
}, 120_000);

afterAll(async () => {
  for (const tenantId of [agent?.tenantId, agent2?.tenantId]) {
    if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('F6-04 acceptance journey — one canonical reservation', () => {
  it('1. quote-first create: GET /v1/rates/quote prices, POST /v1/reservations persists quote total', async () => {
    const q = await request(app)
      .get('/v1/rates/quote')
      .set(H(agent.token))
      .query({
        propertyId: ctx.prop.id,
        roomTypeId: ctx.rt.id,
        from: ARRIVE,
        to: DEPART,
        ratePlanId: ctx.plan.id,
      });
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect(q.body.data.total).toBe(3000); // 3 nights × R1000
    expect(q.body.data.nightly).toHaveLength(3);

    const created = await request(app)
      .post(R)
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomTypeId: ctx.rt.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: ARRIVE,
        departureDate: DEPART,
        nights: 3,
        adults: 1,
        children: 0,
        source: 'direct',
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const res = created.body.data;
    ctx.journey = res;
    expect(res.status).toBe('confirmed');
    expect(Number(res.totalAmount)).toBe(3000);
    expect(Number(res.balance)).toBe(3000);

    const folios = await prisma.folio.findMany({ where: { reservationId: res.id } });
    expect(folios).toHaveLength(1);
    expect(folios[0].status).toBe('open');
    ctx.folio = folios[0];

    const bridge = await prisma.reservationRoom.findMany({ where: { reservationId: res.id } });
    expect(bridge).toHaveLength(1);
    expect(bridge[0].roomId).toBeNull();
    expect(bridge[0].roomTypeId).toBe(ctx.rt.id);
  }, 60_000);

  it('2. modify: PATCH notes/adults on the confirmed reservation', async () => {
    const r = await request(app)
      .patch(`${R}/${ctx.journey.id}`)
      .set(H(agent.token))
      .send({ adults: 2, notes: 'F6-04 modify leg' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.notes).toBe('F6-04 modify leg');
    expect(r.body.data.adults).toBe(2);
  }, 60_000);

  it('3. assign-room creates stays at the real dates (move requires an assigned room)', async () => {
    const r = await request(app)
      .post(`${R}/${ctx.journey.id}/assign-room`)
      .set(H(agent.token))
      .send({ roomId: ctx.room1.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const stays = await prisma.reservationStay.findMany({
      where: { reservationId: ctx.journey.id },
      orderBy: { date: 'asc' },
    });
    expect(stays).toHaveLength(3);
    expect(stays.map((s) => s.date.toISOString().slice(0, 10))).toEqual([
      '2027-03-10',
      '2027-03-11',
      '2027-03-12',
    ]);
    expect(stays.every((s) => s.roomId === ctx.room1.id)).toBe(true);
  }, 60_000);

  it('4. move: F6-02 date-change quote + commit shifts dates atomically and rebuilds stays; replay is QUOTE_STALE', async () => {
    const quote = await request(app)
      .post(`${R}/${ctx.journey.id}/date-change/quote`)
      .set(H(agent.token))
      .send({ arrivalDate: '2027-03-12', departureDate: '2027-03-15' });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    expect(quote.body.data.quoteId).toBeTruthy();
    expect(quote.body.data.version).toBe(1);

    const commit = await request(app)
      .post(`${R}/${ctx.journey.id}/date-change/commit`)
      .set(H(agent.token))
      .send({ quoteId: quote.body.data.quoteId, version: quote.body.data.version });
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);

    const after = await prisma.reservation.findUnique({ where: { id: ctx.journey.id } });
    expect(after?.arrivalDate.toISOString().slice(0, 10)).toBe('2027-03-12');
    expect(after?.departureDate.toISOString().slice(0, 10)).toBe('2027-03-15');
    expect(after?.nights).toBe(3);

    const stays = await prisma.reservationStay.findMany({
      where: { reservationId: ctx.journey.id },
      orderBy: { date: 'asc' },
    });
    expect(stays.map((s) => s.date.toISOString().slice(0, 10))).toEqual([
      '2027-03-12',
      '2027-03-13',
      '2027-03-14',
    ]);

    const stale = await request(app)
      .post(`${R}/${ctx.journey.id}/date-change/commit`)
      .set(H(agent.token))
      .send({ quoteId: quote.body.data.quoteId, version: quote.body.data.version });
    expect(stale.status).toBe(409);
    expect(stale.body?.error?.code).toBe('QUOTE_STALE');
    expect(stale.body?.error?.details?.freshQuote?.quoteId).toBeTruthy();
  }, 60_000);

  it('5. check-in with ID capture persists idDoc fields; key issue creates one active key', async () => {
    const r = await request(app)
      .post(`${R}/${ctx.journey.id}/check-in`)
      .set(H(agent.token))
      .send({ idDocType: 'passport', idDocNumber: 'P-604-12345' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.status).toBe('checked_in');

    const after = await prisma.reservation.findUnique({ where: { id: ctx.journey.id } });
    expect(after?.idDocType).toBe('passport');
    expect(after?.idDocNumber).toBe('P-604-12345');

    const key = await request(app)
      .post('/v1/keys/issue')
      .set(H(agent.token))
      .send({ roomId: ctx.room1.id, reservationId: ctx.journey.id, guestName: 'Journey Guest' });
    expect(key.status, JSON.stringify(key.body)).toBe(201);
    expect(key.body.data.status).toBe('active');
    ctx.keyId = key.body.data.id;

    const dupKey = await request(app)
      .post('/v1/keys/issue')
      .set(H(agent.token))
      .send({ roomId: ctx.room1.id, reservationId: ctx.journey.id });
    expect(dupKey.status).toBe(409);

    const again = await request(app).post(`${R}/${ctx.journey.id}/check-in`).set(H(agent.token));
    expect(again.status).toBe(409);
  }, 60_000);

  it('6. charge-to-room posts an incidental; settle posts a cash folio payment', async () => {
    const charge = await request(app)
      .post(`${FOLIOS}/charge-to-room`)
      .set(H(agent.token))
      .send({
        reservationId: ctx.journey.id,
        description: 'Spa — F6-04',
        amountMinor: 55000,
        currency: 'ZAR',
      });
    expect(charge.status, JSON.stringify(charge.body)).toBe(200);
    expect(charge.body.data.amountMinor).toBe(55000);

    let folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.totalCharges)).toBe(550);
    expect(Number(folio?.balance)).toBe(3550);

    const pay = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/payments`)
      .set(H(agent.token))
      .send({ type: 'cash', amount: 355000 }); // F9-01: integer minor units
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);

    folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.totalPayments)).toBe(3550);
    expect(Number(folio?.balance)).toBe(0);
  }, 60_000);

  it('7. check-out closes the folio; a second check-out is 409', async () => {
    const r = await request(app).post(`${R}/${ctx.journey.id}/check-out`).set(H(agent.token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.status).toBe('checked_out');

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(folio?.status).toBe('closed');

    const again = await request(app).post(`${R}/${ctx.journey.id}/check-out`).set(H(agent.token));
    expect(again.status).toBe(409);
  }, 60_000);

  it('8. folio + receipt: detail carries the charge and the payment lines', async () => {
    const r = await request(app).get(`${FOLIOS}/${ctx.folio.id}`).set(H(agent.token));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const folio = r.body.data;
    expect(folio.balanceMinor).toBe(0); // F9-01: minor-only boundary
    const items = folio.items ?? [];
    const charge = items.find((i: any) => i.description?.includes('Spa — F6-04'));
    expect(charge).toBeTruthy();
    expect(charge.amountMinor).toBe(55000);
    // Default tender description keeps the payment attributable for the
    // cash-and-card summary.
    const payment = items.find(
      (i: any) => i.type === 'payment' && i.description === 'cash payment'
    );
    expect(payment).toBeTruthy();
    // F9-01 kernel convention: payment items are positive lines (totals
    // increment, balance decrements) — refunds are the negative lines.
    expect(payment.amountMinor).toBe(355000);
  }, 60_000);

  it('9. modify on a terminal status is rejected (M04 lifecycle guard)', async () => {
    // Dates must be internally valid (arrival < departure) so the 409 comes
    // from the M04 lifecycle guard, not date validation.
    const r = await request(app)
      .patch(`${R}/${ctx.journey.id}`)
      .set(H(agent.token))
      .send({ arrivalDate: '2027-03-14', departureDate: '2027-03-16' });
    expect(r.status).toBe(409);
  }, 60_000);
});

describe('F6-04 cancel and no-show journeys', () => {
  it('10. cancel flips status, releases stays, and is atomic on replay', async () => {
    const created = await request(app)
      .post(R)
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomId: ctx.room2.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: ARRIVE2,
        departureDate: DEPART2,
        nights: 2,
        adults: 1,
        children: 0,
        source: 'phone',
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id;
    expect(
      await prisma.reservationStay.count({ where: { reservationId: id } })
    ).toBeGreaterThan(0);

    const cancel = await request(app)
      .post(`${R}/${id}/cancel`)
      .set(H(agent.token))
      .send({ reason: 'F6-04 cancel leg' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect(cancel.body.data.status).toBe('cancelled');

    expect(await prisma.reservationStay.count({ where: { reservationId: id } })).toBe(0);
    const again = await request(app).post(`${R}/${id}/cancel`).set(H(agent.token));
    expect(again.status).toBe(409);
  }, 60_000);

  it('11. no-show flips status and releases stays; replay is 409', async () => {
    const created = await request(app)
      .post(R)
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomTypeId: ctx.rt.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: ARRIVE2,
        departureDate: DEPART2,
        nights: 2,
        adults: 1,
        children: 0,
        source: 'walkin',
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id;

    const ns = await request(app).post(`${R}/${id}/no-show`).set(H(agent.token));
    expect(ns.status, JSON.stringify(ns.body)).toBe(200);
    expect(ns.body.data.status).toBe('no_show');
    expect(await prisma.reservationStay.count({ where: { reservationId: id } })).toBe(0);
    const again = await request(app).post(`${R}/${id}/no-show`).set(H(agent.token));
    expect(again.status).toBe(409);
  }, 60_000);
});

describe('F6-04 cross-property denial', () => {
  it('12. tenant T2 gets 404 on every journey leg of a T1 reservation', async () => {
    const id = ctx.journey.id;
    const get = await request(app).get(`${R}/${id}`).set(H(agent2.token));
    expect(get.status).toBe(404);

    const checkin = await request(app).post(`${R}/${id}/check-in`).set(H(agent2.token));
    expect(checkin.status).toBe(404);

    const checkout = await request(app).post(`${R}/${id}/check-out`).set(H(agent2.token));
    expect(checkout.status).toBe(404);

    const charge = await request(app)
      .post(`${FOLIOS}/charge-to-room`)
      .set(H(agent2.token))
      .send({ reservationId: id, description: 'x', amountMinor: 100, currency: 'ZAR' });
    expect(charge.status).toBe(404);

    const folios = await request(app)
      .get(FOLIOS)
      .set(H(agent2.token))
      .query({ reservationId: id });
    expect(folios.status).toBe(200);
    expect(folios.body.data).toHaveLength(0);
  }, 60_000);
});

describe('F6-04 double-submit safety', () => {
  it('13. Idempotency-Key replay returns the stored create response once', async () => {
    const key = `f604-idem-${Date.now()}`;
    const body = {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: ARRIVE2,
      departureDate: DEPART2,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'direct',
    };
    const first = await request(app).post(R).set(H(agent.token)).set('Idempotency-Key', key).send(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const replay = await request(app).post(R).set(H(agent.token)).set('Idempotency-Key', key).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(replay.body.data.confirmationNumber).toBe(first.body.data.confirmationNumber);
  }, 60_000);

  it('14. clientMutationId replay returns the same reservation without a header', async () => {
    const body = {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      roomTypeId: ctx.rt.id,
      ratePlanId: ctx.plan.id,
      arrivalDate: ARRIVE2,
      departureDate: DEPART2,
      nights: 2,
      adults: 1,
      children: 0,
      source: 'direct',
      clientMutationId: `f604-cm-${Date.now()}`,
    };
    const first = await request(app).post(R).set(H(agent.token)).send(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const replay = await request(app).post(R).set(H(agent.token)).send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
  }, 60_000);

  it('15. key-issue + folio payment replays stay single under one key', async () => {
    // Own date window (April 10-12) so it never overlaps the multi-room leg.
    const mk = await request(app)
      .post(R)
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomId: ctx.room2.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: '2027-04-10',
        departureDate: '2027-04-12',
        nights: 2,
        adults: 1,
        children: 0,
        source: 'direct',
      });
    const resId = mk.body.data.id;
    await request(app).post(`${R}/${resId}/check-in`).set(H(agent.token));

    const kKey = `f604-key-${Date.now()}`;
    const issueBody = { roomId: ctx.room2.id, reservationId: resId, guestName: 'Replay Guest' };
    const k1 = await request(app).post('/v1/keys/issue').set(H(agent.token)).set('Idempotency-Key', kKey).send(issueBody);
    expect(k1.status, JSON.stringify(k1.body)).toBe(201);
    const k2 = await request(app).post('/v1/keys/issue').set(H(agent.token)).set('Idempotency-Key', kKey).send(issueBody);
    expect(k2.status).toBe(201);
    expect(k2.body.data.id).toBe(k1.body.data.id);
    const active = await prisma.keyIssuance.count({
      where: { roomId: ctx.room2.id, reservationId: resId, status: 'active' },
    });
    expect(active).toBe(1);

    const folio = await prisma.folio.findFirst({ where: { reservationId: resId } });
    const pKey = `f604-pay-${Date.now()}`;
    const pBody = { type: 'cash', amount: 100000 }; // F9-01: minor units
    const p1 = await request(app).post(`${FOLIOS}/${folio.id}/payments`).set(H(agent.token)).set('Idempotency-Key', pKey).send(pBody);
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    const p2 = await request(app).post(`${FOLIOS}/${folio.id}/payments`).set(H(agent.token)).set('Idempotency-Key', pKey).send(pBody);
    expect(p2.status).toBe(201);
    expect(p2.body.data.id).toBe(p1.body.data.id);
    const payments = await prisma.folioItem.count({
      where: { folioId: folio.id, type: 'payment' },
    });
    expect(payments).toBe(1);
  }, 90_000);
});

describe('F6-04 multi-room create (additive roomIds)', () => {
  it('16. roomIds books every room with stays and sums per-type quotes', async () => {
    const r = await request(app)
      .post(R)
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomIds: [ctx.room1.id, ctx.room2.id],
        ratePlanId: ctx.plan.id,
        arrivalDate: ARRIVE2,
        departureDate: DEPART2,
        nights: 2,
        adults: 2,
        children: 0,
        source: 'direct',
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.data.id;
    // quote.total for 2 nights = 2000 per room-type; × 2 rooms = 4000
    expect(Number(r.body.data.totalAmount)).toBe(4000);

    const stays = await prisma.reservationStay.count({ where: { reservationId: id } });
    expect(stays).toBe(4); // 2 rooms × 2 nights
    const rooms = await prisma.reservationRoom.findMany({ where: { reservationId: id } });
    expect(rooms).toHaveLength(2);
    expect(rooms.map((x) => x.roomId).sort()).toEqual([ctx.room1.id, ctx.room2.id].sort());
  }, 60_000);
});

describe('F6-04 group-block option (existing groups API)', () => {
  it('17. POST /v1/groups with inline blocks persists GroupRoomBlock rows', async () => {
    const r = await request(app)
      .post('/v1/groups')
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        name: 'F6-04 Conference',
        blockType: 'negotiated',
        arrivalDate: ARRIVE2,
        departureDate: DEPART2,
        blocks: [{ roomTypeId: ctx.rt.id, roomsBlocked: 5, rate: 950 }],
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.data?.id ?? r.body.data?.group?.id;
    expect(id).toBeTruthy();

    const detail = await request(app).get(`/v1/groups/${id}`).set(H(agent.token));
    expect(detail.status).toBe(200);
    const blocks = detail.body.data?.blocks ?? detail.body.data?.group?.blocks ?? [];
    expect(blocks).toHaveLength(1);
    expect(blocks[0].roomsBlocked).toBe(5);
  }, 60_000);
});

describe('F6-04 till cash-and-card panel data', () => {
  it('18. open session + summary exposes today cash/card tenders in minor units', async () => {
    const open = await request(app)
      .post('/v1/till/sessions/open')
      .set(H(agent.token))
      .send({ propertyId: ctx.prop.id, openingFloatMinor: 50000 });
    expect(open.status, JSON.stringify(open.body)).toBe(201);

    const sum = await request(app)
      .get('/v1/till/front-desk/summary')
      .set(H(agent.token))
      .query({ propertyId: ctx.prop.id });
    expect(sum.status, JSON.stringify(sum.body)).toBe(200);
    expect(sum.body.data.session.id).toBe(open.body.data.id);
    expect(sum.body.data.session.status).toBe('open');
    // Journey settled R3,550.00 cash + the replay-leg R1,000.00 = 455000 minor.
    expect(sum.body.data.todayCashMinor).toBe(455000);
    expect(Number.isInteger(sum.body.data.todayCashMinor)).toBe(true);
    expect(sum.body.data.todayCardMinor).toBe(0);
  }, 60_000);
});

describe('F6-04 least-privilege', () => {
  it('19. zero-permission staff gets 403 on create and check-in', async () => {
    const create = await request(app)
      .post(R)
      .set(H(ctx.restrictedToken))
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomTypeId: ctx.rt.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: ARRIVE2,
        departureDate: DEPART2,
        nights: 2,
        adults: 1,
        children: 0,
        source: 'direct',
      });
    expect(create.status).toBe(403);

    const checkin = await request(app)
      .post(`${R}/${ctx.journey.id}/check-in`)
      .set(H(ctx.restrictedToken));
    expect(checkin.status).toBe(403);
  }, 60_000);
});
