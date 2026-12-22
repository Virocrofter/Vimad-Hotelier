/* F8-02 — staff "Guest requests" lens (red-first, PR-B scope).
 * Covers the manifest §2.4 API tests 1-10: staff aggregate list, permission
 * gates (task:read / task:update), canonical dispatch (assign/ack/complete/
 * cancel/notes across concierge/ticket/housekeeping kinds), guest Notification
 * rows on complete/cancel, the public projection (no note bodies leak to the
 * guest list), order read-only 409, and cross-tenant isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const GP = '/v1/guest-portal';
const STAFF = '/v1/guest-requests';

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
  return v.body?.data?.token;
}

const list = (token: string) => request(app).get(`${GP}/stay/${token}/requests`);
const submit = (token: string, body: any) =>
  request(app).post(`${GP}/stay/${token}/requests`).send(body);
const staffGet = (auth: string | null, qs = '') =>
  request(app)
    .get(`${STAFF}${qs}`)
    .set(auth ? { Authorization: `Bearer ${auth}` } : {});
const staffPost = (auth: string | null, kind: string, id: string, action: string, body: any = {}) =>
  request(app)
    .post(`${STAFF}/${kind}/${id}/${action}`)
    .set(auth ? { Authorization: `Bearer ${auth}` } : {})
    .send(body);

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f802-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: {
      tenantId: t,
      name: 'F8B Lens',
      code: `${run}-P`.toUpperCase().slice(-12),
    },
  });
  const rt = await prisma.roomType.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      name: 'RT B',
      code: `${run}RT`.toUpperCase().slice(-10),
    },
  });
  const room = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: 'B101' },
  });
  ctx.prop = prop;
  ctx.room = room;

  const guest = await prisma.guest.create({
    data: { tenantId: t, firstName: 'F8B', lastName: 'Lens' },
  });
  ctx.guest = guest;

  const res = await prisma.reservation.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      guestId: guest.id,
      confirmationNumber: `${run.toUpperCase()}-R1`,
      status: 'checked_in',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 2 * 86400_000),
      nights: 2,
      totalAmount: 2000,
      balance: 2000,
    },
  });
  ctx.r1 = res;
  await prisma.folio.create({ data: { tenantId: t, reservationId: res.id, status: 'open' } });
  await prisma.reservationStay.create({
    data: { reservationId: res.id, roomId: room.id, date: new Date(), rate: 1000 },
  });

  ctx.menuItem = await prisma.menuItem.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      name: 'Lens sandwich',
      category: 'food',
      price: 85,
      availableFrom: '00:00',
      availableTo: '23:59',
      status: 'active',
    },
  });

  ctx.tokR1 = await portalToken(res.confirmationNumber, 'Lens');

  ctx.concierge = await submit(ctx.tokR1, {
    kind: 'concierge',
    type: 'restaurant_booking',
    title: 'Book dinner at 8',
    message: 'Table for two',
    clientMutationId: 'f802-cx-01',
  });
  ctx.ticket = await submit(ctx.tokR1, {
    kind: 'ticket',
    title: 'Shower pressure low',
    message: 'Weak pressure',
    category: 'maintenance',
    priority: 'medium',
    clientMutationId: 'f802-tk-01',
  });
  ctx.hk = await submit(ctx.tokR1, {
    kind: 'service_request',
    type: 'housekeeping',
    title: 'Replace bulbs',
    message: 'Two bulbs out',
    clientMutationId: 'f802-hk-01',
  });
  const order = await request(app)
    .post(`${GP}/commerce/${ctx.tokR1}/order`)
    .send({
      items: [{ menuItemId: ctx.menuItem.id, quantity: 1 }],
      idempotencyKey: `f802-order-${Date.now()}`,
    });
  expect(order.status, JSON.stringify(order.body)).toBe(200);
  ctx.orderId = order.body?.data?.id ?? order.body?.data?.order?.id;

  const { signToken } = await import('../../src/modules/auth/auth.service.js');
  const bcrypt = (await import('bcryptjs')).default;
  const noneRole = await prisma.role.create({
    data: { tenantId: t, name: `f8-noperms-${run}` },
  });
  const restricted = await prisma.user.create({
    data: {
      tenantId: t,
      email: `restricted-${run}@test.com`,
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
  ctx.restrictedId = restricted.id;
  ctx.restrictedToken = signToken({
    userId: restricted.id,
    tenantId: t,
    email: restricted.email,
    role: 'staff',
  });
}, 120_000);

afterAll(async () => {
  if (agent?.tenantId) {
    await prisma.tenant.delete({ where: { id: agent.tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('F8-02 staff guest-requests lens', () => {
  it('1. GET /v1/guest-requests returns 200 with a data array', async () => {
    const res = await staffGet(agent.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  }, 60_000);

  it('2. guest submissions appear as aggregate rows with kind, title and guest join', async () => {
    const res = await staffGet(agent.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = res.body.data;
    const cx = rows.find((r: any) => r.canonicalRef?.id === ctx.concierge.body.data.id);
    expect(cx).toBeTruthy();
    expect(cx.canonicalRef.kind).toBe('concierge');
    expect(cx.title).toBe('Book dinner at 8');
    expect(cx.status).toBe('open');
    expect(`${cx.guest?.firstName ?? ''} ${cx.guest?.lastName ?? ''}`.trim()).toBe('F8B Lens');
    expect(cx.internalNotesCount).toBe(0);
    const kinds = rows.map((r: any) => r.canonicalRef?.kind).sort();
    expect(kinds).toContain('ticket');
    expect(kinds).toContain('service_request');
    expect(kinds).toContain('order');
  }, 60_000);

  it('3. permission gates: no token 401, no-perms staff 403 on list and actions', async () => {
    const noAuth = await staffGet(null);
    expect(noAuth.status).toBe(401);

    const noRead = await staffGet(ctx.restrictedToken);
    expect(noRead.status, JSON.stringify(noRead.body)).toBe(403);

    const noUpdate = await staffPost(
      ctx.restrictedToken,
      'concierge',
      ctx.concierge.body.data.id,
      'assign',
      { assigneeId: agent.userId }
    );
    expect(noUpdate.status).toBe(403);

    const noNotes = await staffPost(
      ctx.restrictedToken,
      'concierge',
      ctx.concierge.body.data.id,
      'notes',
      { body: 'secret' }
    );
    expect(noNotes.status).toBe(403);
  }, 60_000);

  it('4. assign concierge writes the canonical ConciergeItem and an audit row', async () => {
    const res = await staffPost(agent.token, 'concierge', ctx.concierge.body.data.id, 'assign', {
      assigneeId: agent.userId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const item = await prisma.conciergeItem.findFirst({
      where: { tenantId: agent.tenantId, id: ctx.concierge.body.data.id },
    });
    expect(item?.assigneeId).toBe(agent.userId);
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenantId: agent.tenantId,
        action: 'guest_request.assign',
        entityId: ctx.concierge.body.data.id,
      },
    });
    expect(audit).toBeTruthy();
  }, 60_000);

  it('5. ack ticket flips status; complete concierge mints a guest notification', async () => {
    const ack = await staffPost(agent.token, 'ticket', ctx.ticket.body.data.id, 'ack');
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    const ticket = await prisma.ticket.findFirst({
      where: { tenantId: agent.tenantId, id: ctx.ticket.body.data.id },
    });
    expect(ticket?.status).toBe('in_progress');

    const done = await staffPost(agent.token, 'concierge', ctx.concierge.body.data.id, 'complete');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const item = await prisma.conciergeItem.findFirst({
      where: { tenantId: agent.tenantId, id: ctx.concierge.body.data.id },
    });
    expect(item?.status).toBe('done');

    const note = await prisma.notification.findFirst({
      where: {
        tenantId: agent.tenantId,
        guestId: ctx.guest.id,
        type: 'guest_request',
        entityId: ctx.concierge.body.data.id,
      },
    });
    expect(note).toBeTruthy();

    const guestView = await request(app).get(`${GP}/comms/notifications/${ctx.tokR1}`);
    expect(guestView.status).toBe(200);
    const hit = (guestView.body.data?.notifications ?? []).some((n: any) => n.id === note!.id);
    expect(hit).toBe(true);
  }, 60_000);

  it('6. cancel housekeeping claim writes the canonical task and notifies the guest', async () => {
    const res = await staffPost(agent.token, 'service_request', ctx.hk.body.data.id, 'cancel', {
      reason: 'Guest departed',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const hk = await prisma.housekeepingTask.findFirst({
      where: { tenantId: agent.tenantId, id: ctx.hk.body.data.id },
    });
    expect(hk).toBeTruthy();
    expect(['cancelled', 'skipped']).toContain(hk!.status);
    const note = await prisma.notification.findFirst({
      where: {
        tenantId: agent.tenantId,
        guestId: ctx.guest.id,
        type: 'guest_request',
        entityId: ctx.hk.body.data.id,
      },
    });
    expect(note).toBeTruthy();
  }, 60_000);

  it('7. notes persist to GuestRequestNote and NEVER leak into the guest list payload', async () => {
    const res = await staffPost(agent.token, 'concierge', ctx.concierge.body.data.id, 'notes', {
      body: 'staff-only lens secret 7f3a',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const noteRow = await prisma.guestRequestNote.findFirst({
      where: { tenantId: agent.tenantId, canonicalId: ctx.concierge.body.data.id },
    });
    expect(noteRow?.body).toContain('staff-only lens secret');

    const guestList = await list(ctx.tokR1);
    expect(guestList.status).toBe(200);
    expect(JSON.stringify(guestList.body)).not.toContain('staff-only lens secret');
    const staffList = await staffGet(agent.token);
    const row = staffList.body.data.find(
      (r: any) => r.canonicalRef?.id === ctx.concierge.body.data.id
    );
    expect(row.internalNotesCount).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('8. notes on a ticket persist as an internal TicketMessage', async () => {
    const res = await staffPost(agent.token, 'ticket', ctx.ticket.body.data.id, 'notes', {
      body: 'internal tk note 9c1e',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const msg = await prisma.ticketMessage.findFirst({
      where: { ticketId: ctx.ticket.body.data.id, isInternal: true },
    });
    expect(msg?.body).toContain('internal tk note');
  }, 60_000);

  it('9. orders are read-only: complete on an order 409s', async () => {
    expect(ctx.orderId).toBeTruthy();
    const res = await staffPost(agent.token, 'order', ctx.orderId, 'complete');
    expect(res.status).toBe(409);
    expect(res.body.error?.code).toBe('INVALID_ACTION');
  }, 60_000);

  it('10. cross-tenant isolation: other tenant sees no rows and cannot act', async () => {
    const mod: any = await import('../helpers/server.js');
    const other = await mod.registerTestAgent(app);
    const listRes = await staffGet(other.token);
    expect(listRes.status).toBe(200);
    expect(
      listRes.body.data.some((r: any) => r.canonicalRef?.id === ctx.concierge.body.data.id)
    ).toBe(false);
    const act = await staffPost(other.token, 'concierge', ctx.concierge.body.data.id, 'ack');
    expect(act.status).toBe(404);
    await prisma.tenant.delete({ where: { id: other.tenantId } }).catch(() => {});
  }, 60_000);
});
