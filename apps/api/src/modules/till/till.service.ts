/* apps/api/src/modules/till/till.service.ts — F5 native till.
 * Open checks, line items, split-by-move, comps with reversal, tenders on
 * close (cash/card/voucher/room — room posts to the reservation folio),
 * and cash-up sessions with variance. Scalar-FK models, ChatThread pattern. */
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { applySale } from '../stock/stock.service.js';
import bcrypt from 'bcryptjs';
import { logAuditEvent } from '../audit/audit.service.js';

const r2 = (n: number) => Math.round(n * 100) / 100;

async function recompute(checkId: string) {
  const items = await prisma.tillCheckItem.findMany({ where: { checkId, reversed: false } });
  const charges = r2(items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0));
  const comps = r2(
    items.filter((i) => i.comped).reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0)
  );
  await prisma.tillCheck.update({
    where: { id: checkId },
    data: { totalCharges: charges, totalComps: comps },
  });
}

const getOpenCheck = async (tenantId: string, checkId: string) => {
  const check = await prisma.tillCheck.findFirst({ where: { id: checkId, tenantId } });
  if (!check) throw new AppError(404, 'Check not found', 'NOT_FOUND');
  if (check.status !== 'open') {
    throw new AppError(409, `Check is ${check.status} — immutable`, 'CHECK_CLOSED');
  }
  return check;
};

export async function openCheck(
  tenantId: string,
  input: { propertyId: string; label: string; userId: string }
) {
  return prisma.tillCheck.create({
    data: {
      tenantId,
      propertyId: input.propertyId,
      label: input.label,
      status: 'open',
      openedById: input.userId,
    },
  });
}

export async function addItem(
  tenantId: string,
  checkId: string,
  input: {
    productId?: string;
    name?: string;
    unitPrice?: number;
    quantity?: number;
    seat?: number;
  }
) {
  await getOpenCheck(tenantId, checkId);
  let name = input.name ?? '';
  let unitPrice = input.unitPrice ?? 0;
  if (input.productId) {
    const p = await prisma.upsellProduct.findFirst({
      where: { id: input.productId, tenantId, status: 'active' },
    });
    if (!p) throw new AppError(400, 'Item not on the catalog', 'VALIDATION_ERROR');
    name = p.name;
    if (!unitPrice) unitPrice = Number(p.price);
  }
  if (!name || !Number.isFinite(unitPrice) || unitPrice < 0) {
    throw new AppError(400, 'A name and a non-negative price are required', 'VALIDATION_ERROR');
  }
  const item = await prisma.tillCheckItem.create({
    data: {
      tenantId,
      checkId,
      productId: input.productId ?? null,
      name,
      unitPrice: new Prisma.Decimal(unitPrice.toFixed(2)),
      quantity: Math.max(1, Math.min(50, Math.floor(input.quantity ?? 1))),
      seat: Math.max(1, Math.min(99, Math.floor(input.seat ?? 1))),
    },
  });
  await recompute(checkId);
  return item;
}

/* Split: move a line to another OPEN check (same property). */
export async function moveItem(tenantId: string, itemId: string, toCheckId: string) {
  const item = await prisma.tillCheckItem.findFirst({ where: { id: itemId, tenantId } });
  if (!item) throw new AppError(404, 'Item not found', 'NOT_FOUND');
  const to = await getOpenCheck(tenantId, toCheckId);
  const from = await prisma.tillCheck.findFirst({ where: { id: item.checkId, tenantId } });
  if (!from || from.propertyId !== to.propertyId) {
    throw new AppError(409, 'Checks belong to different properties', 'CROSS_PROPERTY');
  }
  await prisma.tillCheckItem.update({ where: { id: itemId }, data: { checkId: toCheckId } });
  await recompute(item.checkId);
  await recompute(toCheckId);
  return prisma.tillCheckItem.findFirst({ where: { id: itemId } });
}

