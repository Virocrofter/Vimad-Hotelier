/* apps/api/src/modules/stock/stock.service.ts — F6 stock ledger.
 * Current quantity is always derived from the movement ledger. Sales deduct
 * via recipes (BOM); refunds restock. Negative qty is allowed but flagged. */
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { verifyManagerPin } from '../till/till.service.js';

export async function createItem(
  tenantId: string,
  input: {
    propertyId: string;
    name: string;
    unit?: string;
    parLevel?: number;
    costPerUnit?: number;
  }
) {
  return prisma.stockItem.create({
    data: {
      tenantId,
      propertyId: input.propertyId,
      name: input.name,
      unit: input.unit ?? 'ea',
      parLevel: input.parLevel != null ? new Prisma.Decimal(input.parLevel) : null,
      costPerUnit: input.costPerUnit != null ? new Prisma.Decimal(input.costPerUnit) : null,
    },
  });
}

export async function adjust(
  tenantId: string,
  itemId: string,
  input: {
    kind: 'purchase' | 'adjustment' | 'waste';
    quantityDelta: number;
    unitCost?: number;
    note?: string;
    actorId?: string;
  },
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  const item = await db.stockItem.findFirst({ where: { id: itemId, tenantId } });
  if (!item) throw new AppError(404, 'Stock item not found', 'NOT_FOUND');
  if (!Number.isFinite(input.quantityDelta) || input.quantityDelta === 0) {
    throw new AppError(400, 'quantityDelta must be a non-zero number', 'VALIDATION_ERROR');
  }
  if (input.kind === 'purchase' && input.quantityDelta < 0) {
    throw new AppError(400, 'Purchases increase stock', 'VALIDATION_ERROR');
  }
  return db.stockMovement.create({
    data: {
      tenantId,
      stockItemId: itemId,
      kind: input.kind,
      quantityDelta: new Prisma.Decimal(input.quantityDelta),
      unitCost: input.unitCost != null ? new Prisma.Decimal(input.unitCost) : null,
      note: input.note ?? null,
      actorId: input.actorId ?? null,
      sourceType: 'manual',
    },
  });
}

async function qtyOf(itemId: string) {
  const agg = await prisma.stockMovement.aggregate({
    where: { stockItemId: itemId },
    _sum: { quantityDelta: true },
  });
  return Number(agg._sum.quantityDelta ?? 0);
}

export async function listItems(tenantId: string, propertyId?: string) {
  const items = await prisma.stockItem.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { name: 'asc' },
    take: 500,
  });
  return Promise.all(
    items.map(async (i) => {
      const onHand = await qtyOf(i.id);
      const par = i.parLevel != null ? Number(i.parLevel) : null;
      return {
        ...i,
        costPerUnit: i.costPerUnit != null ? Number(i.costPerUnit) : null,
        parLevel: par,
        onHand,
        low: par != null && onHand <= par,
      };
    })
  );
}

