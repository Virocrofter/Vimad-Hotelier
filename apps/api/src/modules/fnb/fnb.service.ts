/* apps/api/src/modules/fnb/fnb.service.ts — F3 QR order-and-pay.
 * Prepaid standalone orders: menu rides the upsell catalog, payment is
 * Paystack-hosted, the staff queue carries prep status. The folio tie
 * (charge-to-room) rides the existing flow later — v1 is pay-now. */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { env } from '../../common/env.js';
import { applySale, applyRestock } from '../stock/stock.service.js';
import { initializeTransaction, verifyTransaction, createRefund } from '../../common/paystack.js';

const toMinor = (major: number) => Math.round(major * 100);

export async function getMenu(code: string) {
  const property = await prisma.property.findFirst({ where: { code } });
  if (!property) throw new AppError(404, 'Property not found', 'NOT_FOUND');
  const items = await prisma.upsellProduct.findMany({
    where: { tenantId: property.tenantId, propertyId: property.id, status: 'active' },
    orderBy: { category: 'asc' },
    select: {
      id: true,
      name: true,
      category: true,
      price: true,
      imageKey: true,
      description: true,
    },
  });
  return {
    property: { id: property.id, name: property.name, code: property.code },
    items: items.map((i) => ({ ...i, price: Number(i.price) })),
  };
}

export async function createOrder(
  code: string,
  input: {
    items: Array<{
      productId: string;
      quantity: number;
      // 9B: kitchen routing on the item blob — nullable, free-form, never
      // hardcoded anywhere in code paths.
      station?: string;
      course?: string;
    }>;
    email?: string;
    tableLabel?: string;
  }
) {
  const property = await prisma.property.findFirst({ where: { code } });
  if (!property) throw new AppError(404, 'Property not found', 'NOT_FOUND');
  if (!input.items?.length) throw new AppError(400, 'Order is empty', 'VALIDATION_ERROR');

  const ids = input.items.map((i) => i.productId);
  const products = await prisma.upsellProduct.findMany({
    where: {
      id: { in: ids },
      tenantId: property.tenantId,
      propertyId: property.id,
      status: 'active',
    },
  });
  if (products.length !== new Set(ids).size) {
    throw new AppError(400, 'One or more items are not on the menu', 'VALIDATION_ERROR');
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  let total = 0;
  const lines = input.items.map((i) => {
    const p = byId.get(i.productId)!;
    const qty = Math.max(1, Math.min(20, Math.floor(i.quantity)));
    const line = Number(p.price) * qty;
    total += line;
    const clean = (v: string | undefined) =>
      v && v.trim() && v.trim().length <= 40 ? v.trim() : undefined;
    return {
      productId: p.id,
      name: p.name,
      quantity: qty,
      unitPrice: Number(p.price),
      lineTotal: line,
      ...(clean(i.station) ? { station: clean(i.station) } : {}),
      ...(clean(i.course) ? { course: clean(i.course) } : {}),
    };
  });
  if (!(total > 0)) throw new AppError(400, 'Total must be positive', 'VALIDATION_ERROR');

  const reference = 'FNB-' + randomUUID().slice(0, 18).toUpperCase();
  const order = await prisma.fnBOrder.create({
    data: {
      tenantId: property.tenantId,
      propertyId: property.id,
      items: lines as unknown as Prisma.InputJsonValue,
      amount: new Prisma.Decimal(total.toFixed(2)),
      currency: env.PAYSTACK_CURRENCY,
      reference,
      email: input.email ?? null,
      tableLabel: input.tableLabel ?? null,
      status: 'pending',
    },
  });

  return {
    orderId: order.id,
    reference,
    amount: total,
    amountMinor: toMinor(total),
    currency: env.PAYSTACK_CURRENCY,
    items: lines,
  };
}

/* The single settle path: claim pending → paid (idempotent) and deduct
 * recipe-linked stock once. Called by verifyOrderPayment after gateway
 * confirmation; exported so suites exercise it without the network. */
export async function claimPaid(orderId: string, paystackId?: bigint) {
  const order = await prisma.fnBOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.status === 'paid') return order;
  const claim = await prisma.fnBOrder.updateMany({
    where: { id: order.id, status: 'pending' },
    data: { status: 'paid', ...(paystackId ? { paystackId } : {}), failureReason: null },
  });
  if (claim.count > 0) {
    const lines = order.items as Array<{ productId?: string; quantity: number }>;
    await applySale(order.tenantId, 'fnb_order', order.id, lines);
  }
  return prisma.fnBOrder.findUnique({ where: { id: order.id } });
}