/* Comp with reversal: flag + reason; totals shift; reversible until close. */
export async function compItem(tenantId: string, itemId: string, reason: string) {
  const item = await prisma.tillCheckItem.findFirst({ where: { id: itemId, tenantId } });
  if (!item) throw new AppError(404, 'Item not found', 'NOT_FOUND');
  await getOpenCheck(tenantId, item.checkId);
  const updated = await prisma.tillCheckItem.update({
    where: { id: itemId },
    data: { comped: true, compReason: reason },
  });
  await recompute(item.checkId);
  return updated;
}

export async function reverseComp(tenantId: string, itemId: string) {
  const item = await prisma.tillCheckItem.findFirst({ where: { id: itemId, tenantId } });
  if (!item) throw new AppError(404, 'Item not found', 'NOT_FOUND');
  await getOpenCheck(tenantId, item.checkId);
  const updated = await prisma.tillCheckItem.update({
    where: { id: itemId },
    data: { comped: false, compReason: null },
  });
  await recompute(item.checkId);
  return updated;
}

const toMinor = (major: number) => Math.round(major * 100);

/* Close (A4/A5/A7): ONE transaction. The check is claimed open→closing
 * conditionally — exactly one concurrent close wins, the loser 409s (the
 * claim is the idempotency anchor: tenders, folio, stock and status all post
 * inside the same transaction). Room tenders require an in-house,
 * same-property reservation with an open folio; every refusal is audited.
 * A fully-comped check closes zero-value with a reason + manager permission,
 * and the dining table holding the check is freed on close. */
export async function closeCheck(
  tenantId: string,
  checkId: string,
  payments: Array<{
    method: 'cash' | 'card' | 'voucher' | 'room';
    amountMinor: number;
    reservationId?: string;
  }>,
  opts?: { reason?: string; actor?: { id: string; role: string } }
) {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.tillCheck.updateMany({
      where: { id: checkId, tenantId, status: 'open' },
      data: { status: 'closing' },
    });
    if (claimed.count === 0) {
      const cur = await tx.tillCheck.findFirst({ where: { id: checkId, tenantId } });
      if (!cur) throw new AppError(404, 'Check not found', 'NOT_FOUND');
      throw new AppError(409, `Check is ${cur.status} — immutable`, 'CHECK_CLOSED');
    }
    const check = await tx.tillCheck.findFirstOrThrow({ where: { id: checkId } });
    const payable = r2(
      Number(check.totalCharges) - Number(check.totalComps) - check.discountMinor / 100
    );
    const tendered = (payments ?? []).reduce((s, p) => s + p.amountMinor, 0);

    if (payable <= 0) {
      const canZeroClose =
        Boolean(opts?.reason) &&
        Boolean(opts?.actor) &&
        ['owner', 'admin', 'manager'].includes(opts!.actor!.role);
      if (!canZeroClose) {
        throw new AppError(
          409,
          'Nothing to settle — a zero-value close needs a reason and manager permission',
          'NOTHING_DUE'
        );
      }
    }
    if (tendered !== toMinor(payable)) {
      throw new AppError(
        409,
        `Tenders must equal the payable R ${payable.toFixed(2)} (got R ${(tendered / 100).toFixed(2)})`,
        'TENDER_MISMATCH'
      );
    }

    const folioItemIds: string[] = [];
    for (const p of payments) {
      let folioItemId: string | null = null;
      if (p.method === 'room') {
        if (!p.reservationId)
          throw new AppError(400, 'room tender needs a reservationId', 'VALIDATION_ERROR');
        const reservation = await tx.reservation.findFirst({
          where: { id: p.reservationId, tenantId },
          include: { folios: { take: 1 } },
        });
        function refuse(code: string, description: string): never {
          void logAuditEvent({
            tenantId,
            action: 'room_tender_refused',
            category: 'till',
            label: 'Room tender refused',
            description,
            entityType: 'till_check',
            entityId: checkId,
            propertyId: check.propertyId,
            severity: 'medium',
            metadata: { code, reservationId: p.reservationId, amountMinor: p.amountMinor },
          });
          throw new AppError(409, description, code);
        }
        if (!reservation) refuse('NOT_FOUND', 'Room tender refused — reservation not found');
        if (reservation.status !== 'checked_in')
          refuse(
            'NOT_IN_HOUSE',
            `Room tender refused — reservation is ${reservation.status} (must be checked in)`
          );
        if (reservation.propertyId !== check.propertyId)
          refuse('CROSS_PROPERTY', 'Room tender refused — reservation belongs to another property');
        const folio = reservation.folios[0];
        if (!folio) refuse('NO_FOLIO', 'Room tender refused — reservation has no folio');
        if (folio.status !== 'open')
          refuse('FOLIO_CLOSED', `Room tender refused — folio is ${folio.status}`);
        const fi = await tx.folioItem.create({
          data: {
            folioId: folio.id,
            type: 'fnb_till',
            description: `Bar/restaurant — check ${check.label}`,
            amount: new Prisma.Decimal((p.amountMinor / 100).toFixed(2)),
            consumedAt: new Date(),
          },
        });
        const agg = await tx.folioItem.aggregate({
          where: { folioId: folio.id },
          _sum: { amount: true },
        });
        await tx.folio.update({
          where: { id: folio.id },
          data: { totalCharges: agg._sum.amount ?? 0 },
        });
        folioItemId = fi.id;
        folioItemIds.push(fi.id);
      }
      await tx.tillPayment.create({
        data: { tenantId, checkId, method: p.method, amountMinor: p.amountMinor, folioItemId },
      });
    }
    // F6/A8: recipe stock deduction rides the SAME transaction and is
    // idempotent per ingredient — a retried close can never double-deduct.
    const soldLines = await tx.tillCheckItem.findMany({
      where: { checkId, reversed: false, comped: false },
      select: { productId: true, quantity: true },
    });
    await applySale(tenantId, 'till_check', checkId, soldLines, opts?.actor?.id, tx);

    // A7: free the dining table that held this check.
    await tx.fnBTable.updateMany({
      where: { tenantId, checkId },
      data: { checkId: null, status: 'free' },
    });

    const closed = await tx.tillCheck.update({
      where: { id: checkId },
      data: { status: 'closed', closedAt: new Date() },
    });
    return { check: closed, folioItemIds };
  });
}

