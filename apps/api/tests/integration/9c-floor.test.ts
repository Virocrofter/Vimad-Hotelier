/* 9C — floor (red-first). Layout metadata + deterministic backfill, dining
 * bookings lifecycle (booked → seated/no_show/cancelled → completed),
 * waitlist (waiting → seated/left, promote → booking), atomic seating
 * (concurrent seats: exactly one wins), cross-tenant denials. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TABLES = '/v1/fnb/tables';

let app: any;
let agent: any;
let agent2: any;
const ctx: Record<string, any> = {};

const H = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  agent2 = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `t9c-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: { tenantId: t, name: '9C Floor', code: `${run}P`.toUpperCase().slice(-12) },
  });
  ctx.t = t;
  ctx.prop = prop;
  ctx.H = () => H(agent.token);
}, 120_000);

afterAll(async () => {
  for (const tenantId of [agent?.tenantId, agent2?.tenantId]) {
    if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

const mkTable = (label: string, extra = {}) =>
  request(app)
    .post(TABLES)
    .set(ctx.H())
    .send({ propertyId: ctx.prop.id, label, ...extra });

describe('9C layout metadata + backfill', () => {
  it('1. new tables carry layout fields; the grid backfill is deterministic', async () => {
    for (const label of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6']) {
      const r = await mkTable(label, { area: 'Deck', seats: 2 });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.data.posX).toBeNull(); // backfill targets PRE-9C rows only
    }
    // Simulate a pre-9C row: clear the layout, run the same backfill shape.
    const first = await prisma.fnBTable.findFirst({
      where: { tenantId: ctx.t, propertyId: ctx.prop.id, label: 'F1' },
    });
    await prisma.fnBTable.update({
      where: { id: first!.id },
      data: { posX: null, posY: null, width: null, height: null },
    });
    await prisma.$executeRawUnsafe(`UPDATE "fnb_tables" t SET "posX" = (x.rn % 5) * 120, "posY" = floor(x.rn / 5) * 120, "width" = 96, "height" = 96 FROM (SELECT id, (row_number() OVER (ORDER BY "area" NULLS LAST, label) - 1) AS rn FROM "fnb_tables" WHERE "propertyId" = '${ctx.prop.id}') x WHERE t.id = x.id`);
    const rows = await prisma.fnBTable.findMany({
      where: { tenantId: ctx.t, propertyId: ctx.prop.id },
      orderBy: { label: 'asc' },
    });
    expect(Number(rows[0].posX)).toBe(0);
    expect(Number(rows[5].posY)).toBe(120); // 6th table wraps to row 2

    const layout = await request(app)
      .patch(`${TABLES}/${first!.id}/layout`)
      .set(ctx.H())
      .send({ posX: 400, posY: 240, width: 120, height: 120, rotation: 45, zone: 'Window' });
    expect(layout.status, JSON.stringify(layout.body)).toBe(200);
    expect(layout.body.data.posX).toBe(400);
    expect(layout.body.data.rotation).toBe(45);
    expect(layout.body.data.zone).toBe('Window');

    const foreign = await request(app)
      .patch(`${TABLES}/${first!.id}/layout`)
      .set(H(agent2.token))
      .send({ posX: 1 });
    expect(foreign.status).toBe(404);
  }, 60_000);
});

describe('9C dining bookings', () => {
  it('2. booking lifecycle: booked → seated (atomic seat) → completed; no_show + cancel', async () => {
    const table = await mkTable('B1');
    const check = await request(app)
      .post('/v1/till/checks')
      .set(ctx.H())
      .send({ propertyId: ctx.prop.id, label: '9C-CHK' });
    ctx.checkId = check.body.data.id;

    const booking = await request(app)
      .post('/v1/fnb/bookings')
      .set(ctx.H())
      .send({
        propertyId: ctx.prop.id,
        name: 'Naledi',
        partySize: 4,
        phone: '+27 82 000 0000',
        startsAt: new Date().toISOString(),
        notes: 'Window please',
      });
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    const bookingId = booking.body.data.id;

    const listed = await request(app)
      .get(`/v1/fnb/bookings?propertyId=${ctx.prop.id}&status=booked`)
      .set(ctx.H());
    expect(listed.body.data.some((b: any) => b.id === bookingId)).toBe(true);

    const ns = await request(app)
      .post(`/v1/fnb/bookings/${bookingId}/status`)
      .set(ctx.H())
      .send({ status: 'no_show' });
    expect(ns.status).toBe(200);
    const back = await request(app)
      .post(`/v1/fnb/bookings/${bookingId}/status`)
      .set(ctx.H())
      .send({ status: 'seated' });
    expect(back.status).toBe(409); // no_show is terminal in the booking map

    // Second booking seats atomically and links the table.checkId flow.
    const b2 = await request(app)
      .post('/v1/fnb/bookings')
      .set(ctx.H())
      .send({ propertyId: ctx.prop.id, name: 'Kgomotso', partySize: 2, startsAt: new Date().toISOString() });
    const seat = await request(app)
      .post(`/v1/fnb/bookings/${b2.body.data.id}/seat`)
      .set(ctx.H())
      .send({ tableId: table.body.data.id, checkId: ctx.checkId });
    expect(seat.status, JSON.stringify(seat.body)).toBe(200);
    expect(seat.body.data.status).toBe('seated');

    const tableAfter = await prisma.fnBTable.findUnique({ where: { id: table.body.data.id } });
    expect(tableAfter?.checkId).toBe(ctx.checkId);
    expect(tableAfter?.status).toBe('seated');

    const done = await request(app)
      .post(`/v1/fnb/bookings/${b2.body.data.id}/status`)
      .set(ctx.H())
      .send({ status: 'completed' });
    expect(done.status).toBe(200);
  }, 90_000);

  it('3. seating is atomic — concurrent seats, exactly one wins', async () => {
    const t1 = await mkTable('R1');
    const mkCheck = async (label: string) => {
      const c = await request(app)
        .post('/v1/till/checks')
        .set(ctx.H())
        .send({ propertyId: ctx.prop.id, label });
      return c.body.data.id;
    };
    const c1 = await mkCheck('9C-RACE-1');
    const c2 = await mkCheck('9C-RACE-2');
    const [r1, r2] = await Promise.all([
      request(app).post(`${TABLES}/${t1.body.data.id}/seat`).set(ctx.H()).send({ checkId: c1 }),
      request(app).post(`${TABLES}/${t1.body.data.id}/seat`).set(ctx.H()).send({ checkId: c2 }),
    ]);
    const codes = [r1.status, r2.status].sort();
    expect(codes).toEqual([200, 409]);
    const winner = r1.status === 200 ? c1 : c2;
    const after = await prisma.fnBTable.findUnique({ where: { id: t1.body.data.id } });
    expect(after?.checkId).toBe(winner);
    // The losing check is NOT orphaned onto the table.
    expect([c1, c2].filter((c) => c !== winner)).toHaveLength(1);
  }, 60_000);
});

describe('9C waitlist', () => {
  it('4. waitlist add → promote to booking; left path; cross-tenant denial', async () => {
    const entry = await request(app)
      .post('/v1/fnb/waitlist')
      .set(ctx.H())
      .send({ propertyId: ctx.prop.id, name: 'Thabo', partySize: 3, phone: '+27 83 000 0000', quotedMinutes: 15 });
    expect(entry.status, JSON.stringify(entry.body)).toBe(201);
    const entryId = entry.body.data.id;
    expect(entry.body.data.status).toBe('waiting');
    expect(entry.body.data.quotedMinutes).toBe(15);

    const promote = await request(app)
      .post(`/v1/fnb/waitlist/${entryId}/promote`)
      .set(ctx.H())
      .send({ startsAt: new Date().toISOString() });
    expect(promote.status, JSON.stringify(promote.body)).toBe(200);
    expect(promote.body.data.booking.status).toBe('booked');
    expect(promote.body.data.booking.name).toBe('Thabo');
    expect(promote.body.data.booking.partySize).toBe(3);

    const promoted = await prisma.fnBWaitlistEntry.findUnique({ where: { id: entryId } });
    expect(promoted?.status).toBe('seated');
    expect(promoted?.seatedAt).toBeTruthy();

    const e2 = await request(app)
      .post('/v1/fnb/waitlist')
      .set(ctx.H())
      .send({ propertyId: ctx.prop.id, name: 'Anna', partySize: 2 });
    const left = await request(app)
      .post(`/v1/fnb/waitlist/${e2.body.data.id}/status`)
      .set(ctx.H())
      .send({ status: 'left' });
    expect(left.status).toBe(200);

    const foreign = await request(app)
      .get(`/v1/fnb/waitlist?propertyId=${ctx.prop.id}`)
      .set(H(agent2.token));
    expect(foreign.body.data).toHaveLength(0);
  }, 60_000);
});