export async function movements(tenantId: string, itemId: string) {
  const rows = await prisma.stockMovement.findMany({
    where: { tenantId, stockItemId: itemId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map((m) => ({
    ...m,
    quantityDelta: Number(m.quantityDelta),
    unitCost: m.unitCost != null ? Number(m.unitCost) : null,
  }));
}

/* ─── recipes / BOM ─── */
export async function createRecipe(
  tenantId: string,
  input: {
    propertyId: string;
    name: string;
    productId?: string;
    ingredients: Array<{ stockItemId: string; quantity: number }>;
  }
) {
  if (!input.ingredients?.length) {
    throw new AppError(400, 'A recipe needs at least one ingredient', 'VALIDATION_ERROR');
  }
  if (input.productId) {
    const p = await prisma.upsellProduct.findFirst({
      where: { id: input.productId, tenantId, status: 'active' },
    });
    if (!p) throw new AppError(400, 'Linked product not on the catalog', 'VALIDATION_ERROR');
  }
  const itemIds = input.ingredients.map((i) => i.stockItemId);
  const items = await prisma.stockItem.findMany({ where: { id: { in: itemIds }, tenantId } });
  if (items.length !== new Set(itemIds).size) {
    throw new AppError(400, 'Unknown stock item in ingredients', 'VALIDATION_ERROR');
  }
  return prisma.recipe
    .create({
      data: {
        tenantId,
        propertyId: input.propertyId,
        name: input.name,
        productId: input.productId ?? null,
      },
    })
    .then(async (recipe) => {
      for (const ing of input.ingredients) {
        await prisma.recipeIngredient.create({
          data: {
            recipeId: recipe.id,
            stockItemId: ing.stockItemId,
            quantity: new Prisma.Decimal(ing.quantity),
          },
        });
      }
      return recipe;
    });
}

export async function listRecipes(tenantId: string, propertyId?: string) {
  const recipes = await prisma.recipe.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { name: 'asc' },
    take: 300,
  });
  return Promise.all(
    recipes.map(async (r) => {
      const ingredients = await prisma.recipeIngredient.findMany({ where: { recipeId: r.id } });
      return {
        ...r,
        ingredients: ingredients.map((g) => ({ ...g, quantity: Number(g.quantity) })),
      };
    })
  );
}

/* ─── sales deduction / restock (hooked from the till close and F3) ─── */
export async function applySale(
  tenantId: string,
  sourceType: 'till_check' | 'fnb_order',
  sourceId: string,
  lines: Array<{ productId?: string | null; quantity: number }>,
  actorId?: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  // A8: idempotency on (sourceType, sourceId, stockItemId, kind='usage') —
  // the till close passes its transaction so deduction is all-or-nothing
  // with the sale; a retried source can never double-deduct an ingredient.
  const done = new Set(
    (
      await db.stockMovement.findMany({
        where: { tenantId, sourceType, sourceId, kind: 'usage' },
        select: { stockItemId: true },
      })
    ).map((m) => m.stockItemId)
  );
  let movements = 0;
  for (const line of lines) {
    if (!line.productId) continue;
    const recipe = await db.recipe.findFirst({
      where: { tenantId, productId: line.productId },
    });
    if (!recipe) continue;
    const ingredients = await db.recipeIngredient.findMany({ where: { recipeId: recipe.id } });
    for (const ing of ingredients) {
      if (done.has(ing.stockItemId)) continue;
      await db.stockMovement.create({
        data: {
          tenantId,
          stockItemId: ing.stockItemId,
          kind: 'usage',
          quantityDelta: new Prisma.Decimal(-Math.abs(Number(ing.quantity)) * line.quantity),
          sourceType,
          sourceId,
          actorId: actorId ?? null,
          note: `Recipe: ${recipe.name}`,
        },
      });
      done.add(ing.stockItemId);
      movements += 1;
    }
  }
  return { movements };
}

export async function applyRestock(
  tenantId: string,
  sourceType: 'till_check' | 'fnb_order',
  sourceId: string,
  lines: Array<{ productId?: string | null; quantity: number }>,
  actorId?: string
) {
  let movements = 0;
  for (const line of lines) {
    if (!line.productId) continue;
    const recipe = await prisma.recipe.findFirst({
      where: { tenantId, productId: line.productId },
    });
    if (!recipe) continue;
    const ingredients = await prisma.recipeIngredient.findMany({ where: { recipeId: recipe.id } });
    for (const ing of ingredients) {
      await prisma.stockMovement.create({
        data: {
          tenantId,
          stockItemId: ing.stockItemId,
          kind: 'restock',
          quantityDelta: new Prisma.Decimal(Math.abs(Number(ing.quantity)) * line.quantity),
          sourceType,
          sourceId,
          actorId: actorId ?? null,
          note: `Refund restock: ${recipe.name}`,
        },
      });
      movements += 1;
    }
  }
  return { movements };
}

/* The F9 feed: item performance from real sales (till items + F3 orders). */
export async function itemPerformance(tenantId: string, propertyId?: string) {
  const since = new Date(Date.now() - 30 * 86400_000);
  const tillChecks = await prisma.tillCheck.findMany({
    where: {
      tenantId,
      status: 'closed',
      closedAt: { gte: since },
      ...(propertyId ? { propertyId } : {}),
    },
    select: { id: true },
  });
  const tillItems = await prisma.tillCheckItem.findMany({
    where: { tenantId, checkId: { in: tillChecks.map((c) => c.id) }, reversed: false },
    select: { productId: true, name: true, quantity: true, unitPrice: true, comped: true },
  });
  const paidOrders = await prisma.fnBOrder.findMany({
    where: {
      tenantId,
      status: { in: ['paid', 'preparing', 'served'] },
      createdAt: { gte: since },
      ...(propertyId ? { propertyId } : {}),
    },
    select: { items: true },
  });
  const agg = new Map<string, { name: string; qty: number; revenue: number; comps: number }>();
  const bump = (key: string, name: string, qty: number, revenue: number, comps: number) => {
    const cur = agg.get(key) ?? { name, qty: 0, revenue: 0, comps: 0 };
    cur.qty += qty;
    cur.revenue += revenue;
    cur.comps += comps;
    agg.set(key, cur);
  };
  for (const i of tillItems) {
    bump(
      i.productId ?? i.name,
      i.name,
      i.quantity,
      Number(i.unitPrice) * i.quantity,
      i.comped ? 1 : 0
    );
  }
  for (const o of paidOrders) {
    for (const l of o.items as Array<{
      productId: string;
      name: string;
      quantity: number;
      lineTotal: number;
    }>) {
      bump(l.productId, l.name, l.quantity, l.lineTotal, 0);
    }
  }
  return [...agg.entries()]
    .map(([productId, v]) => ({ productId, ...v, revenue: Math.round(v.revenue * 100) / 100 }))
    .sort((a, b) => b.revenue - a.revenue);
}

/* O1 — hotel-wide stores: move stock between outlets. One audit record,
 * paired ledger movements (out of source, into destination). Overdraw is
 * blocked — transfers never invent stock. */
export async function transfer(
  tenantId: string,
  input: { fromItemId: string; toItemId: string; quantity: number; note?: string; actorId?: string }
) {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new AppError(400, 'quantity must be positive', 'VALIDATION_ERROR');
  }
  if (input.fromItemId === input.toItemId) {
    throw new AppError(400, 'Source and destination must differ', 'VALIDATION_ERROR');
  }
  const from = await prisma.stockItem.findFirst({ where: { id: input.fromItemId, tenantId } });
  const to = await prisma.stockItem.findFirst({ where: { id: input.toItemId, tenantId } });
  if (!from || !to) throw new AppError(404, 'Stock item not found', 'NOT_FOUND');

  const onHand = async (itemId: string) => {
    const agg = await prisma.stockMovement.aggregate({
      where: { stockItemId: itemId },
      _sum: { quantityDelta: true },
    });
    return Number(agg._sum.quantityDelta ?? 0);
  };
  if ((await onHand(from.id)) < input.quantity) {
    throw new AppError(409, 'Not enough on hand to transfer', 'OVERDRAW');
  }

  const record = await prisma.stockTransfer.create({
    data: {
      tenantId,
      fromItemId: from.id,
      toItemId: to.id,
      quantity: new Prisma.Decimal(input.quantity),
      note: input.note ?? null,
      actorId: input.actorId ?? null,
    },
  });
  await prisma.stockMovement.create({
    data: {
      tenantId,
      stockItemId: from.id,
      kind: 'transfer_out',
      quantityDelta: new Prisma.Decimal(-Math.abs(input.quantity)),
      sourceType: 'transfer',
      sourceId: record.id,
      actorId: input.actorId ?? null,
      note: input.note ?? `To: ${to.name}`,
    },
  });
  await prisma.stockMovement.create({
    data: {
      tenantId,
      stockItemId: to.id,
      kind: 'transfer_in',
      quantityDelta: new Prisma.Decimal(Math.abs(input.quantity)),
      sourceType: 'transfer',
      sourceId: record.id,
      actorId: input.actorId ?? null,
      note: input.note ?? `From: ${from.name}`,
    },
  });
  return { transfer: { ...record, quantity: Number(record.quantity) } };
}