export async function listChecks(tenantId: string, q: { propertyId?: string; status?: string }) {
  const checks = await prisma.tillCheck.findMany({
    where: {
      tenantId,
      ...(q.propertyId ? { propertyId: q.propertyId } : {}),
      ...(q.status ? { status: q.status } : {}),
    },
    orderBy: { openedAt: 'desc' },
    take: 200,
  });
  const out = [];
  for (const c of checks) {
    const items = await prisma.tillCheckItem.findMany({
      where: { checkId: c.id, reversed: false },
    });
    const payments = await prisma.tillPayment.findMany({ where: { checkId: c.id } });
    out.push({
      ...c,
      totalCharges: Number(c.totalCharges),
      totalComps: Number(c.totalComps),
      items,
      payments,
    });
  }
  return out;
}

/* Cash-up: expected = float + cash tenders since the session opened. */
export async function openSession(
  tenantId: string,
  input: { propertyId: string; openingFloatMinor: number; userId: string }
) {
  const existing = await prisma.tillSession.findFirst({
    where: { tenantId, propertyId: input.propertyId, status: 'open' },
  });
  if (existing)
    throw new AppError(409, 'A session is already open — close it first', 'SESSION_OPEN');
  return prisma.tillSession.create({
    data: {
      tenantId,
      propertyId: input.propertyId,
      openedById: input.userId,
      openingFloatMinor: input.openingFloatMinor,
      status: 'open',
    },
  });
}

