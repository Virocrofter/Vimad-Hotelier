/* F7-04 — in-stay services (red-first).
 * C-1 flight endpoints tenant-scoped · C-2 scoped projection richness
 * (concierge scheduledAt/tripStatus/flight, order items) in the F8-01 list ·
 * C-3 phase gating (in_house only; concierge pickup rule in pre_arrival;
 * departure/cancelled/no_show rejected with 409 PHASE_BLOCKED {phase, reason}).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const GP = '/v1/guest-portal';
const CONCIERGE = '/v1/concierge';

let app: any;
let agent: any;
let agent2: any;
const ctx: Record<string, any> = {};

const H = (t: string) => ({ Authorization: `Bearer ${t}` });

async function portalToken(reservationId: string, tenantId: string): Promise<string> {
  const jwt = (await import('jsonwebtoken')).default;
  let secret = process.env.JWT_SECRET;
  if (!secret) {
    const fs = await import('fs');
    secret = fs.readFileSync('.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  }
  if (!secret) throw new Error('JWT_SECRET missing');
  return jwt.sign(
    { reservationId, tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' },
    secret
  );
}

async function mkReservation(
  tenantId: string,
  propertyId: string,
  guestId: string,
  conf: string,
  status: string,
  arrival: Date,
  departure: Date,
  nights: number
) {
  return prisma.reservation.create({
    data: {
      tenantId,
      propertyId,
      guestId,
      confirmationNumber: conf,
      status,
      arrivalDate: arrival,
      departureDate: departure,
      nights,
      totalAmount: 300,
      balance: 300,
    },
  });
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  agent2 = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f704-${Date.now().toString(36)}`;

  // Business date pinned so deriveStayPhase phases are deterministic.
  const bd = new Date('2027-07-10T00:00:00.000Z');
  const prop = await prisma.property.create({
    data: {
      tenantId: t,
      name: 'F7-04 Hotel',
      code: `${run}P`.toUpperCase().slice(-12),
      currentBusinessDate: bd,
      timezone: 'Africa/Johannesburg',
    },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t, propertyId: prop.id, name: 'F704 RT', code: `${run}RT`.toUpperCase().slice(-10) },
  });
  const room = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: 'F7041' },
  });
  const guest = await prisma.guest.create({ data: { tenantId: t, firstName: 'F7', lastName: 'Four' } });
  const d = (n: number) => new Date(bd.getTime() + n * 86400_000);

  const resInHouse = await mkReservation(t, prop.id, guest.id, `${run}-IH`.toUpperCase(), 'checked_in', d(-1), d(2), 3);
  const resPre = await mkReservation(t, prop.id, guest.id, `${run}-PRE`.toUpperCase(), 'confirmed', d(1), d(3), 2);
  const resDep = await mkReservation(t, prop.id, guest.id, `${run}-DEP`.toUpperCase(), 'checked_in', d(-2), d(0), 2);
  const resCan = await mkReservation(t, prop.id, guest.id, `${run}-CAN`.toUpperCase(), 'cancelled', d(1), d(3), 2);
  const resNs = await mkReservation(t, prop.id, guest.id, `${run}-NS`.toUpperCase(), 'no_show', d(1), d(3), 2);
  await prisma.reservationStay.create({
    data: { reservationId: resInHouse.id, roomId: room.id, date: d(0), rate: 100 },
  });
  await prisma.folio.create({
    data: { tenantId: t, reservationId: resInHouse.id, status: 'open', balance: 300 },
  });

  const menuItem = await prisma.menuItem.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      name: 'F704 sandwich',
      category: 'food',
      price: 85,
      availableFrom: '00:00',
      availableTo: '23:59',
      status: 'active',
    },
  });

  ctx.t = t;
  ctx.prop = prop;
  ctx.bd = bd;
  ctx.guest = guest;
  ctx.resInHouse = resInHouse;
  ctx.resPre = resPre;
  ctx.resDep = resDep;
  ctx.resCan = resCan;
  ctx.resNs = resNs;
  ctx.menuItem = menuItem;
  ctx.tokens = {
    inHouse: await portalToken(resInHouse.id, t),
    pre: await portalToken(resPre.id, t),
    dep: await portalToken(resDep.id, t),
    can: await portalToken(resCan.id, t),
    ns: await portalToken(resNs.id, t),
  };
}, 120_000);

afterAll(async () => {
  for (const tenantId of [agent?.tenantId, agent2?.tenantId]) {
    if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('C-1 — flight endpoints are tenant-scoped', () => {
  it('1. cross-tenant reads return 404/not_found; same-tenant reads work', async () => {
    const item = await prisma.conciergeItem.create({
      data: {
        tenantId: ctx.t,
        propertyId: ctx.prop.id,
        reservationId: ctx.resInHouse.id,
        guestId: ctx.guest.id,
        type: 'airport_pickup',
        title: 'Airport pickup',
        status: 'open',
        scheduledAt: new Date(ctx.bd.getTime() + 3600_000),
        flightNumber: 'FA100',
        tripStatus: 'on_time',
      },
    });
    ctx.flightItem = item;

    const own = await request(app)
      .get(`${CONCIERGE}/flights/status/${item.id}`)
      .set(H(agent.token));
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.data.flightNumber).toBe('FA100');

    const foreign = await request(app)
      .get(`${CONCIERGE}/flights/status/${item.id}`)
      .set(H(agent2.token));
    expect(foreign.status).toBe(404);

    // Scoped adjustment reports not_found without leaking (soft null, not a
    // cross-tenant write).
    const foreignSim = await request(app)
      .post(`${CONCIERGE}/flights/simulate`)
      .set(H(agent2.token))
      .send({ itemId: item.id, status: 'delayed', delayMinutes: 30 });
    expect(foreignSim.status, JSON.stringify(foreignSim.body)).toBe(200);
    expect(foreignSim.body?.data?.adjusted).toBe(false);
    expect(foreignSim.body?.data?.reason).toBe('not_found');
    const untouched = await prisma.conciergeItem.findUnique({ where: { id: item.id } });
    expect(untouched?.scheduledAt?.getTime()).toBe(item.scheduledAt.getTime());
  }, 60_000);
});

describe('C-2 — scoped projection carries trip/flight metadata and order items', () => {
  it('2. the F8-01 list projects concierge trip fields and order lines', async () => {
    // Concierge item with flight metadata already seeded in C-1.
    const order = await request(app)
      .post(`${GP}/commerce/${ctx.tokens.inHouse}/order`)
      .send({ items: [{ menuItemId: ctx.menuItem.id, quantity: 2 }], idempotencyKey: `f704-o2-${Date.now()}` });
    expect(order.status, JSON.stringify(order.body)).toBe(200);
    ctx.orderId = order.body?.data?.id ?? order.body?.data?.order?.id;

    const list = await request(app).get(`${GP}/stay/${ctx.tokens.inHouse}/requests`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const rows = list.body.data ?? [];

    const cx = rows.find((r: any) => r.kind === 'concierge' && r.id === ctx.flightItem.id);
    expect(cx).toBeTruthy();
    expect(cx.scheduledAt).toBeTruthy();
    expect(cx.tripStatus).toBe('on_time');
    expect(cx.flightNumber).toBe('FA100');

    const ord = rows.find((r: any) => r.kind === 'order' && r.id === ctx.orderId);
    expect(ord).toBeTruthy();
    expect(Array.isArray(ord.items)).toBe(true);
    expect(ord.items).toHaveLength(1);
    expect(Number(ord.items[0].unitPrice)).toBe(85);
    expect(ord.items[0].quantity).toBe(2);
  }, 60_000);

  it('3. the list is scoped to the token reservation', async () => {
    const list = await request(app).get(`${GP}/stay/${ctx.tokens.pre}/requests`);
    expect(list.status).toBe(200);
    const rows = list.body.data ?? [];
    expect(rows.some((r: any) => r.id === ctx.flightItem.id)).toBe(false);
    expect(rows.some((r: any) => r.id === ctx.orderId)).toBe(false);
  }, 60_000);
});

describe('C-3 — phase gating on request/order creation', () => {
  it('4. in_house creation succeeds (concierge request)', async () => {
    const r = await request(app)
      .post(`${GP}/stay/${ctx.tokens.inHouse}/requests`)
      .send({ kind: 'concierge', type: 'restaurant_booking', title: 'Book dinner at 8' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }, 60_000);

  it('5. pre_arrival blocks non-pickup requests with 409 PHASE_BLOCKED {phase, reason}', async () => {
    const r = await request(app)
      .post(`${GP}/stay/${ctx.tokens.pre}/requests`)
      .send({ kind: 'concierge', type: 'restaurant_booking', title: 'Book dinner' });
    expect(r.status).toBe(409);
    expect(r.body?.error?.code).toBe('PHASE_BLOCKED');
    expect(r.body?.error?.details?.phase).toBe('pre_arrival');
    expect(r.body?.error?.details?.reason).toBeTruthy();
  }, 60_000);

  it('6. pre_arrival ALLOWS concierge pickup-type requests (the one rule)', async () => {
    const r = await request(app)
      .post(`${GP}/stay/${ctx.tokens.pre}/requests`)
      .send({ kind: 'concierge', type: 'airport_pickup', title: 'Arrival pickup', message: 'Landing 14:00' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }, 60_000);

  it('7. departure, cancelled and no_show reject creation', async () => {
    const dep = await request(app)
      .post(`${GP}/stay/${ctx.tokens.dep}/requests`)
      .send({ kind: 'concierge', type: 'restaurant_booking', title: 'Too late' });
    expect(dep.status).toBe(409);
    expect(dep.body?.error?.details?.phase).toBe('departure');

    const can = await request(app)
      .post(`${GP}/stay/${ctx.tokens.can}/requests`)
      .send({ kind: 'concierge', type: 'restaurant_booking', title: 'Cancelled stay' });
    expect(can.status).toBe(409);

    const ns = await request(app)
      .post(`${GP}/stay/${ctx.tokens.ns}/requests`)
      .send({ kind: 'concierge', type: 'restaurant_booking', title: 'No-show stay' });
    expect(ns.status).toBe(409);
  }, 60_000);

  it('8. commerce orders are phase-gated too', async () => {
    const blocked = await request(app)
      .post(`${GP}/commerce/${ctx.tokens.pre}/order`)
      .send({ items: [{ menuItemId: ctx.menuItem.id, quantity: 1 }], idempotencyKey: `f704-ob-${Date.now()}` });
    expect(blocked.status).toBe(409);
    expect(blocked.body?.error?.code).toBe('PHASE_BLOCKED');

    const allowed = await request(app)
      .post(`${GP}/commerce/${ctx.tokens.inHouse}/order`)
      .send({ items: [{ menuItemId: ctx.menuItem.id, quantity: 1 }], idempotencyKey: `f704-oa-${Date.now()}` });
    expect(allowed.status).toBe(200);
  }, 60_000);
});