export async function listTransfers(tenantId: string) {
  const rows = await prisma.stockTransfer.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  const items = await prisma.stockItem.findMany({ where: { tenantId } });
  const byId = new Map(items.map((i) => [i.id, i.name]));
  return rows.map((r) => ({
    ...r,
    quantity: Number(r.quantity),
    fromName: byId.get(r.fromItemId) ?? r.fromItemId,
    toName: byId.get(r.toItemId) ?? r.toItemId,
  }));
}

/* ─── 9D: count sheets + purchasing ───
 * No second ledger: every quantity change still flows through adjust() as a
 * stock_movement row. Count sheets freeze an expected on-hand snapshot at
 * submit and convert variances to adjustment movements at approve (manager
 * PIN). Purchase orders track supplier orders and post purchase movements on
 * receive, with a claim-first guard so a line can never be double-received. */
/* A variance line needs a written reason when it exceeds the larger of
 * 5 units or 10% of the expected quantity (see docs/amendment-2 manifest). */
export const VARIANCE_REASON_THRESHOLD_UNITS = 5;
export const VARIANCE_REASON_THRESHOLD_RATIO = 0.1;

async function assertProperty(tenantId: string, propertyId: string) {
  const p = await prisma.property.findFirst({ where: { id: propertyId, tenantId } });
  if (!p) throw new AppError(404, 'Property not found', 'NOT_FOUND');
  return p;
}