export async function closeSession(tenantId: string, sessionId: string, countedCashMinor: number) {
  const session = await prisma.tillSession.findFirst({ where: { id: sessionId, tenantId } });
  if (!session) throw new AppError(404, 'Session not found', 'NOT_FOUND');
  if (session.status !== 'open')
    throw new AppError(409, 'Session already closed', 'SESSION_CLOSED');

  const checks = await prisma.tillCheck.findMany({
    where: {
      tenantId,
      propertyId: session.propertyId,
      status: 'closed',
      closedAt: { gte: session.openedAt },
    },
    select: { id: true },
  });
  const cashAgg = await prisma.tillPayment.aggregate({
    where: { tenantId, checkId: { in: checks.map((c) => c.id) }, method: 'cash' },
    _sum: { amountMinor: true },
  });
  const expected = session.openingFloatMinor + (cashAgg._sum.amountMinor ?? 0);
  const variance = countedCashMinor - expected;
  return prisma.tillSession.update({
    where: { id: sessionId },
    data: {
      status: 'closed',
      closedAt: new Date(),
      countedCashMinor,
      expectedCashMinor: expected,
      varianceMinor: variance,
    },
  });
}

export async function listSessions(tenantId: string, propertyId?: string) {
  const rows = await prisma.tillSession.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { openedAt: 'desc' },
    take: 50,
  });
  return rows;
}

// F6-04 front desk cash-and-card panel: the current open till session plus
// today's folio tenders split by tender type. Read-only.
export async function frontDeskSummary(tenantId: string, propertyId: string) {
  const session = await prisma.tillSession.findFirst({
    where: { tenantId, propertyId, status: 'open' },
  });
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const items = await prisma.folioItem.findMany({
    where: {
      type: 'payment',
      postedAt: { gte: start },
      folio: { reservation: { tenantId, propertyId } },
    },
    select: { description: true, amount: true },
  });
  let todayCashMinor = 0;
  let todayCardMinor = 0;
  let paymentCount = 0;
  for (const item of items) {
    paymentCount += 1;
    const minor = Math.round(Math.abs(Number(item.amount)) * 100);
    if (item.description === 'cash payment') todayCashMinor += minor;
    else if (item.description === 'card payment') todayCardMinor += minor;
  }
  return { session, todayCashMinor, todayCardMinor, paymentCount };
}

/* ─── 9A W1: per-seat and equal-share splits ───
 * Shares are COMPUTED (nothing mutates until a share settles). Settlement
 * rides the existing TillPayment flow: one atomic claim per share, and the
 * check closes itself through the same stock/table/status semantics as a
 * full close once the last share lands. */
const settledMinor = async (checkId: string, tx?: Prisma.TransactionClient) =>
  (
    await (tx ?? prisma).tillPayment.aggregate({
      where: { checkId },
      _sum: { amountMinor: true },
    })
  )._sum.amountMinor ?? 0;

async function payableMinorOf(
  tenantId: string,
  checkId: string,
  tx?: Prisma.TransactionClient
): Promise<number> {
  const c = await (tx ?? prisma).tillCheck.findFirst({ where: { id: checkId, tenantId } });
  if (!c) throw new AppError(404, 'Check not found', 'NOT_FOUND');
  return toMinor(r2(Number(c.totalCharges) - Number(c.totalComps))) - c.discountMinor;
}

export async function computeShares(
  tenantId: string,
  checkId: string,
  type: 'by_seat' | 'equal',
  ways?: number
) {
  const check = await prisma.tillCheck.findFirst({ where: { id: checkId, tenantId } });
  if (!check) throw new AppError(404, 'Check not found', 'NOT_FOUND');
  const items = await prisma.tillCheckItem.findMany({
    where: { checkId, reversed: false, comped: false },
  });
  const outstanding = (await payableMinorOf(tenantId, checkId)) - (await settledMinor(checkId));

  const groups = new Map<
    number,
    { items: Array<{ name: string; quantity: number; lineMinor: number }>; totalMinor: number }
  >();
  const push = (seat: number, item: { name: string; quantity: number; lineMinor: number }) => {
    const g = groups.get(seat) ?? { items: [], totalMinor: 0 };
    g.items.push(item);
    g.totalMinor += item.lineMinor;
    groups.set(seat, g);
  };
  if (type === 'by_seat') {
    for (const it of items) {
      push(it.seat, {
        name: it.name,
        quantity: it.quantity,
        lineMinor: toMinor(r2(Number(it.unitPrice) * it.quantity)),
      });
    }
  } else {
    const n = Math.max(2, Math.min(12, Math.floor(ways ?? 2)));
    const base = Math.floor(outstanding / n);
    const remainder = outstanding - base * n; // cent remainder rides share 1
    for (let i = 1; i <= n; i++) {
      groups.set(i, { items: [], totalMinor: base + (i === 1 ? remainder : 0) });
    }
  }
  const shares = [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([seat, g]) => ({ seat, totalMinor: g.totalMinor, items: g.items }));
  return { checkId, payableMinor: outstanding, shares };
}

