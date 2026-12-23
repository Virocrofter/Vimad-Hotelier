/* 9A — waiter till: splits (per-seat + equal-share), manager-PIN approvals
 * (discount/reopen/transfer, hashed PINs, audit rows), and the complete
 * guest-card endpoint (explicit folio, F7-01 phase rule, charge through the
 * F9-01-normalised path, minor-only responses). Red-first.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TILL = '/v1/till';

let app: any;
let agent: any;
const ctx: Record<string, any> = {};

const H = (t: string) => ({ Authorization: `Bearer ${t}` });
const MANAGER_PIN = '9a-manager-pin-7841';

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `t9a-${Date.now().toString(36)}`;
  const tenantRow = await prisma.tenant.findFirst({ where: { id: t } });

  const mkUser = async (role: string) => {
    const email = `t9a-${role}-${run}@example.com`;
    const password = 't9a-pass-1234';
    await request(app).post('/v1/users').set(H(agent.token)).send({
      email,
      firstName: 'T9A',
      lastName: role,
      password,
      role,
    });
    const lg = await request(app)
      .post('/auth/login')
      .send({ tenantSlug: tenantRow?.slug, email, password });
    return { token: (lg.body?.data ?? lg.body)?.token, userId: (lg.body?.data?.user ?? lg.body?.user)?.id };
  };
  ctx.manager = await mkUser('manager');
  ctx.staff = await mkUser('staff');

  const bd = new Date('2027-09-10T00:00:00.000Z');
  const prop = await prisma.property.create({
    data: {
      tenantId: t,
      name: '9A Till',
      code: `${run}P`.toUpperCase().slice(-12),
      currentBusinessDate: bd,
      timezone: 'Africa/Johannesburg',
    },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t, propertyId: prop.id, name: '9A RT', code: `${run}RT`.toUpperCase().slice(-10) },
  });
  const room = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: '9A1' },
  });
  const guest = await prisma.guest.create({ data: { tenantId: t, firstName: '9A', lastName: 'Guest' } });
  const mkRes = async (status: string, arrival: Date, departure: Date, nights: number) =>
    prisma.reservation.create({
      data: {
        tenantId: t,
        propertyId: prop.id,
        guestId: guest.id,
        confirmationNumber: `${run}-${status}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase(),
        status,
        arrivalDate: arrival,
        departureDate: departure,
        nights,
        totalAmount: 300,
        balance: 300,
      },
    });
  const d = (n: number) => new Date(bd.getTime() + n * 86400_000);
  const resInHouse = await mkRes('checked_in', d(-1), d(2), 3);
  await prisma.reservationStay.create({
    data: { reservationId: resInHouse.id, roomId: room.id, date: d(0), rate: 100 },
  });
  await prisma.reservationRoom.create({
    data: { tenantId: t, propertyId: prop.id, reservationId: resInHouse.id, roomId: room.id, roomTypeId: rt.id, role: 'primary', status: 'checked_in' },
  });
  const folio = await prisma.folio.create({
    data: { tenantId: t, reservationId: resInHouse.id, status: 'open', balance: 0 },
  });
  const resPre = await mkRes('confirmed', d(5), d(7), 2);
  const resOther = await mkRes('checked_in', d(-1), d(2), 3);
  const folioOther = await prisma.folio.create({
    data: { tenantId: t, reservationId: resOther.id, status: 'open', balance: 0 },
  });

  const check = await request(app)
    .post(`${TILL}/checks`)
    .set(H(ctx.staff.token))
    .send({ propertyId: prop.id, label: `${run}-CHK` });
  ctx.checkId = check.body?.data?.id;

  ctx.t = t;
  ctx.prop = prop;
  ctx.room = room;
  ctx.folio = folio;
  ctx.folioOther = folioOther;
  ctx.resInHouse = resInHouse;
  ctx.resPre = resPre;
  ctx.Hstaff = () => H(ctx.staff.token);
  ctx.Hmgr = () => H(ctx.manager.token);
}, 120_000);

afterAll(async () => {
  if (agent?.tenantId) await prisma.tenant.delete({ where: { id: agent.tenantId } }).catch(() => {});
  await prisma.$disconnect();
});

const addItem = (body: object) =>
  request(app).post(`${TILL}/checks/${ctx.checkId}/items`).set(ctx.Hstaff()).send(body);

describe('9A W1 — per-seat and equal-share splits settle through the existing payment flow', () => {
  it('1. items carry seat attribution; by-seat shares expose minor subtotals', async () => {
    await addItem({ name: 'Coffee', unitPrice: 25, quantity: 2, seat: 1 });
    await addItem({ name: 'Cake', unitPrice: 30, quantity: 1, seat: 2 });

    const items = await prisma.tillCheckItem.findMany({ where: { checkId: ctx.checkId } });
    expect(items.map((i) => i.seat).sort()).toEqual([1, 2]); // qty-2 coffee is one row on seat 1

    const shares = await request(app)
      .get(`${TILL}/checks/${ctx.checkId}/shares?type=by_seat`)
      .set(ctx.Hstaff());
    expect(shares.status, JSON.stringify(shares.body)).toBe(200);
    const list = shares.body.data.shares;
    expect(list).toHaveLength(2);
    expect(list[0].totalMinor).toBe(5000);
    expect(list[1].totalMinor).toBe(3000);
    expect(shares.body.data.payableMinor).toBe(8000);
  }, 60_000);

  it('2. equal-share ways split the payable with the cent remainder first', async () => {
    const shares = await request(app)
      .get(`${TILL}/checks/${ctx.checkId}/shares?type=equal&ways=3`)
      .set(ctx.Hstaff());
    expect(shares.status).toBe(200);
    const list = shares.body.data.shares;
    expect(list).toHaveLength(3);
    expect(list.reduce((s: number, x: any) => s + x.totalMinor, 0)).toBe(8000);
    expect(list[0].totalMinor).toBe(2668); // 8000 = 3×2666 + 2 — remainder rides the first share
  }, 60_000);

  it('3. settling each share closes the check through TillPayment rows', async () => {
    const s1 = await request(app)
      .post(`${TILL}/checks/${ctx.checkId}/shares/1/settle`)
      .set(ctx.Hstaff())
      .send({ payments: [{ method: 'cash', amountMinor: 5000 }] });
    expect(s1.status, JSON.stringify(s1.body)).toBe(200);
    expect(s1.body.data.remainingMinor).toBe(3000);

    const replay = await request(app)
      .post(`${TILL}/checks/${ctx.checkId}/shares/1/settle`)
      .set(ctx.Hstaff())
      .send({ payments: [{ method: 'cash', amountMinor: 5000 }] });
    expect(replay.status).toBe(409); // a settled share cannot settle twice

    const s2 = await request(app)
      .post(`${TILL}/checks/${ctx.checkId}/shares/2/settle`)
      .set(ctx.Hstaff())
      .send({ payments: [{ method: 'card', amountMinor: 3000 }] });
    expect(s2.status).toBe(200);

    const check = await prisma.tillCheck.findUnique({ where: { id: ctx.checkId } });
    expect(check?.status).toBe('closed');
    const payments = await prisma.tillPayment.findMany({ where: { checkId: ctx.checkId } });
    expect(payments).toHaveLength(2);
    expect(payments.map((p) => p.method).sort()).toEqual(['card', 'cash']);
  }, 60_000);
});

describe('9A W2 — manager-PIN approvals with hashed PINs and audit rows', () => {
  it('4. PINs store hashes only; discount requires a correct PIN + audit', async () => {
    const set = await request(app)
      .put(`${TILL}/pins/mine`)
      .set(ctx.Hmgr())
      .send({ pin: MANAGER_PIN });
    expect(set.status, JSON.stringify(set.body)).toBe(200);

    const row = await prisma.staffPin.findFirst({ where: { userId: ctx.manager.userId } });
    expect(row).toBeTruthy();
    expect(row?.pinHash).toBeTruthy();
    expect(row?.pinHash).not.toContain(MANAGER_PIN);

    const check2 = await request(app)
      .post(`${TILL}/checks`)
      .set(ctx.Hstaff())
      .send({ propertyId: ctx.prop.id, label: '9A-DISCOUNT' });
    const check2Id = check2.body.data.id;
    await request(app)
      .post(`${TILL}/checks/${check2Id}/items`)
      .set(ctx.Hstaff())
      .send({ name: 'Steak', unitPrice: 120, quantity: 1 });

    const wrong = await request(app)
      .post(`${TILL}/checks/${check2Id}/discount`)
      .set(ctx.Hstaff())
      .send({ amountMinor: 2000, reason: 'VIP', pin: 'wrong-pin' });
    expect(wrong.status).toBe(403);

    const okDisc = await request(app)
      .post(`${TILL}/checks/${check2Id}/discount`)
      .set(ctx.Hstaff())
      .send({ amountMinor: 2000, reason: 'VIP', pin: MANAGER_PIN });
    expect(okDisc.status, JSON.stringify(okDisc.body)).toBe(200);
    expect(okDisc.body.data.discountMinor).toBe(2000);

    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'till_discount' },
    });
    expect(audit).toBeTruthy();
    expect(audit?.entityId).toBe(check2Id);

    const shares = await request(app)
      .get(`${TILL}/checks/${check2Id}/shares?type=equal&ways=1`)
      .set(ctx.Hstaff());
    expect(shares.body.data.payableMinor).toBe(10000); // 12000 - 2000
  }, 60_000);

  it('5. reopen and transfer require the PIN and write audit rows', async () => {
    const check3 = await request(app)
      .post(`${TILL}/checks`)
      .set(ctx.Hstaff())
      .send({ propertyId: ctx.prop.id, label: '9A-REOPEN' });
    const check3Id = check3.body.data.id;
    await request(app)
      .post(`${TILL}/checks/${check3Id}/items`)
      .set(ctx.Hstaff())
      .send({ name: 'Beer', unitPrice: 35, quantity: 1 });
    await request(app)
      .post(`${TILL}/checks/${check3Id}/close`)
      .set(ctx.Hstaff())
      .send({ payments: [{ method: 'cash', amountMinor: 3500 }] });
    let row = await prisma.tillCheck.findUnique({ where: { id: check3Id } });
    expect(row?.status).toBe('closed');

    const noPin = await request(app).post(`${TILL}/checks/${check3Id}/reopen`).set(ctx.Hstaff()).send({ reason: 'guest returned' });
    expect(noPin.status).toBe(400);
    const reopened = await request(app)
      .post(`${TILL}/checks/${check3Id}/reopen`)
      .set(ctx.Hstaff())
      .send({ pin: MANAGER_PIN, reason: 'guest returned' });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
    expect(reopened.body.data.status).toBe('open');
    const reopenAudit = await prisma.auditLog.findFirst({ where: { tenantId: ctx.t, action: 'till_reopen' } });
    expect(reopenAudit).toBeTruthy();

    const tableA = await prisma.fnBTable.create({
      data: { tenantId: ctx.t, propertyId: ctx.prop.id, label: 'T-A', checkId: check3Id, status: 'occupied' },
    });
    const tableB = await prisma.fnBTable.create({
      data: { tenantId: ctx.t, propertyId: ctx.prop.id, label: 'T-B', status: 'free' },
    });
    const moved = await request(app)
      .post(`${TILL}/checks/${check3Id}/transfer`)
      .set(ctx.Hstaff())
      .send({ toTableId: tableB.id, pin: MANAGER_PIN, reason: 'bigger party' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const bAfter = await prisma.fnBTable.findUnique({ where: { id: tableB.id } });
    expect(bAfter?.checkId).toBe(check3Id);
    const aAfter = await prisma.fnBTable.findUnique({ where: { id: tableA.id } });
    expect(aAfter?.checkId).toBeNull();
    const transferAudit = await prisma.auditLog.findFirst({ where: { tenantId: ctx.t, action: 'till_transfer' } });
    expect(transferAudit).toBeTruthy();
  }, 60_000);
});

describe('9A W3 — guest card to an explicit in-house folio through the F9-01 path', () => {
  it('6. guest card posts the payable to the folio in minor units and closes the check', async () => {
    const check = await request(app)
      .post(`${TILL}/checks`)
      .set(ctx.Hstaff())
      .send({ propertyId: ctx.prop.id, label: '9A-GUESTCARD' });
    const checkId = check.body.data.id;
    await request(app)
      .post(`${TILL}/checks/${checkId}/items`)
      .set(ctx.Hstaff())
      .send({ name: 'Dinner', unitPrice: 87.5, quantity: 1 });

    const r = await request(app)
      .post(`${TILL}/checks/${checkId}/guest-card`)
      .set(ctx.Hstaff())
      .send({ folioId: ctx.folio.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.amountMinor).toBe(8750);
    expect(r.body.data.amount).toBeUndefined();

    const folio = await request(app).get(`/v1/folios/${ctx.folio.id}`).set(H(agent.token));
    const line = (folio.body.data.items ?? []).find((i: any) => i.description?.includes('9A-GUESTCARD'));
    expect(line).toBeTruthy();
    expect(line.amountMinor).toBe(8750);

    const payment = await prisma.tillPayment.findFirst({ where: { checkId, method: 'room' } });
    expect(payment?.amountMinor).toBe(8750);
    const closed = await prisma.tillCheck.findUnique({ where: { id: checkId } });
    expect(closed?.status).toBe('closed');
  }, 60_000);

  it('7. non-in-house stays and foreign folios are rejected with the F7-04 shape', async () => {
    const preFolio = await prisma.folio.create({
      data: { tenantId: ctx.t, reservationId: ctx.resPre.id, status: 'open', balance: 0 },
    });
    const check = await request(app)
      .post(`${TILL}/checks`)
      .set(ctx.Hstaff())
      .send({ propertyId: ctx.prop.id, label: '9A-BLOCKED' });
    const checkId = check.body.data.id;
    await request(app)
      .post(`${TILL}/checks/${checkId}/items`)
      .set(ctx.Hstaff())
      .send({ name: 'Coffee', unitPrice: 20, quantity: 1 });

    const noFolio = await request(app).post(`${TILL}/checks/${checkId}/guest-card`).set(ctx.Hstaff()).send({});
    expect(noFolio.status).toBe(400);

    const preArrival = await request(app)
      .post(`${TILL}/checks/${checkId}/guest-card`)
      .set(ctx.Hstaff())
      .send({ folioId: preFolio.id });
    expect(preArrival.status).toBe(409);
    expect(preArrival.body?.error?.code).toBe('PHASE_BLOCKED');
    expect(preArrival.body?.error?.details?.phase).toBe('pre_arrival');

    const foreign = await request(app)
      .post(`${TILL}/checks/${checkId}/guest-card`)
      .set(ctx.Hstaff())
      .send({ folioId: 'not-a-folio' });
    expect(foreign.status).toBe(404);
  }, 60_000);
});
