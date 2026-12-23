/* P94 — F4-04 2c Global Create backend contracts.
 * Failing-first on main: dueAt/relation scope, guest duplicate+consent,
 * canonical comms send, server quote binding and minor-unit room charges.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
let agent: any;
let outsider: any;
const ctx: Record<string, any> = {};
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  outsider = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const code = (prefix: string) =>
    (prefix + runId)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(-12);

  ctx.prop = await prisma.property.create({
    data: { tenantId: t, name: 'P94 A', code: code('P94A') },
  });
  ctx.otherProp = await prisma.property.create({
    data: { tenantId: t, name: 'P94 B', code: code('P94B') },
  });
  ctx.outsideProp = await prisma.property.create({
    data: { tenantId: outsider.tenantId, name: 'P94 Outside', code: code('P94X') },
  });
  ctx.roomType = await prisma.roomType.create({
    data: {
      tenantId: t,
      propertyId: ctx.prop.id,
      name: 'P94 King',
      code: code('P94RT'),
    },
  });
  ctx.otherRoomType = await prisma.roomType.create({
    data: {
      tenantId: t,
      propertyId: ctx.otherProp.id,
      name: 'P94 Other',
      code: code('P94OR'),
    },
  });
  ctx.room = await prisma.room.create({
    data: {
      tenantId: t,
      propertyId: ctx.prop.id,
      roomTypeId: ctx.roomType.id,
      number: '94-A',
    },
  });
  ctx.otherRoom = await prisma.room.create({
    data: {
      tenantId: t,
      propertyId: ctx.otherProp.id,
      roomTypeId: ctx.otherRoomType.id,
      number: '94-B',
    },
  });
  ctx.plan = await prisma.ratePlan.create({
    data: {
      tenantId: t,
      propertyId: ctx.prop.id,
      roomTypeId: ctx.roomType.id,
      name: 'P94 Rack',
      code: code('P94RP'),
      baseRate: 125.5,
      status: 'active',
    },
  });
  ctx.arrival = day(30);
  ctx.departure = day(32);
  await prisma.rateOverride.create({
    data: {
      tenantId: t,
      propertyId: ctx.prop.id,
      ratePlanId: ctx.plan.id,
      date: new Date(`${isoDay(day(31))}T00:00:00.000Z`),
      baseRate: 125.5,
      effectiveRate: 200.25,
      ruleId: 'manual:p94',
    },
  });
  ctx.guest = await prisma.guest.create({
    data: {
      tenantId: t,
      firstName: 'P94',
      lastName: 'Guest',
      email: `p94-${runId}@example.com`,
      phone: '+27110000094',
    },
  });
  ctx.reservation = await prisma.reservation.create({
    data: {
      tenantId: t,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: code('P94IN'),
      status: 'checked_in',
      arrivalDate: day(-1),
      departureDate: day(1),
      nights: 2,
      totalAmount: 500,
      balance: 500,
    },
  });
  ctx.folio = await prisma.folio.create({
    data: {
      tenantId: t,
      reservationId: ctx.reservation.id,
      status: 'open',
      totalCharges: 0,
      totalPayments: 0,
      balance: 500,
    },
  });
  ctx.closedFolio = await prisma.folio.create({
    data: {
      tenantId: t,
      reservationId: ctx.reservation.id,
      status: 'closed',
      totalCharges: 0,
      totalPayments: 0,
      balance: 0,
    },
  });
  ctx.H = () => ({ Authorization: 'Bearer ' + agent.token });
  ctx.X = () => ({ Authorization: 'Bearer ' + outsider.token });
  console.log('P94 seeded');
}, 90000);

describe('P94 Global Create contracts', () => {
  it('S1: task create persists dueAt and actor-audited canonical links', async () => {
    const dueAt = day(2).toISOString();
    const r = await request(app).post('/v1/tasks').set(ctx.H()).send({
      propertyId: ctx.prop.id,
      department: 'front_desk',
      title: 'P94 linked task',
      priority: 'high',
      dueAt,
      roomId: ctx.room.id,
      guestId: ctx.guest.id,
      reservationId: ctx.reservation.id,
      assigneeId: agent.userId,
    });
    expect(r.status).toBe(201);
    expect(new Date(r.body.data.dueAt).toISOString()).toBe(dueAt);
    expect(r.body.data.roomId).toBe(ctx.room.id);
    expect(r.body.data.guestId).toBe(ctx.guest.id);
    expect(r.body.data.reservationId).toBe(ctx.reservation.id);
    expect(r.body.data.assigneeId).toBe(agent.userId);
  });

  it('S2: task links reject cross-property and cross-tenant relations', async () => {
    const base = {
      propertyId: ctx.prop.id,
      department: 'housekeeping',
      title: 'P94 invalid relation',
    };
    const wrongRoom = await request(app)
      .post('/v1/tasks')
      .set(ctx.H())
      .send({ ...base, roomId: ctx.otherRoom.id });
    expect(wrongRoom.status).toBe(404);

    const wrongReservation = await request(app)
      .post('/v1/tasks')
      .set(ctx.H())
      .send({ ...base, reservationId: ctx.reservation.id, propertyId: ctx.otherProp.id });
    expect(wrongReservation.status).toBe(404);

    const wrongGuest = await request(app)
      .post('/v1/tasks')
      .set(ctx.H())
      .send({ ...base, guestId: ctx.guest.id });
    expect(wrongGuest.status).toBe(201);
    const outsideGuest = await prisma.guest.create({
      data: { tenantId: outsider.tenantId, firstName: 'Outside', lastName: 'Guest' },
    });
    const crossTenant = await request(app)
      .post('/v1/tasks')
      .set(ctx.H())
      .send({ ...base, guestId: outsideGuest.id });
    expect(crossTenant.status).toBe(404);

    const wrongAssignee = await request(app)
      .post('/v1/tasks')
      .set(ctx.H())
      .send({ ...base, assigneeId: outsider.userId });
    expect(wrongAssignee.status).toBe(404);
  });

  it('S3: guest create returns a friendly duplicate and writes consent atomically', async () => {
    const email = `p94-new-${runId}@example.com`;
    const created = await request(app).post('/v1/guests').set(ctx.H()).send({
      firstName: 'Consent',
      lastName: 'Guest',
      email,
      marketingConsent: true,
    });
    expect(created.status).toBe(201);
    const guestId = created.body.data.id;
    const consents = await prisma.guestConsent.findMany({
      where: { tenantId: agent.tenantId, guestId, purpose: 'marketing', channel: 'email' },
    });
    expect(consents).toHaveLength(1);
    expect(consents[0].status).toBe('granted');
    expect(consents[0].source).toBe('global_create');

    const duplicate = await request(app).post('/v1/guests').set(ctx.H()).send({
      firstName: 'Duplicate',
      lastName: 'Guest',
      email: email.toUpperCase(),
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('GUEST_DUPLICATE');
    expect(duplicate.body.error.details.guestId).toBe(guestId);
    expect(await prisma.guestConsent.count({ where: { guestId } })).toBe(1);
  });

  it('S4: comms send resolves a canonical thread and dedupes client retries', async () => {
    const clientId = `p94-${runId}-message`;
    const payload = {
      reservationId: ctx.reservation.id,
      channel: 'in-app',
      template: 'custom',
      body: 'Your room is ready.',
      clientId,
    };
    const first = await request(app).post('/v1/comms/send').set(ctx.H()).send(payload);
    expect(first.status).toBe(201);
    expect(first.body.data.thread.reservationId).toBe(ctx.reservation.id);
    expect(first.body.data.message.body).toBe(payload.body);
    expect(first.body.data.idempotent).toBe(false);

    const retry = await request(app).post('/v1/comms/send').set(ctx.H()).send(payload);
    expect(retry.status).toBe(200);
    expect(retry.body.data.idempotent).toBe(true);
    expect(retry.body.data.message.id).toBe(first.body.data.message.id);
    expect(
      await prisma.chatMessage.count({ where: { threadId: first.body.data.thread.id, clientId } })
    ).toBe(1);
  });

  it('S5: comms send is tenant/property safe and WhatsApp requires consent', async () => {
    const crossTenant = await request(app)
      .post('/v1/comms/send')
      .set(ctx.X())
      .send({ reservationId: ctx.reservation.id, channel: 'in-app', body: 'Not allowed' });
    expect(crossTenant.status).toBe(404);

    const wrongProperty = await request(app)
      .post('/v1/comms/send')
      .set(ctx.H())
      .set('x-property-id', ctx.otherProp.id)
      .send({ reservationId: ctx.reservation.id, channel: 'in-app', body: 'Wrong property' });
    expect(wrongProperty.status).toBe(404);

    const noConsent = await request(app).post('/v1/comms/send').set(ctx.H()).send({
      guestId: ctx.guest.id,
      channel: 'whatsapp',
      body: 'Consent-gated message',
    });
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.error.code).toBe('CONSENT_REQUIRED');
  });

  it('S6: reservation creation ignores client rates and binds server nightly quotes', async () => {
    const r = await request(app)
      .post('/v1/reservations')
      .set(ctx.H())
      .send({
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomTypeId: ctx.roomType.id,
        roomId: ctx.room.id,
        ratePlanId: ctx.plan.id,
        arrivalDate: isoDay(ctx.arrival),
        departureDate: isoDay(ctx.departure),
        nights: 2,
        adults: 2,
        children: 0,
        rate: 0.01,
        source: 'direct',
      });
    expect(r.status).toBe(201);
    expect(Number(r.body.data.totalAmount)).toBe(325.75);
    expect(Number(r.body.data.balance)).toBe(325.75);
    const stays = await prisma.reservationStay.findMany({
      where: { reservationId: r.body.data.id },
      orderBy: { date: 'asc' },
    });
    expect(stays.map((s: any) => Number(s.rate))).toEqual([125.5, 200.25]);
  });

  it('S7: charge-to-room accepts minor units, quantity, note and explicit folio', async () => {
    const r = await request(app).post('/v1/folios/charge-to-room').set(ctx.H()).send({
      reservationId: ctx.reservation.id,
      folioId: ctx.folio.id,
      description: 'Minibar',
      amountMinor: 12345,
      currency: 'ZAR',
      quantity: 2,
      note: 'Two sparkling waters',
    });
    expect(r.status).toBe(200);
    // F9-01: major never crosses the boundary; amountMinor is canonical.
    expect(r.body.data.amount).toBeUndefined();
    expect(r.body.data.amountMinor).toBe(24690);
    expect(r.body.data.currency).toBe('ZAR');
    expect(r.body.data.quantity).toBe(2);
    expect(r.body.data.description).toContain('Two sparkling waters');
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio.totalCharges)).toBe(246.9);
  });

  it('S8: charge-to-room refuses wrong-property, cross-tenant and closed folios', async () => {
    const body = {
      reservationId: ctx.reservation.id,
      description: 'Scope test',
      amountMinor: 100,
      currency: 'ZAR',
    };
    const wrongProperty = await request(app)
      .post('/v1/folios/charge-to-room')
      .set(ctx.H())
      .set('x-property-id', ctx.otherProp.id)
      .send(body);
    expect(wrongProperty.status).toBe(404);

    const crossTenant = await request(app)
      .post('/v1/folios/charge-to-room')
      .set(ctx.X())
      .send(body);
    expect(crossTenant.status).toBe(404);

    const closed = await request(app)
      .post('/v1/folios/charge-to-room')
      .set(ctx.H())
      .send({ ...body, folioId: ctx.closedFolio.id });
    expect(closed.status).toBe(409);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