export async function settleShare(
  tenantId: string,
  checkId: string,
  share: number,
  payments: Array<{ method: 'cash' | 'card' | 'voucher' | 'room'; amountMinor: number }>,
  actor?: { id: string; role: string }
) {
  return prisma.$transaction(async (tx) => {
    const check = await getOpenCheck(tenantId, checkId);
    const expected = await computeShareMinor(tx, check, share);
    const tendered = (payments ?? []).reduce((s2, p) => s2 + p.amountMinor, 0);
    if (tendered !== expected) {
      throw new AppError(
        409,
        `Share ${share} is R ${(expected / 100).toFixed(2)} — tendered R ${(tendered / 100).toFixed(2)}`,
        'TENDER_MISMATCH'
      );
    }
    if (expected <= 0) {
      throw new AppError(409, `Share ${share} is already settled`, 'SHARE_SETTLED');
    }
    for (const p of payments) {
      await tx.tillPayment.create({
        data: { tenantId, checkId, method: p.method, amountMinor: p.amountMinor, share },
      });
    }
    const total = await settledMinor(checkId, tx);
    const payable = await payableMinorOf(tenantId, checkId, tx);
    let closed = false;
    if (total >= payable) {
      // Final share: run the same stock/table/status finalisers as closeCheck.
      const soldLines = await tx.tillCheckItem.findMany({
        where: { checkId, reversed: false, comped: false },
        select: { productId: true, quantity: true },
      });
      await applySale(tenantId, 'till_check', checkId, soldLines, actor?.id, tx);
      await tx.fnBTable.updateMany({
        where: { tenantId, checkId },
        data: { checkId: null, status: 'free' },
      });
      await tx.tillCheck.update({
        where: { id: checkId },
        data: { status: 'closed', closedAt: new Date() },
      });
      closed = true;
    }
    return {
      checkId,
      share,
      settledMinor: expected,
      remainingMinor: Math.max(0, payable - total),
      closed,
    };
  });
}

async function computeShareMinor(
  tx: Prisma.TransactionClient,
  check: { id: string },
  share: number
): Promise<number> {
  const items = await tx.tillCheckItem.findMany({
    where: { checkId: check.id, reversed: false, comped: false },
  });
  const bySeat = new Map<number, number>();
  for (const it of items) {
    bySeat.set(
      it.seat,
      (bySeat.get(it.seat) ?? 0) + toMinor(r2(Number(it.unitPrice) * it.quantity))
    );
  }
  const payable =
    toMinor(
      Number((await tx.tillCheck.findFirstOrThrow({ where: { id: check.id } })).totalCharges) -
        Number((await tx.tillCheck.findFirstOrThrow({ where: { id: check.id } })).totalComps)
    ) - (await tx.tillCheck.findFirstOrThrow({ where: { id: check.id } })).discountMinor;
  const seats = [...bySeat.keys()].sort((a, b) => a - b);
  if (seats.length === 0) return 0;
  const perSeat = seats.map((seat) => bySeat.get(seat) ?? 0);
  const itemsTotal = perSeat.reduce((a, b) => a + b, 0);
  // Discounts/comp-settlements shrink proportionally when items don't cover
  // the whole payable; a share's outstanding = its fraction of what's left.
  const scale = itemsTotal > 0 && payable !== itemsTotal ? payable / itemsTotal : 1;
  const idx = seats.indexOf(share);
  if (idx === -1) return 0;
  const raw = Math.round(perSeat[idx] * scale);
  const already = await settledForSeat(tx, check.id, share);
  return Math.max(0, raw - already);
}

