/* F8-01 — guest request parity (red-first, PR-A scope).
 * Acceptance covered here: durable unified list (submit → reload sees it),
 * duplicate retry, cross-stay and cross-property denial, canonical-record
 * mapping (HousekeepingTask / ConciergeItem / Ticket / GuestOrder), and the
 * deleted notes-append fallback. Public-projection and permission tests land
 * with PR-B (staff actions) per manifest L6.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const GP = '/v1/guest-portal';

let app: any;
let agent: any;
const ctx: Record<string, any> = {};

async function portalToken(confirmationNumber: string, lastName: string): Promise<string> {
  const ch = await request(app).post(`${GP}/challenge`).send({ confirmationNumber, lastName });
  expect(ch.status, JSON.stringify(ch.body)).toBe(200);
  const code = ch.body?.data?.devCode;
  expect(code).toBeTruthy();
  const v = await request(app).post(`${GP}/verify`).send({
    confirmationNumber,
    lastName,
    challengeId: ch.body.data.challengeId,
    code,
  });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  const token = v.body?.data?.token;
  expect(token).toBeTruthy();
  return token;
}

const list = (token: string) => request(app).get(`${GP}/stay/${token}/requests`);
const submit = (token: string, body: any) =>
  request(app).post(`${GP}/stay/${token}/requests`).send(body);

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f801-${Date.now().toString(36)}`;

  const mkProperty = async (suffix: string) => {
    const prop = await prisma.property.create({
      data: {
        tenantId: t,
        name: `F8 ${suffix}`,
        code: `${run}-${suffix}`.toUpperCase().slice(-12),
      },
    });
    const rt = await prisma.roomType.create({
      data: {
        tenantId: t,
        propertyId: prop.id,
        name: `RT ${suffix}`,
        code: `${suffix}${run}`.toUpperCase().slice(-10),
      },
    });
    const room = await prisma.room.create({
      data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: `${suffix}101` },
    });
    return { prop, rt, room };
  };

  const p1 = await mkProperty('a');
  const p2 = await mkProperty('b');
  ctx.p1 = p1.prop;
  ctx.room1 = p1.room;
  ctx.p2 = p2.prop;

  const guest = await prisma.guest.create({
    data: { tenantId: t, firstName: 'F8', lastName: 'Stay' },
  });
  ctx.guest = guest;

  const mkReservation = async (propId: string, conf: string) => {
    const res = await prisma.reservation.create({
      data: {
        tenantId: t,
        propertyId: propId,
        guestId: guest.id,
        confirmationNumber: conf,
        status: 'checked_in',
        arrivalDate: new Date(),
        departureDate: new Date(Date.now() + 2 * 86400_000),
        nights: 2,
        totalAmount: 2000,
        balance: 2000,
      },
    });
    await prisma.folio.create({
      data: { tenantId: t, reservationId: res.id, status: 'open' },
    });
    return res;
  };

  ctx.r1 = await mkReservation(p1.prop.id, `${run.toUpperCase()}-R1`);
  ctx.r2 = await mkReservation(p2.prop.id, `${run.toUpperCase()}-R2`);
  ctx.r3 = await mkReservation(p1.prop.id, `${run.toUpperCase()}-R3`);

  await prisma.reservationStay.create({
    data: { reservationId: ctx.r1.id, roomId: p1.room.id, date: new Date(), rate: 1000 },
  });
  await prisma.reservationStay.create({
    data: { reservationId: ctx.r3.id, roomId: p1.room.id, date: new Date(), rate: 1000 },
  });

  ctx.menuItem = await prisma.menuItem.create({
    data: {
      tenantId: t,
      propertyId: p1.prop.id,
      name: 'Club sandwich',
      category: 'food',
      price: 85,
      availableFrom: '00:00',
      availableTo: '23:59',
      status: 'active',
    },
  });

  ctx.tokR1 = await portalToken(ctx.r1.confirmationNumber, 'Stay');
  ctx.tokR2 = await portalToken(ctx.r2.confirmationNumber, 'Stay');
  ctx.tokR3 = await portalToken(ctx.r3.confirmationNumber, 'Stay');

  const notesR1 = await prisma.reservation.findUnique({ where: { id: ctx.r1.id } });
  ctx.notesBefore = notesR1?.notes ?? null;
}, 120_000);

afterAll(async () => {
  if (agent?.tenantId) {
    await prisma.tenant.delete({ where: { id: agent.tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('F8-01 unified guest requests', () => {
  it('empty list for a fresh stay token returns 200 []', async () => {
    const res = await list(ctx.tokR3);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data).toHaveLength(0);
  }, 60_000);

  it('submit housekeeping service_request is durable and lands on HousekeepingTask', async () => {
    const created = await submit(ctx.tokR1, {
      kind: 'service_request',
      type: 'housekeeping',
      title: 'Extra towels',
      message: 'Please bring extra towels',
      clientMutationId: 'hk-00001',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.id).toBeTruthy();

    const l1 = await list(ctx.tokR1);
    expect(l1.status).toBe(200);
    const match1 = l1.body.data.filter((i: any) => i.id === created.body.data.id);
    expect(match1).toHaveLength(1);
    const l2 = await list(ctx.tokR1);
    const match2 = l2.body.data.filter((i: any) => i.id === created.body.data.id);
    expect(match2).toHaveLength(1);
    expect(match2[0].status).toBe(match1[0].status);

    const hk = await prisma.housekeepingTask.findFirst({
      where: { tenantId: agent.tenantId, notes: { contains: 'Extra towels' } },
    });
    expect(hk).toBeTruthy();
    expect(hk!.roomId).toBe(ctx.room1.id);
  }, 60_000);

  it('concierge-type service_request lands on ConciergeItem and never touches reservation.notes', async () => {
    const created = await submit(ctx.tokR1, {
      kind: 'service_request',
      type: 'concierge',
      title: 'Late checkout ask',
      message: 'Any chance of a 1pm checkout?',
      clientMutationId: 'cx-00001',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const item = await prisma.conciergeItem.findFirst({
      where: { tenantId: agent.tenantId, title: 'Late checkout ask' },
    });
    expect(item).toBeTruthy();
    expect(item!.source).toBe('guest_portal');
    expect(item!.reservationId).toBe(ctx.r1.id);

    const after = await prisma.reservation.findUnique({ where: { id: ctx.r1.id } });
    expect(after?.notes ?? null).toBe(ctx.notesBefore);
  }, 60_000);

  it('ticket submit creates a guest_portal Ticket linked to the stay', async () => {
    const created = await submit(ctx.tokR1, {
      kind: 'ticket',
      title: 'AC is noisy',
      message: 'The AC unit rattles at night',
      category: 'maintenance',
      priority: 'high',
      clientMutationId: 'tk-00001',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const ticket = await prisma.ticket.findFirst({
      where: { tenantId: agent.tenantId, subject: 'AC is noisy' },
    });
    expect(ticket).toBeTruthy();
    expect(ticket!.source).toBe('guest_portal');
    expect(ticket!.reservationId).toBe(ctx.r1.id);
    expect(ticket!.priority).toBe('high');
  }, 60_000);

  it('orders placed via commerce appear in the unified list as kind order', async () => {
    const order = await request(app)
      .post(`${GP}/commerce/${ctx.tokR1}/order`)
      .send({
        items: [{ menuItemId: ctx.menuItem.id, quantity: 1 }],
        idempotencyKey: `f801-order-${Date.now()}`,
      });
    expect(order.status, JSON.stringify(order.body)).toBe(200);

    const res = await list(ctx.tokR1);
    expect(res.status).toBe(200);
    const kinds = res.body.data.map((i: any) => i.kind);
    expect(kinds).toContain('order');
  }, 60_000);

  it('cross-stay denial: stay B of the same guest cannot see stay A requests', async () => {
    const res = await list(ctx.tokR3);
    expect(res.status).toBe(200);
    const items: any[] = res.body.data;
    const fromR1 = await prisma.conciergeItem.findFirst({
      where: { tenantId: agent.tenantId, title: 'Late checkout ask' },
    });
    expect(items.some((i) => i.id === fromR1!.id)).toBe(false);
    const hk = await prisma.housekeepingTask.findFirst({
      where: { tenantId: agent.tenantId, notes: { contains: 'Extra towels' } },
    });
    expect(items.some((i) => i.id === hk!.id)).toBe(false);
  }, 60_000);

  it('cross-property denial: the other property stay sees nothing of this stay', async () => {
    const res = await list(ctx.tokR2);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  }, 60_000);

  it('duplicate retry with the same clientMutationId returns one record', async () => {
    const body = {
      kind: 'concierge',
      type: 'special_request',
      title: 'Duplicate me',
      clientMutationId: 'dup-00001',
    };
    const a = await submit(ctx.tokR1, body);
    const b = await submit(ctx.tokR1, body);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(a.body.data.id).toBe(b.body.data.id);

    const res = await list(ctx.tokR1);
    const dups = res.body.data.filter((i: any) => i.title === 'Duplicate me');
    expect(dups).toHaveLength(1);
  }, 60_000);

  it('rejects an unknown kind and a missing title', async () => {
    const bad = await submit(ctx.tokR1, { kind: 'telepathy', title: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.error?.code).toBe('VALIDATION_ERROR');

    const noTitle = await submit(ctx.tokR1, { kind: 'ticket', message: 'no title' });
    expect(noTitle.status).toBe(400);
  }, 60_000);
});
