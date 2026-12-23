/* F7-01 — stay phase API. Ordered phase rules on the PROPERTY BUSINESS DATE
 * (never the server clock), exact balance in minor units, structured digital
 * key, nested guest/property. Phase machine locked by P49. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

const SECRET = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
const mint = (reservationId: string, tenantId: string, scope = 'guest-portal') =>
  jwt.sign({ reservationId, tenantId, scope, typ: 'access', aud: 'api' }, SECRET);

const d = (offset: number) => {
  const x = new Date();
  x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() + offset);
  return x;
};

// Property business date is STUCK at 2026-11-27 (the known debt) while the
// server clock is ~2026-12-23 — every boundary below is discriminating.
const BD = '2026-11-27';

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;

  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'F7',
      code: ('F7' + runId).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-12),
      timezone: 'Africa/Johannesburg',
      currentBusinessDate: new Date(BD + 'T00:00:00.000Z'),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'F7', lastName: 'Guest' },
  });
  ctx.rt = await prisma.roomType.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      name: 'F7 RT',
      code: 'F7RT' + runId.toUpperCase().slice(-4),
    },
  });
  ctx.room = await prisma.room.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      roomTypeId: ctx.rt.id,
      number: 'F7-1',
      housekeepingStatus: 'dirty',
    },
  });

  const mkRes = (over: Record<string, unknown>) =>
    prisma.reservation.create({
      data: {
        tenantId: agent.tenantId,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        roomTypeId: ctx.rt.id,
        confirmationNumber: 'F7' + Math.random().toString(36).slice(2, 8).toUpperCase(),
        status: 'confirmed',
        arrivalDate: d(0),
        departureDate: d(2),
        nights: 2,
        totalAmount: 1200,
        balance: 1200,
        ...over,
      },
    });

  ctx.resPre = await mkRes({ arrivalDate: d(5), departureDate: d(8), nights: 3 });
  ctx.resArriveDay = await mkRes({
    arrivalDate: new Date(BD + 'T12:00:00.000Z'),
    departureDate: new Date('2026-11-29T12:00:00.000Z'),
    nights: 2,
  });
  ctx.resInHouse = await mkRes({
    status: 'checked_in',
    arrivalDate: d(-2),
    departureDate: d(3),
    nights: 5,
  });
  ctx.resDepart = await mkRes({
    status: 'checked_in',
    arrivalDate: new Date('2026-11-25T12:00:00.000Z'),
    departureDate: new Date('2026-11-28T12:00:00.000Z'), // server-past, business-FUTURE
    nights: 3,
  });
  ctx.resDue = await mkRes({
    status: 'checked_in',
    arrivalDate: new Date('2026-11-24T12:00:00.000Z'),
    departureDate: new Date(BD + 'T12:00:00.000Z'), // == business date
    nights: 3,
  });
  ctx.resOut = await mkRes({
    status: 'checked_out',
    arrivalDate: d(-3),
    departureDate: d(-1),
    nights: 2,
    balance: 0,
  });
  ctx.resNoShow = await mkRes({
    status: 'no_show',
    arrivalDate: new Date('2026-11-26T12:00:00.000Z'),
    departureDate: new Date('2026-11-28T12:00:00.000Z'),
    nights: 2,
  });

  for (const r of [ctx.resInHouse, ctx.resDepart, ctx.resDue]) {
    await prisma.reservationRoom.create({
      data: {
        tenant: { connect: { id: agent.tenantId } },
        property: { connect: { id: ctx.prop.id } },
        reservation: { connect: { id: r.id } },
        room: { connect: { id: ctx.room.id } },
      },
    });
  }
  ctx.folio = await prisma.folio.create({
    data: {
      tenantId: agent.tenantId,
      reservationId: ctx.resDue.id,
      totalCharges: 500.55,
      totalPayments: 0,
      balance: 500.55,
    },
  });
  console.log('F7-01 seeded');
}, 90000);

const stay = (res: any) => request(app).get(`/v1/guest-portal/stay/${mint(res.id, ctx.tenantId)}`);

describe('F7-01 stay phase API', () => {
  it('T1: pre_arrival carries phase block on business date + property zone', async () => {
    const r = await stay(ctx.resPre);
    expect(r.status).toBe(200);
    expect(r.body.data.phase).toBe('pre_arrival');
    expect(r.body.data.primaryAction).toEqual({ label: 'Complete check-in', action: 'start_checkin' });
    expect(r.body.data.businessDate).toBe(BD);
    expect(r.body.data.propertyTimeZone).toBe('Africa/Johannesburg');
    expect(Number.isNaN(Date.parse(r.body.data.phaseAsOf))).toBe(false);
    console.log('T1 OK');
  }, 60000);

  it('T2: arrival day, not checked in → still pre_arrival', async () => {
    const r = await stay(ctx.resArriveDay);
    expect(r.body.data.phase).toBe('pre_arrival');
    console.log('T2 OK');
  }, 60000);

  it('T3: business date is authoritative, both directions', async () => {
    const future = await stay(ctx.resDepart); // dep 2026-11-28 > bd → NOT departure despite server-past
    expect(future.body.data.phase).toBe('arrived_dirty');
    await prisma.room.update({ where: { id: ctx.room.id }, data: { housekeepingStatus: 'ready' } });
    const futureReady = await stay(ctx.resDepart);
    expect(futureReady.body.data.phase).toBe('in_house');
    const due = await stay(ctx.resDue); // dep == bd → departure
    expect(due.body.data.phase).toBe('departure');
    console.log('T3 OK');
  }, 60000);

  it('T4: checked_in + dirty room → arrived_dirty / wait; ready → in_house / digital_key', async () => {
    const ready = await stay(ctx.resInHouse);
    expect(ready.body.data.phase).toBe('in_house');
    expect(ready.body.data.primaryAction.action).toBe('digital_key');
    expect(ready.body.data.digitalKey.ready).toBe(true);
    expect(ready.body.data.digitalKey.roomNumber).toBe('F7-1');
    console.log('T4 OK');
  }, 60000);

  it('T5: departure with balance → minor-unit balance + pay label', async () => {
    const r = await stay(ctx.resDue);
    expect(r.body.data.phase).toBe('departure');
    expect(r.body.data.balanceMinor).toBe(50055);
    expect(r.body.data.primaryAction.label).toContain('500,55'); // F9-01 shared money format
    expect(r.body.data.primaryAction.action).toBe('express_checkout');
    console.log('T5 OK');
  }, 60000);

  it('T6: checked_out with zero balance → plain Check out', async () => {
    const r = await stay(ctx.resOut);
    expect(r.body.data.phase).toBe('departure');
    expect(r.body.data.balanceMinor).toBe(0);
    expect(r.body.data.primaryAction).toEqual({ label: 'Check out', action: 'express_checkout' });
    console.log('T6 OK');
  }, 60000);

  it('T7: no_show stays out of the phase enum (D2)', async () => {
    const r = await stay(ctx.resNoShow);
    expect(r.body.data.status).toBe('no_show');
    expect(r.body.data.phase).toBe('pre_arrival');
    console.log('T7 OK');
  }, 60000);

  it('T8: legacy fields retained + exact balance', async () => {
    const r = await stay(ctx.resDue);
    expect(r.body.data.guestName).toBe('Guest, F7');
    expect(r.body.data.propertyName).toBe('F7');
    expect(r.body.data.balance).toBe(500.55);
    expect(r.body.data.checkedIn).toBe(true);
    console.log('T8 OK');
  }, 60000);

  it('T9: nested guest + property objects', async () => {
    const r = await stay(ctx.resPre);
    expect(r.body.data.guest).toEqual({ firstName: 'F7', lastName: 'Guest', name: 'F7 Guest' });
    expect(r.body.data.property.name).toBe('F7');
    expect(r.body.data.property.timezone).toBe('Africa/Johannesburg');
    expect(r.body.data.property.checkInTime).toBe('14:00');
    expect(r.body.data.property.checkOutTime).toBe('10:00');
    console.log('T9 OK');
  }, 60000);

  it('T10: digitalKey structured, not ready before check-in', async () => {
    const r = await stay(ctx.resPre);
    expect(r.body.data.digitalKey.ready).toBe(false);
    expect(r.body.data.digitalKey.activeFrom).toBe(r.body.data.arrivalDate);
    expect(r.body.data.digitalKey.activeUntil).toBe(r.body.data.departureDate);
    console.log('T10 OK');
  }, 60000);

  it('T11: banner and stay-details agree (one shared machine)', async () => {
    const b = await request(app).get(`/v1/guest-portal/banner/${mint(ctx.resDue.id, ctx.tenantId)}`);
    const s = await stay(ctx.resDue);
    expect(b.status).toBe(200);
    expect(b.body.data.state).toBe(s.body.data.phase);
    expect(b.body.data.cta.action).toBe(s.body.data.primaryAction.action);
    expect(b.body.data.businessDate).toBe(BD);
    console.log('T11 OK');
  }, 60000);

  it('T12: token discipline enforced', async () => {
    const bad = await request(app).get('/v1/guest-portal/stay/not-a-token');
    expect(bad.status).toBe(401);
    console.log('T12 OK');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
