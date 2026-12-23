/* 9B — KDS (red-first). Stations/courses on the EXISTING FnBOrder items
 * blob, the full kitchen lifecycle (preparing → fired → served, recall,
 * bump stamp) with a server-side allowed-map, age minutes + warn/urgent
 * thresholds computed server-side, and the KDS board read. No parallel
 * ledger. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const STAFF = '/v1/fnb/staff';
const PUBLIC = '/v1/fnb';

let app: any;
let agent: any;
const ctx: Record<string, any> = {};

const H = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `t9b-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: {
      tenantId: t,
      name: '9B KDS',
      code: `${run}P`.toUpperCase().slice(-12),
      kdsWarnAfterMinutes: 1,
      kdsUrgentAfterMinutes: 2,
    },
  });
  const mkProduct = (name: string, price: number) =>
    prisma.upsellProduct.create({
      data: { tenantId: t, propertyId: prop.id, name, category: 'food', price, status: 'active' },
    });
  ctx.t = t;
  ctx.prop = prop;
  ctx.propCode = prop.code;
  ctx.burger = await mkProduct('9B Burger', 95);
  ctx.salad = await mkProduct('9B Salad', 55);
  ctx.staffToken = agent.token;
}, 120_000);

afterAll(async () => {
  if (agent?.tenantId) await prisma.tenant.delete({ where: { id: agent.tenantId } }).catch(() => {});
  await prisma.$disconnect();
});

const orderWith = async (lines: Array<{ productId: string; quantity: number; station?: string; course?: string }>) => {
  const r = await request(app)
    .post(`${PUBLIC}/orders/${ctx.propCode}`)
    .send({ items: lines, email: `k9b-${Date.now()}@ev.test`, tableLabel: 'Pass 1' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await prisma.fnBOrder.update({ where: { id: r.body.data.orderId }, data: { status: 'paid' } });
  return r.body.data.orderId;
};

const status = (id: string, next: string) =>
  request(app).post(`${STAFF}/orders/${id}/status`).set(H(ctx.staffToken)).send({ status: next });

describe('9B stations + courses on the existing FnBOrder', () => {
  it('1. the default station set seeds lazily and is never hardcoded in flows', async () => {
    const board = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}`).set(H(ctx.staffToken));
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    const names = (board.body.data.stations ?? []).map((s: any) => s.name);
    for (const d of ['grill', 'cold', 'hot', 'pass']) expect(names).toContain(d);

    const orderId = await orderWith([
      { productId: ctx.burger.id, quantity: 1, station: 'grill', course: 'mains' },
      { productId: ctx.salad.id, quantity: 1, station: 'cold', course: 'starters' },
    ]);
    ctx.orderId = orderId;
    const order = await prisma.fnBOrder.findUnique({ where: { id: orderId } });
    const items = order?.items as Array<{ station?: string; course?: string }>;
    expect(items[0].station).toBe('grill');
    expect(items[1].course).toBe('starters');
  }, 60_000);

  it('2. full lifecycle: preparing → fired (course) → served → bump, timestamps stamped', async () => {
    const prep = await status(ctx.orderId, 'preparing');
    expect(prep.status).toBe(200);

    const fired = await request(app)
      .post(`${STAFF}/orders/${ctx.orderId}/fire`)
      .set(H(ctx.staffToken))
      .send({ course: 'mains' });
    expect(fired.status, JSON.stringify(fired.body)).toBe(200);
    expect(fired.body.data.status).toBe('fired');

    let order = await prisma.fnBOrder.findUnique({ where: { id: ctx.orderId } });
    expect(order?.preparingAt).toBeTruthy();
    expect(order?.firedAt).toBeTruthy();
    expect((order?.firedCourses as string[] | null) ?? []).toContain('mains');

    const served = await status(ctx.orderId, 'served');
    expect(served.status).toBe(200);

    const earlyBump = await request(app)
      .post(`${STAFF}/orders/${ctx.orderId}/bump`)
      .set(H(ctx.staffToken))
      .send({});
    expect(earlyBump.status).toBe(200);
    order = await prisma.fnBOrder.findUnique({ where: { id: ctx.orderId } });
    expect(order?.servedAt).toBeTruthy();
    expect(order?.bumpedAt).toBeTruthy();
    const replay = await request(app).post(`${STAFF}/orders/${ctx.orderId}/bump`).set(H(ctx.staffToken)).send({});
    expect(replay.status).toBe(409);
  }, 60_000);

  it('3. recall bounces served and fired orders back to preparing, audited', async () => {
    const recall = await status(ctx.orderId, 'preparing');
    expect(recall.status, JSON.stringify(recall.body)).toBe(200);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'kds_recall' },
    });
    expect(audit).toBeTruthy();

    // fired → preparing recall as well
    const o2 = await orderWith([{ productId: ctx.burger.id, quantity: 1 }]);
    await status(o2, 'preparing');
    await request(app).post(`${STAFF}/orders/${o2}/fire`).set(H(ctx.staffToken)).send({});
    const firedRecall = await status(o2, 'preparing');
    expect(firedRecall.status).toBe(200);
  }, 60_000);

  it('4. illegal jumps are 409 with the allowed set', async () => {
    const o = await orderWith([{ productId: ctx.salad.id, quantity: 1 }]);

    // Fire from a paid order is an enum-valid but illegal jump: the guard
    // (not the schema) must 409 with the allowed set.
    const back = await status(o, 'fired');
    expect(back.status).toBe(409);
    expect(back.body?.error?.code).toBe('INVALID_TRANSITION');
    expect(back.body?.error?.details?.allowed).toEqual(
      expect.arrayContaining(['preparing', 'refunded'])
    );
    await status(o, 'preparing');

    await status(o, 'fired');
    const reFire = await request(app).post(`${STAFF}/orders/${o}/fire`).set(H(ctx.staffToken)).send({});
    expect(reFire.status).toBe(409);

    await status(o, 'served');
    const reServedFire = await status(o, 'fired');
    expect(reServedFire.status).toBe(409);

    // Cancelled keeps its EXISTING semantics: only pending orders cancel
    // (a paid order's money is captured — see FLOW).
    const pendingOrder = await request(app)
      .post(`${PUBLIC}/orders/${ctx.propCode}`)
      .send({ items: [{ productId: ctx.salad.id, quantity: 1 }], email: 'k9b@ev.test' });
    const pendingId = pendingOrder.body.data.orderId;
    const cancel = await status(pendingId, 'cancelled');
    expect(cancel.status).toBe(200);
    const dead = await status(pendingId, 'served');
    expect(dead.status).toBe(409);
    expect(dead.body?.error?.details?.allowed).toEqual([]);
  }, 60_000);

  it('5. the board computes age + warn/urgent flags server-side', async () => {
    const o = await orderWith([
      { productId: ctx.burger.id, quantity: 1, station: 'grill', course: 'mains' },
    ]);
    await status(o, 'preparing');

    const fresh = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}`).set(H(ctx.staffToken));
    const freshOrder = fresh.body.data.orders.find((x: any) => x.id === o);
    expect(freshOrder.flag).toBe('ok');
    expect(freshOrder.stations).toContain('grill');

    // Age the order past the warn (1m) then urgent (2m) thresholds.
    const aged = new Date(Date.now() - 90_000);
    await prisma.fnBOrder.update({ where: { id: o }, data: { preparingAt: aged } });
    const warn = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}`).set(H(ctx.staffToken));
    expect(warn.body.data.orders.find((x: any) => x.id === o).flag).toBe('warn');

    await prisma.fnBOrder.update({ where: { id: o }, data: { preparingAt: new Date(Date.now() - 150_000) } });
    const urgent = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}`).set(H(ctx.staffToken));
    const urgentOrder = urgent.body.data.orders.find((x: any) => x.id === o);
    expect(urgentOrder.flag).toBe('urgent');
    expect(urgentOrder.ageMinutes).toBeGreaterThanOrEqual(2);

    const filtered = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}&station=cold`).set(H(ctx.staffToken));
    expect(filtered.body.data.orders.some((x: any) => x.id === o)).toBe(false);

    // Bumped/served orders leave the kitchen queue.
    await status(o, 'fired');
    await status(o, 'served');
    await request(app).post(`${STAFF}/orders/${o}/bump`).set(H(ctx.staffToken)).send({});
    const after = await request(app).get(`${STAFF}/kds/board?propertyId=${ctx.prop.id}`).set(H(ctx.staffToken));
    expect(after.body.data.orders.some((x: any) => x.id === o)).toBe(false);
  }, 60_000);
});