/* Begin hosted payment (live leg — gated on platform Paystack keys like E2x). */
export async function beginPayment(orderId: string, email: string) {
  const order = await prisma.fnBOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.status !== 'pending') {
    throw new AppError(409, `Order is ${order.status}`, 'CONFLICT');
  }
  const checkout = await initializeTransaction({
    email,
    amountMinor: toMinor(Number(order.amount)),
    currency: order.currency,
    reference: order.reference,
    callbackUrl: `${env.WEB_URL.replace(/\/$/, '')}/fnb/confirmed`,
    metadata: { tenantId: order.tenantId, orderId: order.id, kind: 'fnb' },
  });
  return { reference: order.reference, authorizationUrl: checkout.authorization_url };
}

/* Verify + settle (called from the confirm page / webhook). Idempotent. */
export async function verifyOrderPayment(reference: string) {
  const order = await prisma.fnBOrder.findFirst({ where: { reference } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.status === 'paid') return order;

  const txData = await verifyTransaction(reference);
  if (txData.status === 'success' && txData.amount === toMinor(Number(order.amount))) {
    return claimPaid(order.id, BigInt(txData.id));
  }
  return prisma.fnBOrder.update({
    where: { id: order.id },
    data: {
      status: txData.status === 'failed' ? 'failed' : 'pending',
      failureReason: (txData.gateway_response ?? txData.message ?? 'verification failed').slice(
        0,
        500
      ),
    },
  });
}

// 9B KDS lifecycle on the EXISTING FnBOrder — allowed-map enforced
// server-side; illegal jumps 409 with the allowed set in details.
const FLOW: Record<string, string[]> = {
  pending: ['cancelled'],
  paid: ['preparing', 'refunded'],
  preparing: ['fired', 'served', 'cancelled'],
  fired: ['served', 'preparing'], // recall: a fired order bounces back
  served: ['preparing'], // F4 recall: a served order can bounce back to the pass
  cancelled: [],
  failed: [],
  refunded: [],
};

const STATUS_STAMP: Record<string, string> = {
  preparing: 'preparingAt',
  fired: 'firedAt',
  served: 'servedAt',
};

export async function transition(tenantId: string, id: string, next: string) {
  const order = await prisma.fnBOrder.findFirst({ where: { id, tenantId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  const allowed = FLOW[order.status] ?? [];
  if (!allowed.includes(next)) {
    throw new AppError(409, `Cannot move a ${order.status} order to ${next}`, 'INVALID_TRANSITION', {
      allowed,
    });
  }
  const stamp = STATUS_STAMP[next];
  const updated = await prisma.fnBOrder.update({
    where: { id },
    data: {
      status: next,
      ...(stamp ? { [stamp]: new Date() } : {}),
      // A recall back to preparing clears the pass stamp so the pass lane
      // shows the order again.
      ...(next === 'preparing' ? { bumpedAt: null, servedAt: null } : {}),
    },
  });
  if (next === 'preparing' && (order.status === 'served' || order.status === 'fired')) {
    const { logAuditEvent } = await import('../audit/audit.service.js');
    await logAuditEvent({
      tenantId,
      action: 'kds_recall',
      category: 'fnb',
      label: 'KDS recall',
      description: `Order ${order.reference} recalled from ${order.status} to preparing`,
      entityType: 'fnb_order',
      entityId: id,
      propertyId: order.propertyId,
      severity: 'low',
      metadata: { from: order.status },
    });
  }
  return updated;
}

/* 9B: fire — preparing → fired with an optional course scope. The fired
 * course list lives on the order; an unfired-course item still reads as
 * preparing on the board. Stock deduction on fire is 9D's hook point —
 * recorded here, not implemented (out of scope). */
export async function fireOrder(tenantId: string, id: string, course?: string) {
  const order = await prisma.fnBOrder.findFirst({ where: { id, tenantId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  const allowed = FLOW[order.status] ?? [];
  if (order.status !== 'preparing' || !allowed.includes('fired')) {
    throw new AppError(409, `Cannot fire a ${order.status} order`, 'INVALID_TRANSITION', { allowed });
  }
  const firedCourses = [
    ...new Set([...((order.firedCourses as string[] | null) ?? []), ...(course ? [course] : [])]),
  ];
  // 9D hook: stock deduction per fired line composes here later.
  return prisma.fnBOrder.update({
    where: { id },
    data: { status: 'fired', firedAt: new Date(), firedCourses: firedCourses as never },
  });
}

/* 9B: bump — the pass stamp on a served order. An action, not a status move;
 * replays 409. */
export async function bumpOrder(tenantId: string, id: string) {
  const order = await prisma.fnBOrder.findFirst({ where: { id, tenantId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.status !== 'served') {
    throw new AppError(409, `Cannot bump a ${order.status} order — it must be served`, 'NOT_SERVED', {
      allowed: FLOW[order.status] ?? [],
    });
  }
  if (order.bumpedAt) {
    throw new AppError(409, 'Order already bumped at the pass', 'ALREADY_BUMPED');
  }
  const { logAuditEvent } = await import('../audit/audit.service.js');
  await logAuditEvent({
    tenantId,
    action: 'kds_bump',
    category: 'fnb',
    label: 'KDS bump',
    description: `Order ${order.reference} bumped at the pass`,
    entityType: 'fnb_order',
    entityId: id,
    propertyId: order.propertyId,
    severity: 'low',
  });
  return prisma.fnBOrder.update({
    where: { id },
    data: { bumpedAt: new Date() },
  });
}

/* 9B: the KDS board. Kitchen-active = preparing | fired | served-not-bumped.
 * Age is ELAPSED minutes off the current status's timestamp (durations use
 * the real clock in this codebase — flight rechecks, till variance; the
 * F7-01 rule governs day boundaries, not durations). Thresholds are property
 * columns; the flag is computed HERE, the frontend only renders it. */
const DEFAULT_STATIONS = ['grill', 'cold', 'hot', 'pass'];

export async function kdsBoard(tenantId: string, propertyId: string, station?: string) {
  let stations = await prisma.fnBStation.findMany({
    where: { tenantId, propertyId },
    orderBy: [{ sort: 'asc' }, { name: 'asc' }],
  });
  if (stations.length === 0) {
    // Lazy default seed — stored in the DB from here on; nothing hardcoded
    // in the read/transition code paths below.
    await prisma.fnBStation.createMany({
      data: DEFAULT_STATIONS.map((name, i) => ({ tenantId, propertyId, name, sort: i })),
    });
    stations = await prisma.fnBStation.findMany({
      where: { tenantId, propertyId },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
  }
  const property = await prisma.property.findFirst({
    where: { id: propertyId },
    select: { kdsWarnAfterMinutes: true, kdsUrgentAfterMinutes: true },
  });
  const warnAfter = property?.kdsWarnAfterMinutes ?? 10;
  const urgentAfter = property?.kdsUrgentAfterMinutes ?? 20;

  const orders = await prisma.fnBOrder.findMany({
    where: {
      tenantId,
      propertyId,
      status: { in: ['preparing', 'fired', 'served'] },
      bumpedAt: null,
    },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  const now = Date.now();
  const board = orders
    .map((o) => {
      const base =
        (o.status === 'preparing' && o.preparingAt) ||
        (o.status === 'fired' && o.firedAt) ||
        (o.status === 'served' && o.servedAt) ||
        o.createdAt;
      const ageMinutes = Math.max(0, Math.floor((now - base.getTime()) / 60_000));
      const flag = ageMinutes >= urgentAfter ? 'urgent' : ageMinutes >= warnAfter ? 'warn' : 'ok';
      const items = (o.items as Array<{
        name: string;
        quantity: number;
        station?: string;
        course?: string;
      }>) ?? [];
      const firedCourses = new Set((o.firedCourses as string[] | null) ?? []);
      const stationsOnOrder = [
        ...new Set(items.map((i) => i.station).filter((v): v is string => Boolean(v))),
      ];
      return {
        id: o.id,
        reference: o.reference,
        status: o.status,
        tableLabel: o.tableLabel,
        ageMinutes,
        flag,
        stations: stationsOnOrder,
        items: items.map((i) => ({
          ...i,
          fired:
            o.status === 'fired' && (!i.course || firedCourses.size === 0 || firedCourses.has(i.course)),
        })),
      };
    })
    .filter((o) => (station ? o.stations.includes(station) : true));
  return {
    stations: stations.map((s) => ({ name: s.name, sort: s.sort })),
    thresholds: { warnAfterMinutes: warnAfter, urgentAfterMinutes: urgentAfter },
    orders: board,
  };
}

export async function refund(tenantId: string, id: string, reason?: string) {
  const order = await prisma.fnBOrder.findFirst({ where: { id, tenantId } });
  if (!order) throw new AppError(404, 'Order not found', 'NOT_FOUND');
  if (order.status !== 'paid' && order.status !== 'preparing') {
    throw new AppError(409, `Cannot refund a ${order.status} order`, 'CONFLICT');
  }
  if (!order.paystackId) {
    throw new AppError(
      409,
      'Order has no Paystack transaction id — cannot refund via gateway',
      'NOT_REFUNDABLE'
    );
  }
  const refundResult = await createRefund({
    transactionId: Number(order.paystackId),
    amountMinor: toMinor(Number(order.amount)),
    reference: order.reference, // merchant reference — duplicate-refund converge
  });
  const updated = await prisma.fnBOrder.update({
    where: { id },
    data: { status: 'refunded', failureReason: reason ?? null },
  });
  const refundLines = order.items as Array<{ productId?: string; quantity: number }>;
  await applyRestock(tenantId, 'fnb_order', order.id, refundLines);
  return { order: updated, refundId: refundResult.id };
}

export async function listOrders(tenantId: string, q: { status?: string; propertyId?: string }) {
  return prisma.fnBOrder.findMany({
    where: {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.propertyId ? { propertyId: q.propertyId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}
