/* apps/api/src/modules/guest-requests/guest-requests.service.ts — F8-02
 * Staff "Guest requests" lens backend. The aggregate reads GuestRequestClaim
 * rows (the F8-01 stay↔canonical map) and joins live canonical status, so the
 * staff view and the guest list can never drift apart. Every action dispatches
 * to the CANONICAL writer for the kind (concierge updateItem, tickets service,
 * housekeeping lifecycle per the D6 lock) — this module never re-implements a
 * domain lifecycle. Orders are read-only (kitchen flow owns them).
 */
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { updateItem } from '../concierge/concierge.service.js';
import {
  assignTask as hkAssignTask,
  startTask as hkStartTask,
  completeTask as hkCompleteTask,
  skipTask as hkSkipTask,
} from '../housekeeping/housekeeping.service.js';
import * as ticketsSvc from '../tickets/tickets.service.js';

export const REQUEST_KINDS = ['concierge', 'ticket', 'service_request', 'order'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_ACTIONS = [
  'assign',
  'ack',
  'progress',
  'complete',
  'cancel',
  'notes',
] as const;
export type RequestAction = (typeof REQUEST_ACTIONS)[number];

const OPEN_STATUSES: Record<RequestKind, string[]> = {
  ticket: ['open', 'in_progress', 'waiting_guest'],
  concierge: ['open', 'in_progress'],
  service_request: ['pending', 'in_progress'],
  order: ['received', 'preparing', 'ready'],
};

export interface StaffListQuery {
  status?: string;
  kind?: string;
  propertyId?: string;
  openOnly?: string;
  q?: string;
}

export async function listGuestRequests(tenantId: string, query: StaffListQuery) {
  const claims = await prisma.guestRequestClaim.findMany({
    where: {
      tenantId,
      ...(query.propertyId ? { propertyId: query.propertyId } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  const byKind = new Map<RequestKind, string[]>();
  for (const c of claims) {
    const list = byKind.get(c.kind as RequestKind) ?? [];
    list.push(c.canonicalId);
    byKind.set(c.kind as RequestKind, list);
  }
  const ids = (k: RequestKind) => byKind.get(k) ?? [];

  const [tickets, hkTasks, items, orders] = await Promise.all([
    ids('ticket').length
      ? prisma.ticket.findMany({
          where: { tenantId, id: { in: ids('ticket') } },
          select: { id: true, status: true, assigneeId: true },
        })
      : Promise.resolve([] as Array<{ id: string; status: string; assigneeId: string | null }>),
    ids('service_request').length
      ? prisma.housekeepingTask.findMany({
          where: { tenantId, id: { in: ids('service_request') } },
          select: { id: true, status: true, assigneeId: true },
        })
      : Promise.resolve([] as Array<{ id: string; status: string; assigneeId: string | null }>),
    ids('concierge').length
      ? prisma.conciergeItem.findMany({
          where: { tenantId, id: { in: ids('concierge') } },
          select: { id: true, status: true, assigneeId: true },
        })
      : Promise.resolve([] as Array<{ id: string; status: string; assigneeId: string | null }>),
    ids('order').length
      ? prisma.guestOrder.findMany({
          where: { tenantId, id: { in: ids('order') } },
          select: { id: true, status: true },
        })
      : Promise.resolve([] as Array<{ id: string; status: string }>),
  ]);

  const statusMap = new Map<string, { status: string; assigneeId: string | null }>();
  for (const t of tickets) statusMap.set(t.id, { status: t.status, assigneeId: t.assigneeId });
  for (const t of hkTasks) statusMap.set(t.id, { status: t.status, assigneeId: t.assigneeId });
  for (const i of items) statusMap.set(i.id, { status: i.status, assigneeId: i.assigneeId });
  for (const o of orders) statusMap.set(o.id, { status: o.status, assigneeId: null });

  // Orders are never claimed (F8-01) — surface them read-only for parity
  // with the guest list. Guest/property resolve through the reservation.
  const surfaceOrders = await prisma.guestOrder.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, status: true, reservationId: true, createdAt: true },
  });
  const orderResIds = [...new Set(surfaceOrders.map((o) => o.reservationId).filter(Boolean))];
  const orderReservations = orderResIds.length
    ? await prisma.reservation.findMany({
        where: { id: { in: orderResIds } },
        select: { id: true, guestId: true, confirmationNumber: true, propertyId: true },
      })
    : [];
  const orderResMap = new Map(orderReservations.map((r) => [r.id, r]));

  const guestIds = [
    ...new Set([...claims.map((c) => c.guestId), ...orderReservations.map((r) => r.guestId)]),
  ];
  const resIds = [...new Set(claims.map((c) => c.reservationId))];
  const propIds = [
    ...new Set([...claims.map((c) => c.propertyId), ...orderReservations.map((r) => r.propertyId)]),
  ];
  const [guests, reservations, properties] = await Promise.all([
    guestIds.length
      ? prisma.guest.findMany({
          where: { id: { in: guestIds } },
          select: { id: true, firstName: true, lastName: true },
        })
      : Promise.resolve([] as Array<{ id: string; firstName: string; lastName: string }>),
    resIds.length
      ? prisma.reservation.findMany({
          where: { id: { in: resIds } },
          select: { id: true, confirmationNumber: true },
        })
      : Promise.resolve([] as Array<{ id: string; confirmationNumber: string }>),
    propIds.length
      ? prisma.property.findMany({
          where: { id: { in: propIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([] as Array<{ id: string; name: string }>),
  ]);
  const guestMap = new Map(guests.map((g) => [g.id, g]));
  const resMap = new Map(reservations.map((r) => [r.id, r]));
  const propMap = new Map(properties.map((p) => [p.id, p]));

  const nonTicketIds = claims.filter((c) => c.kind !== 'ticket').map((c) => c.canonicalId);
  const ticketIds = claims.filter((c) => c.kind === 'ticket').map((c) => c.canonicalId);
  const [noteGroups, msgGroups] = await Promise.all([
    nonTicketIds.length
      ? prisma.guestRequestNote.groupBy({
          by: ['canonicalId'],
          where: { tenantId, canonicalId: { in: nonTicketIds } },
          _count: { canonicalId: true },
        })
      : Promise.resolve([] as Array<{ canonicalId: string; _count: { canonicalId: number } }>),
    ticketIds.length
      ? prisma.ticketMessage.groupBy({
          by: ['ticketId'],
          where: { ticketId: { in: ticketIds }, isInternal: true },
          _count: { ticketId: true },
        })
      : Promise.resolve([] as Array<{ ticketId: string; _count: { ticketId: number } }>),
  ]);
  const noteCount = new Map<string, number>([
    ...noteGroups.map((g) => [g.canonicalId, g._count.canonicalId] as const),
    ...msgGroups.map((g) => [g.ticketId, g._count.ticketId] as const),
  ]);

  const rows = claims.map((c) => {
    const live = statusMap.get(c.canonicalId);
    return {
      claimId: c.id,
      canonicalRef: { kind: c.kind, id: c.canonicalId },
      title: c.title,
      type: c.type ?? undefined,
      status: live?.status ?? 'unknown',
      assigneeId: live?.assigneeId ?? null,
      guest: guestMap.get(c.guestId) ?? null,
      confirmationNumber: resMap.get(c.reservationId)?.confirmationNumber ?? null,
      propertyName: propMap.get(c.propertyId)?.name ?? null,
      internalNotesCount: noteCount.get(c.canonicalId) ?? 0,
      createdAt: c.createdAt,
    };
  });

  const orderRows = surfaceOrders.map((o) => {
    const res = orderResMap.get(o.reservationId);
    return {
      claimId: null,
      canonicalRef: { kind: 'order' as const, id: o.id },
      title: 'Room service order',
      type: undefined as string | undefined,
      status: o.status,
      assigneeId: null,
      guest: res ? (guestMap.get(res.guestId) ?? null) : null,
      confirmationNumber: res?.confirmationNumber ?? null,
      propertyName: res ? (propMap.get(res.propertyId)?.name ?? null) : null,
      internalNotesCount: 0,
      createdAt: o.createdAt,
    };
  });

  const combined = [...rows, ...orderRows].sort(
    (a, b) => Number(b.createdAt) - Number(a.createdAt)
  );

  return combined.filter((r) => {
    if (
      query.openOnly === 'true' &&
      !OPEN_STATUSES[r.canonicalRef.kind as RequestKind]?.includes(r.status)
    )
      return false;
    if (query.propertyId && !claims.some((c) => c.propertyId === query.propertyId)) return false;
    if (query.propertyId) {
      const claimHit = claims.some((c) => c.propertyId === query.propertyId);
      void claimHit;
    }
    if (query.status && r.status !== query.status) return false;
    if (query.q && !r.title.toLowerCase().includes(query.q.toLowerCase())) return false;
    return true;
  });
}

function noteBody(body: any): string {
  const text = body?.body;
  if (typeof text !== 'string' || !text.trim()) {
    throw new AppError(400, 'Note body is required', 'VALIDATION_ERROR');
  }
  return text.trim().slice(0, 2000);
}

async function addNote(
  tenantId: string,
  claim: { propertyId: string; kind: string; canonicalId: string },
  userId: string,
  body: any
) {
  await prisma.guestRequestNote.create({
    data: {
      tenantId,
      propertyId: claim.propertyId,
      kind: claim.kind,
      canonicalId: claim.canonicalId,
      authorId: userId,
      body: noteBody(body),
    },
  });
}

async function idempotentStart(tenantId: string, id: string) {
  try {
    await hkStartTask(tenantId, id);
  } catch (err) {
    if (err instanceof AppError && err.code === 'CONFLICT') return;
    throw err;
  }
}

async function idempotentComplete(tenantId: string, id: string) {
  try {
    await hkCompleteTask(tenantId, id, {});
  } catch (err) {
    if (err instanceof AppError && err.code === 'CONFLICT') return;
    throw err;
  }
}

async function auditAction(
  req: any,
  tenantId: string,
  userId: string,
  action: RequestAction,
  kind: string,
  id: string,
  propertyId: string | null
) {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId,
        userId,
        action: `guest_request.${action}`,
        entity: 'guest_request',
        entityId: id,
        propertyId: propertyId ?? undefined,
        metadata: { kind },
        ipAddress: req?.ip ?? null,
        userAgent: req?.get?.('user-agent') ?? null,
      },
    });
  } catch (err) {
    logger.warn({ err }, 'guest_request audit write failed');
  }
}

async function notifyGuest(
  tenantId: string,
  claim: { guestId: string; title: string },
  kind: RequestKind,
  id: string,
  past: 'completed' | 'cancelled'
) {
  try {
    await prisma.notification.create({
      data: {
        tenantId,
        guestId: claim.guestId,
        type: 'guest_request',
        category: 'service',
        title: `Request ${past}: ${claim.title}`.slice(0, 200),
        message: claim.title.slice(0, 140),
        actionUrl: '/guest-portal/stay',
        entityType: kind,
        entityId: id,
      },
    });
  } catch (err) {
    logger.warn({ err }, 'guest_request notification write failed');
  }
}

export async function dispatchAction(
  tenantId: string,
  userId: string,
  kind: RequestKind,
  id: string,
  action: RequestAction,
  body: any,
  req: any
) {
  if (kind === 'order') {
    throw new AppError(
      409,
      'Guest orders are read-only in the staff lens — the kitchen flow owns them',
      'INVALID_ACTION'
    );
  }

  const claim = await prisma.guestRequestClaim.findFirst({
    where: { tenantId, canonicalId: id, kind },
  });
  if (!claim) throw new AppError(404, 'Guest request not found', 'GUEST_REQUEST_NOT_FOUND');

  const name = req?.auth?.email || 'Staff';
  let past: 'completed' | 'cancelled' | null = null;

  if (action === 'notes') {
    if (kind === 'ticket') {
      await ticketsSvc.addComment(tenantId, id, userId, name, noteBody(body), true, req);
    } else {
      await addNote(tenantId, claim, userId, body);
    }
  } else if (kind === 'concierge') {
    if (action === 'assign') {
      if (!body?.assigneeId) throw new AppError(400, 'assigneeId is required', 'VALIDATION_ERROR');
      await updateItem(tenantId, userId, id, { assigneeId: body.assigneeId });
    } else if (action === 'ack' || action === 'progress') {
      await updateItem(tenantId, userId, id, { status: 'in_progress' });
    } else if (action === 'complete') {
      await updateItem(tenantId, userId, id, { status: 'done' });
      past = 'completed';
    } else if (action === 'cancel') {
      await updateItem(tenantId, userId, id, { status: 'cancelled' });
      past = 'cancelled';
    }
  } else if (kind === 'ticket') {
    if (action === 'assign') {
      if (!body?.assigneeId) throw new AppError(400, 'assigneeId is required', 'VALIDATION_ERROR');
      await ticketsSvc.assignTicket(tenantId, id, body.assigneeId, req);
    } else if (action === 'ack' || action === 'progress') {
      await ticketsSvc.updateTicket(tenantId, id, { status: 'in_progress' }, req);
    } else if (action === 'complete') {
      await ticketsSvc.updateTicket(tenantId, id, { status: 'resolved' }, req);
      past = 'completed';
    } else if (action === 'cancel') {
      await ticketsSvc.closeTicket(tenantId, id, req);
      past = 'cancelled';
    }
  } else {
    if (action === 'assign') {
      if (!body?.assigneeId) throw new AppError(400, 'assigneeId is required', 'VALIDATION_ERROR');
      await hkAssignTask(tenantId, id, body.assigneeId);
    } else if (action === 'ack' || action === 'progress') {
      await idempotentStart(tenantId, id);
    } else if (action === 'complete') {
      await idempotentComplete(tenantId, id);
      past = 'completed';
    } else if (action === 'cancel') {
      await hkSkipTask(tenantId, id, body?.reason ?? undefined);
      past = 'cancelled';
    }
  }

  await auditAction(req, tenantId, userId, action, kind, id, claim.propertyId);
  if (past) await notifyGuest(tenantId, claim, kind, id, past);

  return { ok: true as const, action, id };
}

export async function listNotes(tenantId: string, kind: RequestKind, id: string) {
  if (kind === 'ticket') {
    return prisma.ticketMessage.findMany({
      where: { ticketId: id, isInternal: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, body: true, authorName: true, createdAt: true },
    });
  }
  return prisma.guestRequestNote.findMany({
    where: { tenantId, canonicalId: id },
    orderBy: { createdAt: 'asc' },
    select: { id: true, body: true, authorId: true, createdAt: true },
  });
}
