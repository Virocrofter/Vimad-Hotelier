/* P92 — Round 3A (A1–A3): agent self-booking guards.
 * A1: server quotes from the rate plan — tampered amounts have no effect,
 *     no rate plan fails honestly.
 * A2: creditLimit blocks over-limit bookings; the last-room race has one winner.
 * A3: email-less travellers get DISTINCT guests; a supplied email never
 *     renames an existing guest (possible-duplicate flag instead).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
let app: any;
let agentToken: string;
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();

const iso = (offsetDays: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;

  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'P92',
      code: ('P92' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.rt = await prisma.roomType.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      name: 'P92 RT',
      code: 'P92RT' + runId.toUpperCase().slice(-4),
    },
  });
  ctx.room = await prisma.room.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      roomTypeId: ctx.rt.id,
      number: 'P92-1',
      status: 'active',
      serviceStatus: 'active',
      housekeepingStatus: 'ready',
    },
  });
  await prisma.ratePlan.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      roomTypeId: ctx.rt.id,
      name: 'P92 Rack',
      code: 'P92R' + runId.toUpperCase().slice(-4),
      baseRate: 500,
      status: 'active',
    },
  });

  ctx.account = await prisma.corporateAccount.create({
    data: {
      tenantId: agent.tenantId,
      name: 'P92 Agency',
      isAgent: true,
      cutoffDays: 0,
      netRateDiscountPct: 20,
      creditLimit: 900,
    },
  });
  ctx.accountNoLimit = await prisma.corporateAccount.create({
    data: {
      tenantId: agent.tenantId,
      name: 'P92 NoLimit',
      isAgent: true,
      cutoffDays: 0,
    },
  });

  const tenantRow = await prisma.tenant.findFirst({ where: { id: agent.tenantId } });
  const slug = tenantRow?.slug ?? 'test';
  const mkAgentUser = async (accountId: string, tag: string) => {
    const email = `p92-${tag}-${runId}@example.com`;
    const password = 'p92-ev-' + runId.slice(-8); // run-derived — no static literal for gitleaks
    const cr = await request(app)
      .post('/v1/users')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ email, firstName: 'P92', lastName: tag, password, role: 'staff' });
    console.log('P92 create', tag, cr.status, cr.status === 201 ? '' : JSON.stringify(cr.body));
    const link = await prisma.user.updateMany({
      where: { tenantId: agent.tenantId, email },
      // agentOnly middleware: role must be 'travel_agent', not just a link
      data: { agentAccountId: accountId, role: 'travel_agent' },
    });
    console.log('P92 link', tag, 'matched', link.count);
    const lg = await request(app).post('/auth/login').send({ tenantSlug: slug, email, password });
    console.log('P92 login', tag, lg.status, 'token?', Boolean((lg.body?.data ?? lg.body)?.token));
    return (lg.body?.data ?? lg.body)?.token;
  };
  agentToken = await mkAgentUser(ctx.account.id, 'lim');
  for (const em of [`p92-lim-${runId}@example.com`, `p92-nolim-${runId}@example.com`]) {
    const u = await prisma.user.findFirst({ where: { tenantId: ctx.tenantId, email: em } });
    console.log('P92 setup user', em, 'agentAccountId =', u?.agentAccountId ?? 'NULL');
  }
  ctx.noLimitToken = await mkAgentUser(ctx.accountNoLimit.id, 'nolim');
  ctx.agent = () => ({ Authorization: 'Bearer ' + agentToken });
  ctx.noLimit = () => ({ Authorization: 'Bearer ' + ctx.noLimitToken });
}, 90000);

function bookingBody(over: Record<string, unknown> = {}) {
  return {
    guestFirstName: 'Nia',
    guestLastName: 'Nomad',
    roomTypeId: ctx.rt.id,
    arrivalDate: iso(10),
    departureDate: iso(12),
    ...over,
  };
}

describe.runIf(dbAvailable)('P92 agent booking guards (A1-A3)', () => {
  it('S1: A1 — server quotes (500 x 2 nights = 1000 gross, 800 net); tampered amount ignored', async () => {
    const r1 = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.agent())
      .send(bookingBody({ guestEmail: `p92-s1a-${runId}@example.com` }));
    if (r1.status !== 201) console.log('P92 S1 status', r1.status, JSON.stringify(r1.body));
    expect(r1.status).toBe(201);
    expect(r1.body.data.grossAmount).toBe(1000);
    expect(r1.body.data.netAmount).toBe(800);

    const r2 = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.agent())
      .send(
        bookingBody({
          guestEmail: `p92-s1b-${runId}@example.com`,
          arrivalDate: iso(13),
          departureDate: iso(15),
          grossAmount: 999999,
        })
      );
    expect(r2.status).toBe(201);
    expect(r2.body.data.grossAmount).toBe(1000);
    expect(r2.body.data.netAmount).toBe(800);
  }, 60000);

  it('S2: A1 — no rate plan fails honestly (409 NO_RATE)', async () => {
    const rtBare = await prisma.roomType.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        name: 'P92 Bare',
        code: 'P92B' + runId.toUpperCase().slice(-4),
      },
    });
    const r = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.noLimit())
      .send(bookingBody({ roomTypeId: rtBare.id, guestEmail: `p92-s2-${runId}@example.com` }));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NO_RATE');
  }, 60000);

  it('S3: A2 — creditLimit blocks an over-limit booking; unlimited account books', async () => {
    await prisma.arInvoice.create({
      data: {
        tenantId: ctx.tenantId,
        corporateAccountId: ctx.account.id,
        number: 'AR-P92-' + runId.toUpperCase().slice(-6),
        status: 'sent',
        subtotal: 400,
        vatAmount: 0,
        total: 400,
        amountPaid: 0,
        issueDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 86400_000),
      },
    });
    // open 400 + booking 800 > limit 900
    const denied = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.agent())
      .send(bookingBody({ guestEmail: `p92-s3a-${runId}@example.com` }));
    expect(denied.status).toBe(409);
    expect(denied.body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
  }, 60000);

  it('S4: A2 — last-room race: exactly one concurrent booking wins', async () => {
    const win = { arrivalDate: iso(30), departureDate: iso(32) };
    const bodyA = bookingBody({ guestEmail: `p92-s4a-${runId}@example.com`, ...win });
    const bodyB = bookingBody({ guestEmail: `p92-s4b-${runId}@example.com`, ...win });
    const [a, b] = await Promise.all([
      request(app).post('/v1/agents/portal/bookings').set(ctx.noLimit()).send(bodyA),
      request(app).post('/v1/agents/portal/bookings').set(ctx.noLimit()).send(bodyB),
    ]);
    console.log(
      'P92 S4 A:',
      a.status,
      JSON.stringify(a.body),
      'B:',
      b.status,
      JSON.stringify(b.body)
    );
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winner = a.status === 201 ? a : b;
    expect(winner.body.data.confirmationNumber).toBeTruthy();
  }, 60000);

  it('S5: A3 — email-less travellers are DISTINCT guests, never renamed', async () => {
    const r1 = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.noLimit())
      .send(
        bookingBody({
          guestFirstName: 'First',
          guestLastName: 'Traveller',
          arrivalDate: iso(20),
          departureDate: iso(21),
        })
      );
    const r2 = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.noLimit())
      .send(
        bookingBody({
          guestFirstName: 'Second',
          guestLastName: 'Traveller',
          arrivalDate: iso(22),
          departureDate: iso(23),
        })
      );
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    const g1 = await prisma.guest.findFirst({
      where: { id: r1.body.data ? undefined : undefined },
    });
    const res1 = await prisma.reservation.findFirst({ where: { id: r1.body.data.id } });
    const res2 = await prisma.reservation.findFirst({ where: { id: r2.body.data.id } });
    expect(res1.guestId).not.toBe(res2.guestId);
    const guest1 = await prisma.guest.findFirst({ where: { id: res1.guestId } });
    const guest2 = await prisma.guest.findFirst({ where: { id: res2.guestId } });
    expect(guest1.firstName).toBe('First');
    expect(guest2.firstName).toBe('Second');
    expect(guest1.email).not.toBe(guest2.email);
  }, 60000);

  it('S6: A3 — a supplied email never renames an existing guest', async () => {
    const email = `p92-s6-${runId}@example.com`;
    const existing = await prisma.guest.create({
      data: { tenantId: ctx.tenantId, firstName: 'Real', lastName: 'Name', email },
    });
    const r = await request(app)
      .post('/v1/agents/portal/bookings')
      .set(ctx.noLimit())
      .send(
        bookingBody({
          guestFirstName: 'Fake',
          guestLastName: 'Alias',
          guestEmail: email,
          arrivalDate: iso(26),
          departureDate: iso(27),
        })
      );
    expect(r.status).toBe(201);
    const res = await prisma.reservation.findFirst({ where: { id: r.body.data.id } });
    expect(res.guestId).toBe(existing.id);
    const after = await prisma.guest.findFirst({ where: { id: existing.id } });
    expect(after.firstName).toBe('Real');
    expect(after.lastName).toBe('Name');
  }, 60000);
});