async function assertItems(tenantId: string, stockItemIds: string[]) {
  const items = await prisma.stockItem.findMany({
    where: { id: { in: stockItemIds }, tenantId },
  });
  if (items.length !== new Set(stockItemIds).size) {
    throw new AppError(400, 'Unknown stock item', 'VALIDATION_ERROR');
  }
}

function isUniqueViolation(err: unknown) {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

/* ─── count sheets ─── */
export async function createCountSheet(
  tenantId: string,
  input: {
    propertyId: string;
    note?: string;
    requestId?: string;
    lines: Array<{ stockItemId: string; countedQty: number }>;
  },
  actorId?: string
) {
  await assertProperty(tenantId, input.propertyId);
  if (!input.lines?.length) {
    throw new AppError(400, 'A count sheet needs at least one line', 'VALIDATION_ERROR');
  }
  await assertItems(
    tenantId,
    input.lines.map((l) => l.stockItemId)
  );
  try {
    return await prisma.stockCountSheet.create({
      data: {
        tenantId,
        propertyId: input.propertyId,
        note: input.note ?? null,
        requestId: input.requestId ?? null,
        createdById: actorId ?? null,
        StockCountSheetLine: {
          create: input.lines.map((l) => ({
            stockItemId: l.stockItemId,
            countedQty: new Prisma.Decimal(l.countedQty),
            expectedQty: new Prisma.Decimal(0),
            varianceQty: new Prisma.Decimal(0),
          })),
        },
      },
      include: { StockCountSheetLine: true },
    });
  } catch (err) {
    // Idempotent replay: same client requestId → return the original sheet.
    if (input.requestId && isUniqueViolation(err)) {
      const existing = await prisma.stockCountSheet.findFirst({
        where: { tenantId, requestId: input.requestId },
        include: { StockCountSheetLine: true },
      });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function listCountSheets(tenantId: string, propertyId?: string) {
  return prisma.stockCountSheet.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { StockCountSheetLine: true },
  });
}

export async function getCountSheet(tenantId: string, id: string) {
  const sheet = await prisma.stockCountSheet.findFirst({
    where: { id, tenantId },
    include: { StockCountSheetLine: true },
  });
  if (!sheet) throw new AppError(404, 'Count sheet not found', 'NOT_FOUND');
  return sheet;
}

export async function submitCountSheet(tenantId: string, id: string, actorId?: string) {
  const sheet = await getCountSheet(tenantId, id);
  if (sheet.status !== 'draft') {
    throw new AppError(409, 'Only draft count sheets can be submitted', 'INVALID_STATE');
  }
  // Freeze expected on-hand from the movement ledger and compute variance.
  const lines = await Promise.all(
    sheet.StockCountSheetLine.map(async (l) => {
      const agg = await prisma.stockMovement.aggregate({
        where: { stockItemId: l.stockItemId },
        _sum: { quantityDelta: true },
      });
      const expected = Number(agg._sum.quantityDelta ?? 0);
      const counted = Number(l.countedQty);
      return { id: l.id, expected, variance: counted - expected };
    })
  );
  return prisma.$transaction(async (tx) => {
    for (const l of lines) {
      await tx.stockCountSheetLine.update({
        where: { id: l.id },
        data: {
          expectedQty: new Prisma.Decimal(l.expected),
          varianceQty: new Prisma.Decimal(l.variance),
        },
      });
    }
    return tx.stockCountSheet.update({
      where: { id: sheet.id },
      data: { status: 'submitted', submittedById: actorId ?? null, submittedAt: new Date() },
      include: { StockCountSheetLine: true },
    });
  });
}

export async function approveCountSheet(
  tenantId: string,
  id: string,
  input: { pin: string; reason?: string },
  actorId?: string
) {
  const approver = await verifyManagerPin(tenantId, input.pin);
  const sheet = await getCountSheet(tenantId, id);
  if (sheet.status !== 'submitted') {
    throw new AppError(409, 'Only submitted count sheets can be approved', 'INVALID_STATE');
  }
  const reasonNeeded = (variance: number, expected: number) =>
    Math.abs(variance) >
    Math.max(VARIANCE_REASON_THRESHOLD_UNITS, VARIANCE_REASON_THRESHOLD_RATIO * Math.abs(expected));

  const approved = await prisma.$transaction(async (tx) => {
    for (const l of sheet.StockCountSheetLine) {
      const variance = Number(l.varianceQty);
      if (variance === 0) continue;
      await adjust(
        tenantId,
        l.stockItemId,
        {
          kind: 'adjustment',
          quantityDelta: variance,
          note: `Count sheet ${sheet.id} variance`,
          actorId: approver.id,
        },
        tx
      );
      if (input.reason && reasonNeeded(variance, Number(l.expectedQty))) {
        await tx.stockCountSheetLine.update({
          where: { id: l.id },
          data: { reason: input.reason },
        });
      }
    }
    return tx.stockCountSheet.update({
      where: { id: sheet.id },
      data: { status: 'approved', approvedById: approver.id, approvedAt: new Date() },
      include: { StockCountSheetLine: true },
    });
  });

  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: actorId ?? approver.id,
      action: 'stock_count_approved',
      entity: 'stock_count_sheet',
      entityId: sheet.id,
      propertyId: sheet.propertyId,
      metadata: {
        lines: sheet.StockCountSheetLine.map((l) => ({
          stockItemId: l.stockItemId,
          countedQty: Number(l.countedQty),
          expectedQty: Number(l.expectedQty),
          varianceQty: Number(l.varianceQty),
        })),
        approver: approver.id,
      },
    },
  });
  return approved;
}