async function settledForSeat(tx: Prisma.TransactionClient, checkId: string, share: number) {
  return (
    (
      await tx.tillPayment.aggregate({
        where: { checkId, share },
        _sum: { amountMinor: true },
      })
    )._sum.amountMinor ?? 0
  );
}

/* ─── 9A W2: manager-PIN approvals ───
 * PINs are bcrypt hashes, per user, tenant-scoped. Any staff member sets
 * their OWN pin; approvals verify a MANAGER/OWNER/ADMIN pin and audit the
 * pin owner as the actor. Plaintext never persists. */
export async function setMyPin(tenantId: string, userId: string, pin: string) {
  if (typeof pin !== 'string' || pin.length < 4 || pin.length > 64) {
    throw new AppError(400, 'PIN must be 4-64 characters', 'VALIDATION_ERROR');
  }
  const pinHash = await bcrypt.hash(pin, 10);
  const existing = await prisma.staffPin.findFirst({ where: { tenantId, userId } });
  if (existing) {
    return prisma.staffPin.update({ where: { id: existing.id }, data: { pinHash } });
  }
  return prisma.staffPin.create({ data: { tenantId, userId, pinHash } });
}

export async function verifyManagerPin(tenantId: string, pin: string) {
  if (!pin) throw new AppError(400, 'A manager PIN is required', 'PIN_REQUIRED');
  const approvers = await prisma.user.findMany({
    where: { tenantId, status: 'active', role: { in: ['owner', 'admin', 'manager'] } },
    select: { id: true, firstName: true, lastName: true, role: true, staffPins: true },
  });
  for (const u of approvers) {
    for (const sp of u.staffPins) {
      if (await bcrypt.compare(pin, sp.pinHash)) {
        return {
          id: u.id,
          name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.role,
          role: u.role,
        };
      }
    }
  }
  throw new AppError(403, 'Manager PIN rejected', 'PIN_REJECTED');
}

async function auditApproval(
  tenantId: string,
  action: string,
  checkId: string,
  propertyId: string,
  reason: string,
  approver: { id: string; name: string },
  operatorId?: string
) {
  await logAuditEvent({
    tenantId,
    action,
    category: 'till',
    label: action.replace(/_/g, ' '),
    description: `${reason} (approved by ${approver.name})`,
    entityType: 'till_check',
    entityId: checkId,
    propertyId,
    severity: 'medium',
    metadata: {
      reason,
      approverId: approver.id,
      actor: approver.name,
      operatorId: operatorId ?? null,
    },
  });
}

export async function discountCheck(
  tenantId: string,
  checkId: string,
  input: { amountMinor: number; reason: string; pin: string },
  operatorId?: string
) {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new AppError(400, 'amountMinor must be a positive integer', 'VALIDATION_ERROR');
  }
  const approver = await verifyManagerPin(tenantId, input.pin);
  const check = await getOpenCheck(tenantId, checkId);
  await prisma.tillCheck.update({
    where: { id: checkId },
    data: { discountMinor: { increment: input.amountMinor } },
  });
  await recompute(checkId);
  await auditApproval(
    tenantId,
    'till_discount',
    checkId,
    check.propertyId,
    input.reason,
    approver,
    operatorId
  );
  return prisma.tillCheck.findFirst({ where: { id: checkId, tenantId } });
}

export async function reopenCheck(
  tenantId: string,
  checkId: string,
  input: { pin: string; reason: string },
  operatorId?: string
) {
  const approver = await verifyManagerPin(tenantId, input.pin);
  const check = await prisma.tillCheck.findFirst({ where: { id: checkId, tenantId } });
  if (!check) throw new AppError(404, 'Check not found', 'NOT_FOUND');
  if (check.status !== 'closed') {
    throw new AppError(409, `Check is ${check.status} — only closed checks reopen`, 'NOT_CLOSED');
  }
  const updated = await prisma.tillCheck.update({
    where: { id: checkId },
    data: { status: 'open', closedAt: null },
  });
  await auditApproval(
    tenantId,
    'till_reopen',
    checkId,
    check.propertyId,
    input.reason,
    approver,
    operatorId
  );
  return updated;
}

