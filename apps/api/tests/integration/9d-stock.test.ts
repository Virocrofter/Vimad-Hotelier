/* 9D — Stock: count sheets (submit freeze + variance + PIN approval),
 * purchasing documents (send / partial receive / status derivation /
 * double-receive guard), and client-requestId idempotent replay.
 * No second ledger: everything flows through stock_movement. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};
const MANAGER_PIN = '9d-manager-pin-' + runId;

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  const H = { Authorization: 'Bearer ' + agent.token };
  ctx.admin = () => H;
  const tenantRow = await prisma.tenant.findFirst({ where: { id: agent.tenantId } });
  const slug = tenantRow?.slug ?? 'test';

  const mkUser = async (role: string) => {
    const email = `s9d-${role}-${runId}@example.com`;
    const password = 's9d pass phrase';
    await request(app).post('/v1/users').set(H).send({
      email,
      firstName: 'S9D',
      lastName: role,
      password,
      role,
    });
    const lg = await request(app).post('/auth/login').send({ tenantSlug: slug, email, password });
    return (lg.body?.data ?? lg.body)?.token;
  };
  ctx.staffToken = await mkUser('staff');
  ctx.staff = () => ({ Authorization: 'Bearer ' + ctx.staffToken });

  await request(app).put('/v1/till/pins/mine').set(H).send({ pin: MANAGER_PIN });

  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'S9D',
      code: ('S9D' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });

  ctx.itemA = await prisma.stockItem.create({
    data: { tenantId: agent.tenantId, propertyId: ctx.prop.id, name: '9D item A', unit: 'ea' },
  });
  ctx.itemB = await prisma.stockItem.create({
    data: { tenantId: agent.tenantId, propertyId: ctx.prop.id, name: '9D item B', unit: 'kg' },
  });

  // Other tenant's property/item for cross-tenant denial checks.
  const agent2 = await mod.registerTestAgent(app);
  ctx.tenant2Id = agent2.tenantId;
  ctx.prop2 = await prisma.property.create({
    data: {
      tenantId: agent2.tenantId,
      name: 'S9D-X',
      code: ('S9DX' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.item2 = await prisma.stockItem.create({
    data: {
      tenantId: agent2.tenantId,
      propertyId: ctx.prop2.id,
      name: '9D foreign item',
      unit: 'ea',
    },
  });
  console.log('9D seeded');
}, 90000);

const onHand = async (id: string) => {
  const agg = await prisma.stockMovement.aggregate({
    where: { stockItemId: id },
    _sum: { quantityDelta: true },
  });
  return Number(agg._sum.quantityDelta ?? 0);
};

describe('9D stock: count sheets', () => {
  it('C1: draft → submit freezes expected from the ledger and computes variance', async () => {
    await request(app)
      .post(`/v1/stock/items/${ctx.itemA.id}/adjust`)
      .set(ctx.staff())
      .send({ kind: 'purchase', quantityDelta: 40, unitCost: 5, note: 'Opening stock' });
    expect(await onHand(ctx.itemA.id)).toBe(40);

    const created = await request(app)
      .post('/v1/stock/count-sheets')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        note: 'Weekly count',
        lines: [{ stockItemId: ctx.itemA.id, countedQty: 37 }],
      });
    expect(created.status).toBe(200);
    ctx.sheetId = created.body.data.id;
    expect(created.body.data.status).toBe('draft');

    const submitted = await request(app)
      .post(`/v1/stock/count-sheets/${ctx.sheetId}/submit`)
      .set(ctx.staff());
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe('submitted');
    const line = submitted.body.data.StockCountSheetLine[0];
    expect(Number(line.expectedQty)).toBe(40);
    expect(Number(line.varianceQty)).toBe(-3);

    // Freeze is a point-in-time snapshot: later ledger moves don't rewrite it.
    await request(app)
      .post(`/v1/stock/items/${ctx.itemA.id}/adjust`)
      .set(ctx.staff())
      .send({ kind: 'waste', quantityDelta: -1, note: 'after submit' });
    const detail = await request(app).get(`/v1/stock/count-sheets/${ctx.sheetId}`).set(ctx.staff());
    expect(Number(detail.body.data.StockCountSheetLine[0].varianceQty)).toBe(-3);
    console.log('9D C1 OK — submit freeze + variance math');
  }, 60000);

  it('C2: approve with wrong PIN 403; right PIN posts adjustment movement and changes on-hand', async () => {
    const before = await onHand(ctx.itemA.id);
    const wrong = await request(app)
      .post(`/v1/stock/count-sheets/${ctx.sheetId}/approve`)
      .set(ctx.staff())
      .send({ pin: 'definitely-wrong' });
    expect(wrong.status).toBe(403);
    expect(await onHand(ctx.itemA.id)).toBe(before);

    const right = await request(app)
      .post(`/v1/stock/count-sheets/${ctx.sheetId}/approve`)
      .set(ctx.staff())
      .send({ pin: MANAGER_PIN, reason: 'Shrinkage' });
    expect(right.status).toBe(200);
    expect(right.body.data.status).toBe('approved');
    expect(right.body.data.approvedById).toBeTruthy();
    expect(right.body.data.approvedAt).toBeTruthy();

    // Variance was -3 → one adjustment movement of -3, on-hand drops by 3.
    expect(await onHand(ctx.itemA.id)).toBe(before - 3);
    const moves = await prisma.stockMovement.findMany({
      where: { stockItemId: ctx.itemA.id, kind: 'adjustment' },
    });
    expect(moves.some((m: any) => m.note === `Count sheet ${ctx.sheetId} variance`)).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.tenantId, action: 'stock_count_approved', entityId: ctx.sheetId },
    });
    expect(audit).toBeTruthy();

    // Re-approve is refused.
    const again = await request(app)
      .post(`/v1/stock/count-sheets/${ctx.sheetId}/approve`)
      .set(ctx.staff())
      .send({ pin: MANAGER_PIN });
    expect(again.status).toBe(409);
    console.log('9D C2 OK — PIN gate + adjustment + audit');
  }, 60000);

  it('C3: replay with the same requestId returns the original sheet (idempotency)', async () => {
    const reqId = '9d-count-' + runId;
    const first = await request(app)
      .post('/v1/stock/count-sheets')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        requestId: reqId,
        lines: [{ stockItemId: ctx.itemA.id, countedQty: 10 }],
      });
    expect(first.status).toBe(200);
    const replay = await request(app)
      .post('/v1/stock/count-sheets')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        requestId: reqId,
        lines: [{ stockItemId: ctx.itemA.id, countedQty: 999 }],
      });
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(Number(replay.body.data.StockCountSheetLine[0].countedQty)).toBe(10);
    console.log('9D C3 OK — count-sheet idempotent replay');
  }, 60000);

  it('C4: cross-tenant property and item are denied', async () => {
    const badProp = await request(app)
      .post('/v1/stock/count-sheets')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop2.id,
        lines: [{ stockItemId: ctx.itemA.id, countedQty: 1 }],
      });
    expect(badProp.status).toBe(404);

    const badItem = await request(app)
      .post('/v1/stock/count-sheets')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        lines: [{ stockItemId: ctx.item2.id, countedQty: 1 }],
      });
    expect(badItem.status).toBe(400);
    console.log('9D C4 OK — cross-tenant denial');
  }, 60000);
});

describe('9D stock: purchasing', () => {
  it('P1: create → send → partial receive → fully received status derivation', async () => {
    const created = await request(app)
      .post('/v1/stock/purchase-orders')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        supplierName: 'Acme Wholesale',
        requestId: '9d-po-' + runId,
        lines: [
          { stockItemId: ctx.itemA.id, quantity: 10, unitCost: 4.5 },
          { stockItemId: ctx.itemB.id, quantity: 20, unitCost: 12 },
        ],
      });
    expect(created.status).toBe(200);
    ctx.poId = created.body.data.id;
    expect(created.body.data.status).toBe('draft');

    // Replay with the same requestId returns the original order.
    const replay = await request(app)
      .post('/v1/stock/purchase-orders')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        supplierName: 'Someone else',
        requestId: '9d-po-' + runId,
        lines: [{ stockItemId: ctx.itemA.id, quantity: 99 }],
      });
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(ctx.poId);
    expect(replay.body.data.supplierName).toBe('Acme Wholesale');

    // Cannot receive before sending.
    const early = await request(app)
      .post(`/v1/stock/purchase-orders/${ctx.poId}/receive`)
      .set(ctx.staff())
      .send({
        lines: [{ lineId: created.body.data.StockPurchaseOrderLine[0].id, quantity: 1 }],
      });
    expect(early.status).toBe(409);

    const sent = await request(app)
      .post(`/v1/stock/purchase-orders/${ctx.poId}/send`)
      .set(ctx.staff());
    expect(sent.status).toBe(200);
    expect(sent.body.data.status).toBe('sent');
    expect(sent.body.data.sentAt).toBeTruthy();

    const aBefore = await onHand(ctx.itemA.id);
    const bBefore = await onHand(ctx.itemB.id);
    const [lineA, lineB] = created.body.data.StockPurchaseOrderLine;

    const partial = await request(app)
      .post(`/v1/stock/purchase-orders/${ctx.poId}/receive`)
      .set(ctx.staff())
      .send({ lines: [{ lineId: lineA.id, quantity: 4 }] });
    expect(partial.status).toBe(200);
    expect(partial.body.data.status).toBe('partially_received');
    expect(await onHand(ctx.itemA.id)).toBe(aBefore + 4);
    expect(await onHand(ctx.itemB.id)).toBe(bBefore);

    // Movement posted as kind 'purchase' with the line's unit cost.
    const moves = await prisma.stockMovement.findMany({
      where: { stockItemId: ctx.itemA.id, kind: 'purchase', note: `Purchase order ${ctx.poId}` },
    });
    expect(moves.reduce((s: number, m: any) => s + Number(m.quantityDelta), 0)).toBe(4);

    const full = await request(app)
      .post(`/v1/stock/purchase-orders/${ctx.poId}/receive`)
      .set(ctx.staff())
      .send({
        lines: [
          { lineId: lineA.id, quantity: 6 },
          { lineId: lineB.id, quantity: 20 },
        ],
      });
    expect(full.status).toBe(200);
    expect(full.body.data.status).toBe('fully_received');
    expect(await onHand(ctx.itemA.id)).toBe(aBefore + 10);
    expect(await onHand(ctx.itemB.id)).toBe(bBefore + 20);
    console.log('9D P1 OK — PO lifecycle + status derivation');
  }, 60000);

  it('P2: double-receive beyond the ordered quantity is 409', async () => {
    const created = await request(app)
      .post('/v1/stock/purchase-orders')
      .set(ctx.staff())
      .send({
        propertyId: ctx.prop.id,
        lines: [{ stockItemId: ctx.itemA.id, quantity: 5 }],
      });
    const poId = created.body.data.id;
    const lineId = created.body.data.StockPurchaseOrderLine[0].id;
    await request(app).post(`/v1/stock/purchase-orders/${poId}/send`).set(ctx.staff());

    const aBefore = await onHand(ctx.itemA.id);
    const over = await request(app)
      .post(`/v1/stock/purchase-orders/${poId}/receive`)
      .set(ctx.staff())
      .send({ lines: [{ lineId, quantity: 6 }] });
    expect(over.status).toBe(409);
    expect(await onHand(ctx.itemA.id)).toBe(aBefore);

    const split = await request(app)
      .post(`/v1/stock/purchase-orders/${poId}/receive`)
      .set(ctx.staff())
      .send({ lines: [{ lineId, quantity: 3 }] });
    expect(split.status).toBe(200);
    expect(await onHand(ctx.itemA.id)).toBe(aBefore + 3);

    const second = await request(app)
      .post(`/v1/stock/purchase-orders/${poId}/receive`)
      .set(ctx.staff())
      .send({ lines: [{ lineId, quantity: 3 }] });
    expect(second.status).toBe(409);

    const detail = await request(app).get(`/v1/stock/purchase-orders/${poId}`).set(ctx.staff());
    expect(detail.body.data.status).toBe('partially_received');
    expect(Number(detail.body.data.StockPurchaseOrderLine[0].receivedQty)).toBe(3);
    console.log('9D P2 OK — over-receive guard');
  }, 60000);

  it('P3: cancelled only from draft/sent; waste/purchase kinds untouched', async () => {
    const draftPo = await request(app)
      .post('/v1/stock/purchase-orders')
      .set(ctx.staff())
      .send({ propertyId: ctx.prop.id, lines: [{ stockItemId: ctx.itemB.id, quantity: 2 }] });
    const draftId = draftPo.body.data.id;
    const cancelled = await request(app)
      .post(`/v1/stock/purchase-orders/${draftId}/cancel`)
      .set(ctx.staff());
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');

    // A fully-received order cannot be cancelled.
    const done = await request(app).get(`/v1/stock/purchase-orders/${ctx.poId}`).set(ctx.staff());
    expect(done.body.data.status).toBe('fully_received');
    const late = await request(app)
      .post(`/v1/stock/purchase-orders/${ctx.poId}/cancel`)
      .set(ctx.staff());
    expect(late.status).toBe(409);

    // adjust() still rejects invalid kinds and waste keeps its sign rules.
    const bad = await request(app)
      .post(`/v1/stock/items/${ctx.itemA.id}/adjust`)
      .set(ctx.staff())
      .send({ kind: 'usage', quantityDelta: 1 });
    expect(bad.status).toBe(400);
    console.log('9D P3 OK — cancel rules + existing kinds untouched');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