/* ─── purchase orders ─── */
export async function createPurchaseOrder(
  tenantId: string,
  input: {
    propertyId: string;
    supplierName?: string;
    requestId?: string;
    lines: Array<{ stockItemId: string; quantity: number; unitCost?: number }>;
  },
  actorId?: string
) {
  await assertProperty(tenantId, input.propertyId);
  if (!input.lines?.length) {
    throw new AppError(400, 'A purchase order needs at least one line', 'VALIDATION_ERROR');
  }
  await assertItems(
    tenantId,
    input.lines.map((l) => l.stockItemId)
  );
  try {
    return await prisma.stockPurchaseOrder.create({
      data: {
        tenantId,
        propertyId: input.propertyId,
        supplierName: input.supplierName ?? null,
        requestId: input.requestId ?? null,
        createdById: actorId ?? null,
        StockPurchaseOrderLine: {
          create: input.lines.map((l) => ({
            stockItemId: l.stockItemId,
            quantity: new Prisma.Decimal(l.quantity),
            unitCost: l.unitCost != null ? new Prisma.Decimal(l.unitCost) : null,
          })),
        },
      },
      include: { StockPurchaseOrderLine: true },
    });
  } catch (err) {
    if (input.requestId && isUniqueViolation(err)) {
      const existing = await prisma.stockPurchaseOrder.findFirst({
        where: { tenantId, requestId: input.requestId },
        include: { StockPurchaseOrderLine: true },
      });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function listPurchaseOrders(tenantId: string, propertyId?: string) {
  return prisma.stockPurchaseOrder.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { StockPurchaseOrderLine: true },
  });
}

export async function getPurchaseOrder(tenantId: string, id: string) {
  const order = await prisma.stockPurchaseOrder.findFirst({
    where: { id, tenantId },
    include: { StockPurchaseOrderLine: true },
  });
  if (!order) throw new AppError(404, 'Purchase order not found', 'NOT_FOUND');
  return order;
}

export async function sendPurchaseOrder(tenantId: string, id: string) {
  const order = await getPurchaseOrder(tenantId, id);
  if (order.status !== 'draft') {
    throw new AppError(409, 'Only draft purchase orders can be sent', 'INVALID_STATE');
  }
  return prisma.stockPurchaseOrder.update({
    where: { id: order.id },
    data: { status: 'sent', sentAt: new Date() },
    include: { StockPurchaseOrderLine: true },
  });
}

export async function receivePurchaseOrder(
  tenantId: string,
  id: string,
  input: { lines: Array<{ lineId: string; quantity: number }> },
  actorId?: string
) {
  const order = await getPurchaseOrder(tenantId, id);
  if (order.status !== 'sent' && order.status !== 'partially_received') {
    throw new AppError(409, 'Order is not in a receivable state', 'INVALID_STATE');
  }
  const byId = new Map(order.StockPurchaseOrderLine.map((l) => [l.id, l]));
  for (const l of input.lines) {
    const line = byId.get(l.lineId);
    if (!line) throw new AppError(400, 'Unknown order line', 'VALIDATION_ERROR');
    if (!(l.quantity > 0)) throw new AppError(400, 'quantity must be positive', 'VALIDATION_ERROR');
  }
  return prisma.$transaction(async (tx) => {
    for (const l of input.lines) {
      const line = byId.get(l.lineId)!;
      const remaining = Number(line.quantity) - Number(line.receivedQty);
      if (l.quantity > remaining) {
        throw new AppError(409, 'Receive exceeds the outstanding order quantity', 'OVER_RECEIVE');
      }
      // Claim-first guard: the update only lands when enough is outstanding,
      // so a concurrent retry can never double-receive the same units.
      const claimed = await tx.stockPurchaseOrderLine.updateMany({
        where: {
          id: line.id,
          receivedQty: { lte: new Prisma.Decimal(Number(line.quantity) - l.quantity) },
        },
        data: { receivedQty: { increment: new Prisma.Decimal(l.quantity) } },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'Receive exceeds the outstanding order quantity', 'OVER_RECEIVE');
      }
      await adjust(
        tenantId,
        line.stockItemId,
        {
          kind: 'purchase',
          quantityDelta: l.quantity,
          unitCost: line.unitCost != null ? Number(line.unitCost) : undefined,
          note: `Purchase order ${order.id}`,
          actorId: actorId ?? undefined,
        },
        tx
      );
    }
    const fresh = await tx.stockPurchaseOrderLine.findMany({ where: { orderId: order.id } });
    const all = fresh.every((l) => Number(l.receivedQty) >= Number(l.quantity));
    const any = fresh.some((l) => Number(l.receivedQty) > 0);
    const status = all ? 'fully_received' : any ? 'partially_received' : order.status;
    return tx.stockPurchaseOrder.update({
      where: { id: order.id },
      data: { status },
      include: { StockPurchaseOrderLine: true },
    });
  });
}

export async function cancelPurchaseOrder(tenantId: string, id: string) {
  const order = await getPurchaseOrder(tenantId, id);
  if (order.status !== 'draft' && order.status !== 'sent') {
    throw new AppError(409, 'Only draft or sent orders can be cancelled', 'INVALID_STATE');
  }
  return prisma.stockPurchaseOrder.update({
    where: { id: order.id },
    data: { status: 'cancelled' },
    include: { StockPurchaseOrderLine: true },
  });
}