export async function transferCheck(
  tenantId: string,
  checkId: string,
  input: { toTableId: string; pin: string; reason: string },
  operatorId?: string
) {
  const approver = await verifyManagerPin(tenantId, input.pin);
  const check = await getOpenCheck(tenantId, checkId);
  const to = await prisma.fnBTable.findFirst({ where: { id: input.toTableId, tenantId } });
  if (!to) throw new AppError(404, 'Table not found', 'NOT_FOUND');
  if (to.propertyId !== check.propertyId) {
    throw new AppError(409, 'Tables belong to different properties', 'CROSS_PROPERTY');
  }
  if (to.checkId && to.checkId !== checkId) {
    throw new AppError(409, 'Target table is occupied', 'TABLE_OCCUPIED');
  }
  await prisma.fnBTable.updateMany({
    where: { tenantId, checkId },
    data: { checkId: null, status: 'free' },
  });
  await prisma.fnBTable.update({
    where: { id: to.id },
    data: { checkId, status: 'occupied' },
  });
  await auditApproval(
    tenantId,
    'till_transfer',
    checkId,
    check.propertyId,
    input.reason,
    approver,
    operatorId
  );
  return prisma.fnBTable.findFirst({ where: { id: to.id } });
}

/* ─── 9A W3: guest card ───
 * Links an open check to an EXPLICIT in-house reservation folio through the
 * F9-01-normalised charge path. Stay phase enforced by the F7-04 rule
 * (assertStayRequestsOpen) — 409 PHASE_BLOCKED {phase, reason} otherwise. */
export async function guestCard(
  tenantId: string,
  checkId: string,
  input: { folioId: string },
  actor?: { id: string; role: string }
) {
  if (!input.folioId) {
    throw new AppError(400, 'folioId is required — never auto-select a folio', 'VALIDATION_ERROR');
  }
  await getOpenCheck(tenantId, checkId);
  const folio = await prisma.folio.findFirst({
    where: { id: input.folioId, tenantId },
    include: { reservation: true },
  });
  if (!folio || !folio.reservation) {
    throw new AppError(404, 'Folio not found on a reservation in this tenant', 'NOT_FOUND');
  }
  const { assertStayRequestsOpen } = await import('../guest-portal/guest-stay-actions.js');
  await assertStayRequestsOpen(folio.reservation, { kind: 'order' });
  if (folio.status !== 'open') {
    throw new AppError(409, `Folio is ${folio.status}`, 'FOLIO_CLOSED');
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.tillCheck.updateMany({
      where: { id: checkId, tenantId, status: 'open' },
      data: { status: 'closing' },
    });
    if (claimed.count === 0) {
      throw new AppError(409, `Check is closed — immutable`, 'CHECK_CLOSED');
    }
    const fresh = await tx.tillCheck.findFirstOrThrow({ where: { id: checkId } });
    const amountMinor = await payableMinorOf(tenantId, checkId, tx);
    if (amountMinor <= 0) {
      throw new AppError(409, 'Nothing to charge to the guest card', 'NOTHING_DUE');
    }
    const { postCharge } = await import('../folios/folios.service.js');
    await postCharge(
      tenantId,
      folio.id,
      {
        type: 'incidental',
        description: `Till ${fresh.label} — guest card`,
        amount: amountMinor,
        quantity: 1,
      },
      tx
    );
    await tx.tillPayment.create({
      data: { tenantId, checkId, method: 'room', amountMinor },
    });
    const soldLines = await tx.tillCheckItem.findMany({
      where: { checkId, reversed: false, comped: false },
      select: { productId: true, quantity: true },
    });
    await applySale(tenantId, 'till_check', checkId, soldLines, actor?.id, tx);
    await tx.fnBTable.updateMany({
      where: { tenantId, checkId },
      data: { checkId: null, status: 'free' },
    });
    await tx.tillCheck.update({
      where: { id: checkId },
      data: { status: 'closed', closedAt: new Date() },
    });
    return { checkId, folioId: folio.id, amountMinor };
  });
}
