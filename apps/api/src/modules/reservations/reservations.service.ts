import { z } from 'zod';
import { prisma } from '../../common/prisma.js';
import { resolveAuditPropertyId } from '../audit/audit-property.js';
import { AppError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { paginate, paginationSchema, skipTake } from '../../common/pagination.js';
import { broadcastAuditEvent } from '../audit/audit.events.js';
import { sendReservationConfirmation } from '../notifications/transactional.service.js';
import { getQuote } from '../rates/pricing-rules.service.js';
import { assertSellable } from '../inventory/inventory.service.js';
import { refreshInventoryCache } from '../inventory/inventory.cache.js';
import {
  broadcastReservationCreated,
  broadcastReservationUpdated,
  broadcastReservationCheckedIn,
  broadcastReservationCheckedOut,
  broadcastReservationCancelled,
  type ReservationEventPayload,
} from './reservation.events.js';

export const reservationCreateSchema = z.object({
  propertyId: z.string(),
  guestId: z.string(),
  arrivalDate: z.coerce.date(),
  departureDate: z.coerce.date(),
  nights: z.number().int().min(1),
  adults: z.number().int().min(1).default(1),
  children: z.number().int().min(0).default(0),
  notes: z.string().optional(),
  roomTypeId: z.string().optional(),
  roomId: z.string().optional(),
  // F6-04 multi-room create: book several concrete rooms on one reservation.
  roomIds: z.array(z.string().min(1)).min(1).max(20).optional(),
  rate: z.number().min(0).optional(),
  source: z
    .enum(['direct', 'bookingcom', 'expedia', 'walkin', 'phone', 'email', 'google_hotel_ads'])
    .default('direct'),
  // R1 completeness fields
  ratePlanId: z.string().optional(),
  eta: z.string().optional(),
  specialRequests: z.string().optional(),
  marketSegment: z.string().optional(),
  guaranteed: z.boolean().optional(),
  houseUse: z.boolean().optional(),
  // F6-04 double-submit replay key (GuestRequestClaim pattern; optional).
  clientMutationId: z.string().min(8).max(64).optional(),
});

export const reservationUpdateSchema = z.object({
  arrivalDate: z.coerce.date().optional(),
  departureDate: z.coerce.date().optional(),
  adults: z.number().int().min(1).optional(),
  children: z.number().int().min(0).optional(),
  notes: z.string().optional(),
  source: z
    .enum(['direct', 'bookingcom', 'expedia', 'walkin', 'phone', 'email', 'google_hotel_ads'])
    .optional(),
  roomId: z.string().optional(),
  rate: z.number().min(0).optional(),
  ratePlanId: z.string().optional(),
  eta: z.string().optional(),
  specialRequests: z.string().optional(),
  marketSegment: z.string().optional(),
  guaranteed: z.boolean().optional(),
  houseUse: z.boolean().optional(),
  doNotMove: z.boolean().optional(),
  fixedRoom: z.boolean().optional(),
});

export const dateChangeQuoteSchema = z.object({
  arrivalDate: z.coerce.date(),
  departureDate: z.coerce.date(),
});

export const dateChangeCommitSchema = z.object({
  quoteId: z.string().min(1),
  version: z.number().int().min(1),
});

export type DateChangeQuoteInput = z.infer<typeof dateChangeQuoteSchema>;
export type DateChangeCommitInput = z.infer<typeof dateChangeCommitSchema>;

export const assignRoomSchema = z.object({
  roomId: z.string().min(1),
  rate: z.number().min(0).optional(),
});

export const createTraceSchema = z.object({
  body: z.string().min(1),
  department: z.string().default('front_desk'),
  dueAt: z.coerce.date().optional(),
});

export const addCompanionSchema = z.object({
  guestId: z.string().optional(),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  relationship: z.string().optional(),
  sharesFolio: z.boolean().default(true),
});

export type ReservationCreateInput = z.infer<typeof reservationCreateSchema>;
export type ReservationUpdateInput = z.infer<typeof reservationUpdateSchema>;
export type AssignRoomInput = z.infer<typeof assignRoomSchema>;

/* ─── Audit actor (B2 fix) — real user attribution on every event ─── */
export interface AuditActor {
  id: string;
  name: string;
  role: string;
}

import type { Prisma, PrismaClient } from '@prisma/client';

const SYSTEM_ACTOR: AuditActor = { id: 'system', name: 'System', role: 'system' };

export interface ReservationListQuery {
  page: number;
  pageSize: number;
  propertyId?: string;
  propertyIds?: string[];
  guestId?: string;
  status?: string;
  source?: string;
  search?: string;
  arrivalFrom?: string;
  arrivalTo?: string;
  departureFrom?: string;
  departureTo?: string;
  from?: string;
  to?: string;
}

function generateConfirmationNumber(): string {
  return `VMD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

function day(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}

function nightsBetween(arrival: Date, departure: Date): number {
  return Math.round((day(departure).getTime() - day(arrival).getTime()) / 86_400_000);
}

function stayDates(arrival: Date, nights: number): Date[] {
  const start = day(arrival);
  return Array.from({ length: nights }, (_, i) => addDays(start, i));
}

const ACTIVE_STATUSES = ['confirmed', 'checked_in'];

type ReservationRow = {
  id: string;
  tenantId: string;
  propertyId: string;
  guestId: string;
  confirmationNumber: string;
  status: string;
  arrivalDate: Date;
  departureDate: Date;
  nights: number;
  adults: number;
  children: number;
  totalAmount: unknown;
  balance: unknown;
  source: string;
  createdAt: Date;
  updatedAt: Date;
};

function toEventPayload(r: ReservationRow): ReservationEventPayload {
  return {
    id: r.id,
    tenantId: r.tenantId,
    propertyId: r.propertyId,
    guestId: r.guestId,
    confirmationNumber: r.confirmationNumber,
    status: r.status,
    arrivalDate: r.arrivalDate.toISOString(),
    departureDate: r.departureDate.toISOString(),
    nights: r.nights,
    adults: r.adults,
    children: r.children,
    totalAmount: Number(r.totalAmount),
    balance: Number(r.balance),
    source: r.source,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listReservations(tenantId: string, query: ReservationListQuery) {
  const pagination = paginationSchema.parse(query);

  const where: Record<string, unknown> = { tenantId };
  if (query.propertyId) where.propertyId = query.propertyId;
  // P1-D2/D4: property-scope enforcement for scoped roles (null = global,
  // handled by routes). A scoped user naming a property outside their set
  // gets an empty result instead of a 403 -- existence stays hidden.
  if (query.propertyIds) {
    if (query.propertyId && !query.propertyIds.includes(query.propertyId)) {
      where.propertyId = '__outside_scope__';
    } else {
      where.propertyId = { in: query.propertyIds };
    }
  }
  if (query.guestId) where.guestId = query.guestId;
  if (query.status) where.status = query.status;
  if (query.source) where.source = query.source;

  if (query.arrivalFrom || query.arrivalTo) {
    where.arrivalDate = {};
    if (query.arrivalFrom)
      (where.arrivalDate as Record<string, Date>).gte = new Date(query.arrivalFrom);
    if (query.arrivalTo)
      (where.arrivalDate as Record<string, Date>).lte = new Date(query.arrivalTo);
  }
  if (query.departureFrom || query.departureTo) {
    where.departureDate = {};
    if (query.departureFrom)
      (where.departureDate as Record<string, Date>).gte = new Date(query.departureFrom);
    if (query.departureTo)
      (where.departureDate as Record<string, Date>).lte = new Date(query.departureTo);
  }

  if (query.from || query.to) {
    const and: Record<string, unknown>[] = [];
    if (query.to) and.push({ arrivalDate: { lt: day(new Date(query.to)) } });
    if (query.from) and.push({ departureDate: { gt: day(new Date(query.from)) } });
    if (and.length > 0) where.AND = and;
  }

  if (query.search) {
    const s = query.search.trim();
    if (s) {
      where.OR = [
        { confirmationNumber: { contains: s, mode: 'insensitive' } },
        { guest: { firstName: { contains: s, mode: 'insensitive' } } },
        { guest: { lastName: { contains: s, mode: 'insensitive' } } },
        { guest: { email: { contains: s, mode: 'insensitive' } } },
      ];
    }
  }

  const [total, rows] = await Promise.all([
    prisma.reservation.count({ where }),
    prisma.reservation.findMany({
      where,
      include: {
        guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        property: { select: { id: true, name: true, code: true } },
        stays: {
          orderBy: { date: 'asc' },
          include: {
            room: { select: { id: true, number: true, roomType: { select: { name: true } } } },
          },
        },
        folios: { orderBy: { createdAt: 'asc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
      ...skipTake(pagination),
    }),
  ]);

  const items = rows.map((r) => {
    const firstStay = r.stays[0];
    const avgRate =
      r.stays.length > 0 ? r.stays.reduce((sum, s) => sum + Number(s.rate), 0) / r.stays.length : 0;
    return {
      ...r,
      guestName: `${r.guest.firstName} ${r.guest.lastName}`,
      guestEmail: r.guest.email ?? null,
      guestPhone: r.guest.phone ?? null,
      roomId: firstStay?.room.id ?? null,
      roomNumber: firstStay?.room.number ?? null,
      roomTypeName: firstStay?.room.roomType.name ?? null,
      rate: Math.round(avgRate * 100) / 100,
      balance: r.folios?.[0] ? Number(r.folios?.[0].balance) : Number(r.balance),
    };
  });

  return paginate(items, total, pagination);
}

export async function getReservation(
  tenantId: string,
  id: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const reservation = await client.reservation.findFirst({
    where: { id, tenantId },
    include: {
      guest: true,
      property: { select: { id: true, name: true, code: true, currency: true } },
      stays: {
        orderBy: { date: 'asc' },
        include: {
          room: { include: { roomType: { select: { id: true, name: true, code: true } } } },
        },
      },
      folios: {
        orderBy: { createdAt: 'asc' },
        take: 1,
        include: { items: { orderBy: { postedAt: 'desc' } } },
      },
      traces: { orderBy: { createdAt: 'desc' } },
      companions: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!reservation) {
    throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
  }
  return reservation;
}

async function audit(
  id: string,
  type: string,
  label: string,
  description: string,
  targetId: string,
  targetName: string,
  tenantId: string,
  severity: 'low' | 'medium' | 'high' = 'low',
  metadata?: unknown,
  actor: AuditActor = SYSTEM_ACTOR
) {
  // Persist to the audit trail first — the DB row is the durable record;
  // the broadcast below is only a live UI pulse. This helper previously
  // only broadcast, so all twelve reservation lifecycle call sites left no
  // audit trail (found by 0.3 live smoke: check-in 200, audit_logs empty).
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: actor?.id ?? null,
      action: type,
      entity: 'reservation',
      entityId: targetId,
      propertyId: await resolveAuditPropertyId(tenantId, 'reservation', targetId),
      metadata: metadata ? (metadata as Prisma.InputJsonObject) : undefined,
      ipAddress: '0.0.0.0',
    },
  });

  broadcastAuditEvent({
    id,
    timestamp: new Date().toISOString(),
    actor: { id: actor.id, name: actor.name, role: actor.role, ip: '0.0.0.0' },
    action: { type, category: 'reservation', label, description },
    target: { type: 'reservation', id: targetId, name: targetName, tenantId },
    severity,
    ...(metadata ? { metadata: metadata as Record<string, unknown> } : {}),
  });
}

async function assertRoomFree(
  tenantId: string,
  roomId: string,
  arrival: Date,
  nights: number,
  excludeReservationId: string | null,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const dates = stayDates(arrival, nights);
  const conflict = await client.reservationStay.findFirst({
    where: {
      roomId,
      date: { in: dates },
      reservation: {
        tenantId,
        status: { in: ACTIVE_STATUSES },
        ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
      },
    },
    include: { reservation: { select: { confirmationNumber: true } } },
  });
  if (conflict) {
    throw new AppError(
      409,
      `Room is already occupied on ${conflict.date.toISOString().slice(0, 10)} by ${conflict.reservation.confirmationNumber}`,
      'ROOM_CONFLICT'
    );
  }
}

async function rebuildStays(
  reservationId: string,
  roomId: string,
  arrival: Date,
  nights: number,
  rate: number,
  client: Prisma.TransactionClient | PrismaClient = prisma,
  nightly?: Array<{ date: string; rate: number }>,
  opts?: { preserve?: boolean }
) {
  // Sequential (not the batch-transaction form) so this can run inside an
  // interactive transaction when the caller holds an inventory lock.
  // F6-04 multi-room: preserve=true keeps stays booked for other rooms.
  if (!opts?.preserve) {
    await client.reservationStay.deleteMany({ where: { reservationId } });
  }
  const rates = new Map(nightly?.map((night) => [night.date, night.rate]) ?? []);
  for (const d of stayDates(arrival, nights)) {
    await client.reservationStay.create({
      data: {
        reservationId,
        roomId,
        date: d,
        rate: rates.get(d.toISOString().slice(0, 10)) ?? rate,
      },
    });
  }
}

/* Multi-room bridge (addendum #3): the booking-level room list, from
 * confirmation. Stays remain the nightly occupancy truth; this row makes
 * pre-arrival "rooms arriving today" countable and carries the current
 * room across moves. */
async function syncBridgeRoom(
  tenantId: string,
  propertyId: string,
  reservationId: string,
  roomId: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const room = await client.room.findFirst({ where: { id: roomId }, select: { roomTypeId: true } });
  const existing = await client.reservationRoom.findFirst({
    where: { reservationId, roomId: { not: null } },
    orderBy: { createdAt: 'asc' },
  });
  if (existing && existing.roomId === roomId) {
    if (existing.roomTypeId !== (room?.roomTypeId ?? null)) {
      await client.reservationRoom.update({
        where: { id: existing.id },
        data: { roomTypeId: room?.roomTypeId ?? null },
      });
    }
    return;
  }
  if (existing) {
    // Room move = mutate the bridge row (stays keep the historical record).
    await client.reservationRoom.update({
      where: { id: existing.id },
      data: { roomId, roomTypeId: room?.roomTypeId ?? null },
    });
    return;
  }
  await client.reservationRoom.create({
    data: {
      tenantId,
      propertyId,
      reservationId,
      roomId,
      roomTypeId: room?.roomTypeId ?? null,
      role: 'primary',
      status: 'upcoming',
    },
  });
}

/* Recalculate reservation total/balance from stay rows + folio payments,
 * then mirror the balance onto the folio. Single write path for both.
 * Pass a transaction client to run inside an existing transaction. */
async function syncReservationTotals(
  reservationId: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const reservation = await client.reservation.findUniqueOrThrow({
    where: { id: reservationId },
    include: { stays: true, folios: { orderBy: { createdAt: 'asc' }, take: 1 } },
  });
  const staysTotal =
    Math.round(reservation.stays.reduce((sum, s) => sum + Number(s.rate), 0) * 100) / 100;
  const fallback = Math.round(Number(reservation.totalAmount) * 100) / 100;
  const totalAmount = reservation.stays.length > 0 ? staysTotal : fallback;
  const totalPayments = reservation.folios?.[0] ? Number(reservation.folios?.[0].totalPayments) : 0;
  const balance = Math.round((totalAmount - totalPayments) * 100) / 100;

  if (client === prisma) {
    await prisma.$transaction([
      prisma.reservation.update({
        where: { id: reservationId },
        data: { totalAmount, balance },
      }),
      ...(reservation.folios?.[0]
        ? [prisma.folio.updateMany({ where: { reservationId }, data: { balance } })]
        : []),
    ]);
  } else {
    await client.reservation.update({
      where: { id: reservationId },
      data: { totalAmount, balance },
    });
    if (reservation.folios?.[0]) {
      await client.folio.updateMany({ where: { reservationId }, data: { balance } });
    }
  }
  return { totalAmount, balance };
}

async function enforceTypeInventory(
  tenantId: string,
  propertyId: string,
  roomTypeId: string,
  arrival: Date,
  departure: Date,
  excludeReservationId?: string
) {
  try {
    await assertSellable(
      tenantId,
      propertyId,
      roomTypeId,
      arrival,
      departure,
      excludeReservationId
    );
  } catch (err) {
    if (err instanceof AppError && err.code === 'INVENTORY_SOLD_OUT') {
      throw new AppError(
        409,
        'Inventory is blocked for these dates (stop-sell, group hold, or overbooking cap). ' +
          String(err.message) +
          ' — raise the adjustment on the Inventory page to override.',
        'INVENTORY_BLOCKED'
      );
    }
    throw err;
  }
}

// Advisory-lock key shared by EVERY reservation-create path (web booking
// engine, front-desk API, internal callers). Locking per property+roomType
// makes the last-room check-and-insert atomic across all of them — the web
// engine and the front desk can no longer oversell each other.
export function inventoryLockKey(propertyId: string, roomTypeId: string | null): string {
  return `public-booking:${propertyId}:${roomTypeId ?? 'none'}`;
}

/* The cache is a derived artifact: a failed rebuild must never fail the
 * booking — the scheduler will converge it. Awaited (not voided) so that
 * post-commit readers (tests, webhooks, availability grids) observe
 * converged rows immediately. */
async function refreshCacheAfterMutation(propertyId: string): Promise<void> {
  try {
    await refreshInventoryCache(propertyId);
  } catch (err) {
    logger.warn({ err, propertyId }, 'inventory cache refresh failed; scheduler will converge');
  }
}

export async function createReservation(
  tenantId: string,
  input: ReservationCreateInput,
  actor: AuditActor = SYSTEM_ACTOR,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  if (client !== prisma) {
    // Caller already holds the inventory lock on this transaction (the public
    // booking engine) — create directly so the lock is taken exactly once.
    return createReservationInner(tenantId, input, actor, client);
  }
  const created = await prisma.$transaction(
    async (tx) => {
      // F6-04 multi-room: lock every distinct room type (sorted, so concurrent
      // multi-room creates take the same lock order and cannot deadlock).
      if (input.roomIds?.length) {
        const rooms = await tx.room.findMany({
          where: { id: { in: input.roomIds } },
          select: { roomTypeId: true },
        });
        const typeIds = [...new Set(rooms.map((r) => r.roomTypeId))].sort();
        for (const rt of typeIds) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(input.propertyId, rt)}))`;
        }
        return createReservationInner(tenantId, input, actor, tx);
      }
      let roomTypeId = input.roomTypeId ?? null;
      if (!roomTypeId && input.roomId) {
        const room = await tx.room.findFirst({
          where: { id: input.roomId },
          select: { roomTypeId: true },
        });
        roomTypeId = room?.roomTypeId ?? null;
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(input.propertyId, roomTypeId)}))`;
      return createReservationInner(tenantId, input, actor, tx);
    },
    { maxWait: 15000, timeout: 15000 }
  );
  await refreshCacheAfterMutation(input.propertyId);
  return created;
}

async function createReservationInner(
  tenantId: string,
  input: ReservationCreateInput,
  actor: AuditActor = SYSTEM_ACTOR,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  if (input.departureDate <= input.arrivalDate) {
    throw new AppError(400, 'Departure date must be after arrival date', 'VALIDATION_ERROR');
  }

  // F6-04 double-submit replay (GuestRequestClaim pattern): a retried create
  // with the same clientMutationId returns the original reservation.
  if (input.clientMutationId) {
    const replayed = await client.reservation.findFirst({
      where: { tenantId, clientMutationId: input.clientMutationId },
    });
    if (replayed) return getReservation(tenantId, replayed.id, client);
  }

  const property = await client.property.findFirst({
    where: { id: input.propertyId, tenantId },
  });
  if (!property) {
    throw new AppError(404, 'Property not found', 'NOT_FOUND');
  }

  const guest = await client.guest.findFirst({
    where: { id: input.guestId, tenantId },
  });
  if (!guest) {
    throw new AppError(404, 'Guest not found', 'NOT_FOUND');
  }

  if (input.ratePlanId) {
    const ratePlan = await client.ratePlan.findFirst({
      where: { id: input.ratePlanId, propertyId: property.id },
    });
    if (!ratePlan) {
      throw new AppError(404, 'Rate plan not found in this property', 'NOT_FOUND');
    }
  }

  const arrivalDay = day(input.arrivalDate).toISOString().slice(0, 10);
  const departureDay = day(input.departureDate).toISOString().slice(0, 10);

  // F6-04 multi-room: resolve and validate every concrete room up front.
  const multiRooms = input.roomIds?.length
    ? await Promise.all(
        input.roomIds.map(async (roomId) => {
          const room = await client.room.findFirst({
            where: { id: roomId, propertyId: property.id, status: { not: 'inactive' } },
            include: {
              roomType: { include: { ratePlans: { where: { status: 'active' }, take: 1 } } },
            },
          });
          if (!room) {
            throw new AppError(404, `Room ${roomId} not found in this property`, 'NOT_FOUND');
          }
          await assertRoomFree(tenantId, roomId, input.arrivalDate, input.nights, null, client);
          return room;
        })
      )
    : [];
  const multiTypeIds = [...new Set(multiRooms.map((r) => r.roomType.id))].sort();
  for (const rtId of multiTypeIds) {
    await enforceTypeInventory(
      tenantId,
      property.id,
      rtId,
      input.arrivalDate,
      input.departureDate
    );
  }

  let rate = input.rate ?? 0;
  // Denormalised onto the reservation for reporting joins: room-level bookings
  // would otherwise leave roomTypeId NULL (the null that made a DB-truth query
  // silently return zero rows during race verification).
  let resolvedRoomTypeId: string | null = input.roomTypeId ?? null;
  if (multiRooms.length) {
    // Multi-type bookings have no single reporting type; shared-type bookings do.
    resolvedRoomTypeId = multiTypeIds.length === 1 ? multiTypeIds[0] : null;
  }
  if (!multiRooms.length && input.roomId) {
    const room = await client.room.findFirst({
      where: { id: input.roomId, propertyId: property.id, status: { not: 'inactive' } },
      include: { roomType: { include: { ratePlans: { where: { status: 'active' }, take: 1 } } } },
    });
    if (!room) {
      throw new AppError(404, 'Room not found in this property', 'NOT_FOUND');
    }
    if (input.rate === undefined) {
      rate = Number(room.roomType.ratePlans[0]?.baseRate ?? 0);
    }
    resolvedRoomTypeId = room.roomType.id;
    await assertRoomFree(tenantId, input.roomId, input.arrivalDate, input.nights, null, client);
    await enforceTypeInventory(
      tenantId,
      property.id,
      room.roomType.id,
      input.arrivalDate,
      input.departureDate
    );
  }

  if (!multiRooms.length && !input.roomId && input.roomTypeId) {
    const requestedType = await client.roomType.findFirst({
      where: { id: input.roomTypeId, propertyId: property.id },
    });
    if (!requestedType) {
      throw new AppError(404, 'Room type not found in this property', 'NOT_FOUND');
    }
    resolvedRoomTypeId = requestedType.id;
    await enforceTypeInventory(
      tenantId,
      property.id,
      requestedType.id,
      input.arrivalDate,
      input.departureDate
    );
  }

  // Server-authoritative pricing: one quote per distinct room type.
  const quoteTypeIds = multiRooms.length
    ? multiTypeIds
    : resolvedRoomTypeId
      ? [resolvedRoomTypeId]
      : [];
  const quotes = new Map<string, { total: number; nightly?: Array<{ date: string; rate: number }> }>();
  if (input.ratePlanId) {
    for (const rtId of quoteTypeIds) {
      const q = await getQuote(tenantId, property.id, rtId, arrivalDay, departureDay, input.ratePlanId, client);
      quotes.set(rtId, { total: q.total, nightly: q.nightly });
    }
  }

  let totalAmount: number;
  if (multiRooms.length) {
    // Per-room price: the room type's quote when a rate plan is bound, else the
    // same base-rate fallback the single-room path uses.
    let sum = 0;
    for (const room of multiRooms) {
      const q = quotes.get(room.roomType.id);
      if (q) sum += q.total;
      else sum += Math.round(((input.rate ?? Number(room.roomType.ratePlans[0]?.baseRate ?? 0)) * input.nights) * 100) / 100;
    }
    totalAmount = Math.round(sum * 100) / 100;
    const firstQ = quotes.get(multiRooms[0].roomType.id);
    if (firstQ) rate = Math.round((firstQ.total / input.nights) * 100) / 100;
  } else {
    const single = quoteTypeIds.length === 1 ? quotes.get(quoteTypeIds[0]) : undefined;
    if (single) rate = Math.round((single.total / input.nights) * 100) / 100;
    totalAmount = single?.total ?? Math.round(rate * input.nights * 100) / 100;
  }

  const reservation = await client.reservation.create({
    data: {
      tenantId,
      propertyId: input.propertyId,
      guestId: input.guestId,
      confirmationNumber: generateConfirmationNumber(),
      status: 'confirmed',
      source: input.source,
      arrivalDate: day(input.arrivalDate),
      departureDate: day(input.departureDate),
      nights: input.nights,
      adults: input.adults,
      children: input.children,
      notes: input.notes,
      roomTypeId: resolvedRoomTypeId,
      ratePlanId: input.ratePlanId ?? null,
      eta: input.eta ?? null,
      specialRequests: input.specialRequests ?? null,
      marketSegment: input.marketSegment ?? null,
      guaranteed: input.guaranteed ?? false,
      houseUse: input.houseUse ?? false,
      totalAmount,
      balance: totalAmount,
      clientMutationId: input.clientMutationId ?? null,
    },
  });
  const confirmationNumber = reservation.confirmationNumber;

  await client.folio.create({
    data: {
      tenantId,
      reservationId: reservation.id,
      status: 'open',
      totalCharges: 0,
      totalPayments: 0,
      balance: totalAmount,
    },
  });

  if (multiRooms.length) {
    for (const [index, room] of multiRooms.entries()) {
      const q = quotes.get(room.roomType.id);
      const roomRate = q
        ? Math.round((q.total / input.nights) * 100) / 100
        : input.rate ?? Number(room.roomType.ratePlans[0]?.baseRate ?? 0);
      await rebuildStays(
        reservation.id,
        room.id,
        input.arrivalDate,
        input.nights,
        roomRate,
        client,
        q?.nightly,
        { preserve: index > 0 }
      );
      await client.reservationRoom.create({
        data: {
          tenantId,
          propertyId: property.id,
          reservationId: reservation.id,
          roomId: room.id,
          roomTypeId: room.roomType.id,
          role: index === 0 ? 'primary' : 'companion',
          status: 'upcoming',
        },
      });
    }
  } else if (input.roomId) {
    await rebuildStays(
      reservation.id,
      input.roomId,
      input.arrivalDate,
      input.nights,
      rate,
      client,
      quotes.get(resolvedRoomTypeId ?? '')?.nightly
    );
    await syncBridgeRoom(tenantId, property.id, reservation.id, input.roomId, client);
  } else if (resolvedRoomTypeId) {
    // Unassigned booking: bridge row with the room type only, so
    // "rooms arriving today" is countable before a room is picked.
    await client.reservationRoom.create({
      data: {
        tenantId,
        propertyId: property.id,
        reservationId: reservation.id,
        roomId: null,
        roomTypeId: resolvedRoomTypeId,
        role: 'primary',
        status: 'upcoming',
      },
    });
  }

  const full = await getReservation(tenantId, reservation.id, client);

  await audit(
    `audit-res-create-${reservation.id}`,
    'create',
    'Reservation Created',
    `Reservation ${confirmationNumber} created for ${guest.firstName} ${guest.lastName}`,
    reservation.id,
    confirmationNumber,
    tenantId,
    'low',
    undefined,
    actor
  );

  broadcastReservationCreated(toEventPayload(full));

  void sendReservationConfirmation(tenantId, full.id).catch((err) =>
    logger.warn({ err, reservationId: full.id }, 'reservation confirmation email failed')
  );

  return full;
}

export async function assignRoom(
  tenantId: string,
  id: string,
  input: AssignRoomInput,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, id);

  if (!['confirmed', 'checked_in'].includes(reservation.status)) {
    throw new AppError(
      409,
      `Cannot assign a room to a reservation with status "${reservation.status}"`,
      'CONFLICT'
    );
  }

  const room = await prisma.room.findFirst({
    where: { id: input.roomId, propertyId: reservation.propertyId },
  });
  if (!room) {
    throw new AppError(404, 'Room not found in this property', 'NOT_FOUND');
  }

  await enforceTypeInventory(
    tenantId,
    reservation.propertyId,
    room.roomTypeId,
    reservation.arrivalDate,
    reservation.departureDate,
    id
  );

  const rate =
    input.rate ??
    (reservation.nights > 0 ? Number(reservation.totalAmount) / reservation.nights : 0);

  // Serialize with create/update on the same property+roomType: the lock makes
  // assert-then-rebuild atomic, so a booking racing this assignment cannot
  // slip between the check and the stay writes.
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(reservation.propertyId, room.roomTypeId)}))`;
      await assertRoomFree(
        tenantId,
        input.roomId,
        reservation.arrivalDate,
        reservation.nights,
        id,
        tx
      );
      await rebuildStays(id, input.roomId, reservation.arrivalDate, reservation.nights, rate, tx);
      await syncBridgeRoom(reservation.tenantId, reservation.propertyId, id, input.roomId, tx);
      await syncReservationTotals(id, tx);
    },
    { maxWait: 15000, timeout: 15000 }
  );

  const updated = await getReservation(tenantId, id);

  await audit(
    `audit-res-assign-${id}`,
    'update',
    'Room Assigned',
    `Room ${room.number} assigned to ${updated.confirmationNumber}`,
    id,
    updated.confirmationNumber,
    tenantId,
    'low',
    { roomId: room.id },
    actor
  );

  broadcastReservationUpdated(toEventPayload(updated));
  await refreshCacheAfterMutation(reservation.propertyId);

  return updated;
}

export async function updateReservation(
  tenantId: string,
  id: string,
  input: ReservationUpdateInput,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const existing = await getReservation(tenantId, id);

  const newArrival = input.arrivalDate ? day(input.arrivalDate) : day(existing.arrivalDate);
  const newDeparture = input.departureDate ? day(input.departureDate) : day(existing.departureDate);

  if (newDeparture <= newArrival) {
    throw new AppError(400, 'Departure date must be after arrival date', 'VALIDATION_ERROR');
  }

  const newNights = nightsBetween(newArrival, newDeparture);
  const currentRoomId = existing.stays[0]?.roomId ?? null;
  const targetRoomId = input.roomId ?? currentRoomId;

  const datesChanged =
    newArrival.getTime() !== day(existing.arrivalDate).getTime() ||
    newDeparture.getTime() !== day(existing.departureDate).getTime();
  const roomChanged = targetRoomId !== currentRoomId;
  const rateProvided = input.rate !== undefined;

  // M04/D9 — lifecycle guard: dates/room/rate changes rewrite stay rows (the
  // occupancy record). Only active reservations (confirmed/checked-in) hold
  // inventory; terminal ones are history — undo check-out first if needed.
  if ((datesChanged || roomChanged || rateProvided) && !ACTIVE_STATUSES.includes(existing.status)) {
    throw new AppError(
      409,
      `Cannot change dates, room, or rate on a reservation with status "${existing.status}"`,
      'CONFLICT'
    );
  }

  let rate =
    input.rate ??
    (existing.stays.length > 0
      ? existing.stays.reduce((sum, s) => sum + Number(s.rate), 0) / existing.stays.length
      : existing.nights > 0
        ? Number(existing.totalAmount) / existing.nights
        : 0);
  rate = Math.round(rate * 100) / 100;

  const reservationData = {
    ...(input.arrivalDate ? { arrivalDate: newArrival } : {}),
    ...(input.departureDate ? { departureDate: newDeparture } : {}),
    nights: newNights,
    ...(input.adults !== undefined ? { adults: input.adults } : {}),
    ...(input.children !== undefined ? { children: input.children } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.ratePlanId !== undefined ? { ratePlanId: input.ratePlanId } : {}),
    ...(input.eta !== undefined ? { eta: input.eta } : {}),
    ...(input.specialRequests !== undefined ? { specialRequests: input.specialRequests } : {}),
    ...(input.marketSegment !== undefined ? { marketSegment: input.marketSegment } : {}),
    ...(input.guaranteed !== undefined ? { guaranteed: input.guaranteed } : {}),
    ...(input.houseUse !== undefined ? { houseUse: input.houseUse } : {}),
    ...(input.doNotMove !== undefined ? { doNotMove: input.doNotMove } : {}),
    ...(input.fixedRoom !== undefined ? { fixedRoom: input.fixedRoom } : {}),
  };

  const needsStayRebuild = Boolean(targetRoomId && (datesChanged || roomChanged || rateProvided));
  let inventoryChanged = false;

  if (needsStayRebuild) {
    const room = await prisma.room.findFirst({
      where: { id: targetRoomId!, propertyId: existing.propertyId },
    });
    if (!room) {
      throw new AppError(404, 'Room not found in this property', 'NOT_FOUND');
    }

    // Serialize with create/assign-room: lock → fresh status check →
    // availability assert → rebuild stays → row update → totals, all in one
    // transaction. Without this, two concurrent date edits on the same
    // reservation interleaved deleteMany/insert and either 500'd with P2002
    // or lost nights (P1 hardening; regression: P1-A4b).
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(existing.propertyId, room.roomTypeId)}))`;

        const fresh = await tx.reservation.findFirst({
          where: { id, tenantId },
          select: { status: true },
        });
        const holdsInventory = !!fresh && ACTIVE_STATUSES.includes(fresh.status);

        if (holdsInventory) {
          await assertRoomFree(tenantId, targetRoomId!, newArrival, newNights, id, tx);
        }
        await rebuildStays(id, targetRoomId!, newArrival, newNights, rate, tx);
        await syncBridgeRoom(existing.tenantId, existing.propertyId, id, targetRoomId!, tx);
        await tx.reservation.update({ where: { id }, data: reservationData });
        await syncReservationTotals(id, tx);
      },
      { maxWait: 15000, timeout: 15000 }
    );
    inventoryChanged = true;
  } else {
    await prisma.reservation.update({ where: { id }, data: reservationData });
    await syncReservationTotals(id);
  }

  await audit(
    `audit-res-update-${id}`,
    'update',
    'Reservation Updated',
    `Reservation ${existing.confirmationNumber} updated`,
    id,
    existing.confirmationNumber,
    tenantId,
    'low',
    { changedFields: Object.keys(input) },
    actor
  );

  const full = await getReservation(tenantId, id);
  broadcastReservationUpdated(toEventPayload(full));
  if (inventoryChanged) await refreshCacheAfterMutation(existing.propertyId);

  return full;
}

/* ─── F6-02: server date-change quote/commit ─── */
type DateChangeNightly = { date: string; rateCents: number; source: string };
type DateChangeRestriction = { type: string; message: string };

function isoDate(d: Date): string {
  return day(d).toISOString().slice(0, 10);
}

function toCents(value: number): number {
  return Math.round(value * 100);
}

function normalizeDateChangeConflict(
  err: unknown,
  availability: { available: boolean; conflicts: unknown[]; restrictions: DateChangeRestriction[] }
): never {
  if (err instanceof AppError) {
    throw new AppError(409, err.message, 'CONFLICT', err.details ?? { availability });
  }
  throw err;
}

async function listRoomConflicts(
  tenantId: string,
  roomId: string,
  arrival: Date,
  nights: number,
  excludeReservationId: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const rows = await client.reservationStay.findMany({
    where: {
      roomId,
      date: { in: stayDates(arrival, nights) },
      reservation: {
        tenantId,
        status: { in: ACTIVE_STATUSES },
        id: { not: excludeReservationId },
      },
    },
    include: { reservation: { select: { id: true, confirmationNumber: true } } },
    orderBy: { date: 'asc' },
  });
  return rows.map((row) => ({
    date: isoDate(row.date),
    roomId,
    reservationId: row.reservation.id,
    confirmationNumber: row.reservation.confirmationNumber,
  }));
}

function listPlanRestrictions(
  plan: {
    minStay?: number | null;
    maxStay?: number | null;
    startDate?: Date | null;
    endDate?: Date | null;
    closeToArrival?: boolean;
    closeToDeparture?: boolean;
  } | null,
  arrival: Date,
  departure: Date,
  nights: number
): DateChangeRestriction[] {
  if (!plan) return [];
  const restrictions: DateChangeRestriction[] = [];
  if (plan.minStay != null && nights < plan.minStay) {
    restrictions.push({ type: 'min_stay', message: `Minimum stay is ${plan.minStay} nights` });
  }
  if (plan.maxStay != null && nights > plan.maxStay) {
    restrictions.push({ type: 'max_stay', message: `Maximum stay is ${plan.maxStay} nights` });
  }
  if (plan.startDate && isoDate(arrival) < isoDate(plan.startDate)) {
    restrictions.push({
      type: 'plan_window',
      message: `Rate plan starts on ${isoDate(plan.startDate)}`,
    });
  }
  if (
    plan.endDate &&
    isoDate(new Date(day(departure).getTime() - 86_400_000)) > isoDate(plan.endDate)
  ) {
    restrictions.push({
      type: 'plan_window',
      message: `Rate plan ended on ${isoDate(plan.endDate)}`,
    });
  }
  if (plan.closeToArrival) {
    restrictions.push({ type: 'close_to_arrival', message: 'Rate plan is closed to arrival' });
  }
  if (plan.closeToDeparture) {
    restrictions.push({ type: 'close_to_departure', message: 'Rate plan is closed to departure' });
  }
  return restrictions;
}

async function listInventoryRestrictions(
  propertyId: string,
  roomTypeId: string,
  arrival: Date,
  departure: Date
): Promise<DateChangeRestriction[]> {
  const rows = await prisma.inventoryRestriction.findMany({
    where: {
      propertyId,
      roomTypeId,
      date: { gte: day(arrival), lt: day(departure) },
      OR: [{ stopSell: true }, { closeToArrival: true }, { closeToDeparture: true }],
    },
    orderBy: { date: 'asc' },
  });
  const lastNight = isoDate(new Date(day(departure).getTime() - 86_400_000));
  return rows.flatMap((row) => {
    const date = isoDate(row.date);
    const out: DateChangeRestriction[] = [];
    if (row.stopSell) out.push({ type: 'stop_sell', message: `Stop-sell on ${date}` });
    if (row.closeToArrival && date === isoDate(arrival)) {
      out.push({ type: 'close_to_arrival', message: `Close-to-arrival on ${date}` });
    }
    if (row.closeToDeparture && date === lastNight) {
      out.push({ type: 'close_to_departure', message: `Close-to-departure on ${date}` });
    }
    return out;
  });
}

async function resolveDateChangeRatePlan(
  tenantId: string,
  propertyId: string,
  roomTypeId: string,
  reservationRatePlanId: string | null
) {
  if (reservationRatePlanId) {
    return prisma.ratePlan.findFirst({
      where: { id: reservationRatePlanId, tenantId, propertyId, status: 'active' },
    });
  }
  return prisma.ratePlan.findFirst({
    where: { tenantId, propertyId, roomTypeId, status: 'active' },
    orderBy: { code: 'asc' },
  });
}

function toDateChangeQuoteResponse(quote: {
  id: string;
  reservationId: string;
  version: number;
  status: string;
  arrivalDate: Date;
  departureDate: Date;
  nightly: unknown;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  folioImpactCents: number;
  currency: string;
  availability: unknown;
  restrictions: unknown;
  expiresAt: Date;
}) {
  return {
    quoteId: quote.id,
    reservationId: quote.reservationId,
    version: quote.version,
    status: quote.status,
    arrivalDate: isoDate(quote.arrivalDate),
    departureDate: isoDate(quote.departureDate),
    nightly: quote.nightly,
    subtotalCents: quote.subtotalCents,
    taxCents: quote.taxCents,
    totalCents: quote.totalCents,
    folioImpactCents: quote.folioImpactCents,
    currency: quote.currency,
    availability: quote.availability,
    restrictions: quote.restrictions,
    expiresAt: quote.expiresAt.toISOString(),
  };
}

export async function createDateChangeQuote(
  tenantId: string,
  reservationId: string,
  input: DateChangeQuoteInput,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const existing = await getReservation(tenantId, reservationId);

  if (!ACTIVE_STATUSES.includes(existing.status)) {
    throw new AppError(
      409,
      `Cannot change dates on a reservation with status "${existing.status}"`,
      'CONFLICT'
    );
  }

  const newArrival = day(input.arrivalDate);
  const newDeparture = day(input.departureDate);
  if (newDeparture <= newArrival) {
    throw new AppError(400, 'Departure date must be after arrival date', 'VALIDATION_ERROR');
  }
  const newNights = nightsBetween(newArrival, newDeparture);
  const currentStay = existing.stays[0];
  const room = currentStay?.room;
  const roomTypeId = room?.roomType?.id ?? existing.roomTypeId;
  if (!room || !roomTypeId) {
    throw new AppError(409, 'Assign a room before requesting a date change', 'CONFLICT');
  }

  try {
    await enforceTypeInventory(
      tenantId,
      existing.propertyId,
      roomTypeId,
      newArrival,
      newDeparture,
      reservationId
    );
  } catch (err) {
    normalizeDateChangeConflict(err, { available: false, conflicts: [], restrictions: [] });
  }

  const conflicts = await listRoomConflicts(
    tenantId,
    room.id,
    newArrival,
    newNights,
    reservationId
  );
  if (conflicts.length > 0) {
    throw new AppError(409, 'Room is unavailable for the requested dates', 'CONFLICT', {
      availability: { available: false, conflicts, restrictions: [] },
    });
  }

  const plan = await resolveDateChangeRatePlan(
    tenantId,
    existing.propertyId,
    roomTypeId,
    existing.ratePlanId
  );
  const restrictions = [
    ...listPlanRestrictions(plan, newArrival, newDeparture, newNights),
    ...(await listInventoryRestrictions(existing.propertyId, roomTypeId, newArrival, newDeparture)),
  ];
  if (restrictions.length > 0) {
    throw new AppError(409, 'Requested dates are restricted', 'CONFLICT', {
      availability: { available: false, conflicts: [], restrictions },
    });
  }

  let nightly: DateChangeNightly[];
  if (plan) {
    const priced = await getQuote(
      tenantId,
      existing.propertyId,
      roomTypeId,
      isoDate(newArrival),
      isoDate(newDeparture),
      plan.id
    );
    nightly = priced.nightly.map((night) => ({
      date: night.date,
      rateCents: toCents(night.rate),
      source: night.source,
    }));
  } else {
    const currentAverageRate =
      existing.stays.length > 0
        ? existing.stays.reduce((sum, stay) => sum + Number(stay.rate), 0) / existing.stays.length
        : existing.nights > 0
          ? Number(existing.totalAmount) / existing.nights
          : 0;
    nightly = stayDates(newArrival, newNights).map((date) => ({
      date: isoDate(date),
      rateCents: toCents(currentAverageRate),
      source: 'current_rate',
    }));
  }

  const subtotalCents = nightly.reduce((sum, night) => sum + night.rateCents, 0);
  const taxCents = 0;
  const totalCents = subtotalCents + taxCents;
  const currentStayTotalCents = toCents(
    existing.stays.reduce((sum, stay) => sum + Number(stay.rate), 0)
  );
  const folioImpactCents = totalCents - currentStayTotalCents;
  const availability = { available: true, conflicts: [], restrictions: [] };

  const latest = await prisma.reservationDateChangeQuote.aggregate({
    where: { tenantId, reservationId },
    _max: { version: true },
  });
  const version = (latest._max.version ?? 0) + 1;

  const [, created] = await prisma.$transaction([
    prisma.reservationDateChangeQuote.updateMany({
      where: { tenantId, reservationId, status: 'open' },
      data: { status: 'superseded' },
    }),
    prisma.reservationDateChangeQuote.create({
      data: {
        tenantId,
        propertyId: existing.propertyId,
        reservationId,
        roomId: room.id,
        ratePlanId: plan?.id ?? null,
        version,
        status: 'open',
        arrivalDate: newArrival,
        departureDate: newDeparture,
        nightly: nightly as Prisma.InputJsonValue,
        subtotalCents,
        taxCents,
        totalCents,
        folioImpactCents,
        currency: existing.property.currency,
        availability: availability as Prisma.InputJsonObject,
        restrictions: [] as Prisma.InputJsonArray,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        createdById: actor.id,
      },
    }),
  ]);

  return toDateChangeQuoteResponse(created);
}

async function staleQuoteError(
  tenantId: string,
  reservationId: string,
  quote: { arrivalDate: Date; departureDate: Date } | null,
  actor: AuditActor
): Promise<AppError> {
  const existing = await getReservation(tenantId, reservationId);
  const freshQuote = await createDateChangeQuote(
    tenantId,
    reservationId,
    {
      arrivalDate: quote?.arrivalDate ?? existing.arrivalDate,
      departureDate: quote?.departureDate ?? existing.departureDate,
    },
    actor
  );
  return new AppError(409, 'Quote is stale or was already used', 'QUOTE_STALE', { freshQuote });
}

export async function commitDateChangeQuote(
  tenantId: string,
  reservationId: string,
  input: DateChangeCommitInput,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const existing = await getReservation(tenantId, reservationId);
  const quote = await prisma.reservationDateChangeQuote.findFirst({
    where: { id: input.quoteId, tenantId, reservationId },
  });

  if (
    !quote ||
    quote.version !== input.version ||
    quote.status !== 'open' ||
    quote.expiresAt <= new Date()
  ) {
    throw await staleQuoteError(tenantId, reservationId, quote, actor);
  }

  if (!ACTIVE_STATUSES.includes(existing.status)) {
    throw new AppError(
      409,
      `Cannot change dates on a reservation with status "${existing.status}"`,
      'CONFLICT'
    );
  }

  const newArrival = day(quote.arrivalDate);
  const newDeparture = day(quote.departureDate);
  const newNights = nightsBetween(newArrival, newDeparture);
  const roomId = quote.roomId ?? existing.stays[0]?.roomId;
  if (!roomId) {
    throw new AppError(409, 'Assign a room before committing a date change', 'CONFLICT');
  }
  const room = await prisma.room.findFirst({
    where: { id: roomId, propertyId: existing.propertyId },
  });
  if (!room) {
    throw new AppError(404, 'Room not found in this property', 'NOT_FOUND');
  }

  try {
    await enforceTypeInventory(
      tenantId,
      existing.propertyId,
      room.roomTypeId,
      newArrival,
      newDeparture,
      reservationId
    );
  } catch (err) {
    normalizeDateChangeConflict(err, { available: false, conflicts: [], restrictions: [] });
  }

  const nightly =
    (quote.nightly as Array<{ date: string; rateCents: number; source: string }>) ?? [];
  const fallbackRate = newNights > 0 ? Math.round(quote.subtotalCents / newNights) / 100 : 0;
  const nightlyMajor = nightly.map((night) => ({
    date: night.date,
    rate: Math.round((night.rateCents / 100) * 100) / 100,
  }));

  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(existing.propertyId, room.roomTypeId)}))`;

        const fresh = await tx.reservation.findFirst({
          where: { id: reservationId, tenantId },
          select: { status: true },
        });
        if (!fresh || !ACTIVE_STATUSES.includes(fresh.status)) {
          throw new AppError(409, 'Reservation state changed concurrently', 'CONFLICT');
        }

        try {
          await assertRoomFree(tenantId, roomId, newArrival, newNights, reservationId, tx);
        } catch (err) {
          normalizeDateChangeConflict(err, { available: false, conflicts: [], restrictions: [] });
        }

        await rebuildStays(
          reservationId,
          roomId,
          newArrival,
          newNights,
          fallbackRate,
          tx,
          nightlyMajor
        );
        await syncBridgeRoom(tenantId, existing.propertyId, reservationId, roomId, tx);
        await tx.reservation.update({
          where: { id: reservationId },
          data: {
            arrivalDate: newArrival,
            departureDate: newDeparture,
            nights: newNights,
            ...(quote.ratePlanId ? { ratePlanId: quote.ratePlanId } : {}),
          },
        });

        const quoteGuard = await tx.reservationDateChangeQuote.updateMany({
          where: { id: quote.id, tenantId, reservationId, status: 'open' },
          data: { status: 'committed', committedAt: new Date() },
        });
        if (quoteGuard.count === 0) {
          throw new AppError(409, 'Quote is stale or was already used', 'QUOTE_STALE');
        }

        await syncReservationTotals(reservationId, tx);
      },
      { maxWait: 15000, timeout: 15000 }
    );
  } catch (err) {
    if (err instanceof AppError && err.code === 'QUOTE_STALE') {
      throw await staleQuoteError(tenantId, reservationId, quote, actor);
    }
    throw err;
  }

  const full = await getReservation(tenantId, reservationId);

  await audit(
    `audit-res-date-change-${quote.id}`,
    'update',
    'Date Change Committed',
    `Date change quote v${quote.version} committed for ${full.confirmationNumber}`,
    reservationId,
    full.confirmationNumber,
    tenantId,
    'medium',
    { quoteId: quote.id, version: quote.version, folioImpactCents: quote.folioImpactCents },
    actor
  );

  broadcastReservationUpdated(toEventPayload(full));
  await refreshCacheAfterMutation(existing.propertyId);

  return { reservation: full, quoteId: quote.id, version: quote.version };
}

export async function checkInReservation(
  tenantId: string,
  id: string,
  actor: AuditActor = SYSTEM_ACTOR,
  opts?: { force?: boolean; idDocType?: string; idDocNumber?: string }
) {
  const reservation = await getReservation(tenantId, id);

  if (reservation.status !== 'confirmed') {
    throw new AppError(
      409,
      `Cannot check in reservation with status "${reservation.status}"`,
      'CONFLICT'
    );
  }

  if (reservation.stays.length === 0) {
    throw new AppError(409, 'Assign a room before check-in', 'NO_ROOM_ASSIGNED');
  }

  // 4.1b: HK-readiness guardrail — only 'ready' rooms in active service may
  // check in. The client interrupts with Make-ready / reassign exits, or the
  // caller passes { force: true } (the dialog's "check in anyway").
  const stay = reservation.stays[0];
  const room: any = (stay as any)?.room;
  if (
    !opts?.force &&
    room &&
    (room.serviceStatus !== 'active' || room.housekeepingStatus !== 'ready')
  ) {
    throw new AppError(
      409,
      `Room ${room.number} is not ready (${room.housekeepingStatus})`,
      'ROOM_NOT_READY'
    );
  }

  // P1-C1: atomic transition guard. The status predicate lives INSIDE the
  // UPDATE, so a concurrent double-submit can flip at most one row — a
  // read-then-update here let both requests through (two transitions, two
  // audit rows). count === 0 means another request won the race.
  // F6-04: staff ID capture persists with the transition.
  const guard = await prisma.reservation.updateMany({
    where: { id, tenantId, status: 'confirmed' },
    data: {
      status: 'checked_in',
      checkedInAt: new Date(),
      checkedInBy: actor.id,
      ...(opts?.idDocType ? { idDocType: opts.idDocType } : {}),
      ...(opts?.idDocNumber ? { idDocNumber: opts.idDocNumber } : {}),
    },
  });
  if (guard.count === 0) {
    throw new AppError(409, 'Reservation was already checked in by another request', 'CONFLICT');
  }

  await prisma.reservationRoom.updateMany({
    where: { reservationId: id },
    data: { status: 'checked_in', checkedInAt: new Date() },
  });

  const updated = await prisma.reservation.findUniqueOrThrow({
    where: { id },
    include: {
      guest: { select: { id: true, firstName: true, lastName: true } },
      property: { select: { id: true, name: true } },
      stays: { include: { room: { select: { id: true, number: true } } } },
    },
  });

  await audit(
    `audit-res-checkin-${id}`,
    'checkin',
    'Guest Checked In',
    `Guest ${updated.guest.firstName} ${updated.guest.lastName} checked in`,
    id,
    updated.confirmationNumber,
    tenantId,
    'low',
    undefined,
    actor
  );

  broadcastReservationCheckedIn(toEventPayload(updated));
  void import('../webhooks/webhooks.service.js')
    .then((m) => m.emitWebhookEvent(tenantId, 'reservation.checked_in', toEventPayload(updated)))
    .catch(() => {});

  return updated;
}

export async function checkOutReservation(
  tenantId: string,
  id: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, id);

  if (reservation.status !== 'checked_in') {
    throw new AppError(
      409,
      `Cannot check out reservation with status "${reservation.status}"`,
      'CONFLICT'
    );
  }

  // P1-C1: atomic transition guard — same pattern as check-in.
  const guard = await prisma.reservation.updateMany({
    where: { id, tenantId, status: 'checked_in' },
    data: { status: 'checked_out', checkedOutAt: new Date(), checkedOutBy: actor.id },
  });
  if (guard.count === 0) {
    throw new AppError(409, 'Reservation was already checked out by another request', 'CONFLICT');
  }

  await prisma.reservationRoom.updateMany({
    where: { reservationId: id },
    data: { status: 'checked_out', checkedOutAt: new Date() },
  });

  const today = day(new Date());

  await prisma.$transaction([
    prisma.folio.updateMany({
      where: { reservationId: id, status: 'open' },
      data: { status: 'closed' },
    }),
    prisma.room.updateMany({
      where: {
        reservationStays: {
          some: { reservationId: id, date: today },
        },
      },
      data: { housekeepingStatus: 'dirty' },
    }),
  ]);

  const updated = await prisma.reservation.findUniqueOrThrow({
    where: { id },
    include: {
      guest: { select: { id: true, firstName: true, lastName: true } },
      property: { select: { id: true, name: true } },
    },
  });

  await audit(
    `audit-res-checkout-${id}`,
    'checkout',
    'Guest Checked Out',
    `Guest ${updated.guest.firstName} ${updated.guest.lastName} checked out`,
    id,
    updated.confirmationNumber,
    tenantId,
    'low',
    undefined,
    actor
  );

  broadcastReservationCheckedOut(toEventPayload(updated));
  void import('../webhooks/webhooks.service.js')
    .then((m) => m.emitWebhookEvent(tenantId, 'reservation.checked_out', toEventPayload(updated)))
    .catch(() => {});

  return updated;
}

export async function cancelReservation(
  tenantId: string,
  id: string,
  reason?: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, id);

  if (['checked_out', 'cancelled', 'no_show'].includes(reservation.status)) {
    throw new AppError(
      409,
      `Cannot cancel reservation with status "${reservation.status}"`,
      'CONFLICT'
    );
  }

  // Atomic: the status flip and the stay release commit together. A crash
  // between two separate statements used to leave a cancelled reservation
  // still blocking its room-nights (P1-A5 hardening).
  const [updated] = await prisma.$transaction([
    prisma.reservation.update({
      where: { id },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: actor.id,
        cancelReason: reason ?? null,
      },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true } },
        property: { select: { id: true, name: true } },
      },
    }),
    prisma.reservationRoom.updateMany({
      where: { reservationId: id },
      data: { status: 'cancelled' },
    }),
    prisma.reservationStay.deleteMany({ where: { reservationId: id } }),
  ]);

  await audit(
    `audit-res-cancel-${id}`,
    'cancel',
    'Reservation Cancelled',
    `Reservation ${updated.confirmationNumber} cancelled${reason ? `: ${reason}` : ''}`,
    id,
    updated.confirmationNumber,
    tenantId,
    'medium',
    { reason: reason ?? null },
    actor
  );

  broadcastReservationCancelled(toEventPayload(updated));
  await refreshCacheAfterMutation(reservation.propertyId);

  return updated;
}

export async function markNoShow(tenantId: string, id: string, actor: AuditActor = SYSTEM_ACTOR) {
  const reservation = await getReservation(tenantId, id);

  if (reservation.status !== 'confirmed') {
    throw new AppError(
      409,
      `Cannot mark no-show on reservation with status "${reservation.status}"`,
      'CONFLICT'
    );
  }

  // Atomic: status flip + room-night release commit together (see cancelReservation).
  const [updated] = await prisma.$transaction([
    prisma.reservation.update({
      where: { id },
      data: {
        status: 'no_show',
        noShowAt: new Date(),
      },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true } },
        property: { select: { id: true, name: true } },
      },
    }),
    prisma.reservationRoom.updateMany({
      where: { reservationId: id },
      data: { status: 'no_show' },
    }),
    prisma.reservationStay.deleteMany({ where: { reservationId: id } }),
  ]);

  await audit(
    `audit-res-noshow-${id}`,
    'no_show',
    'No-Show Recorded',
    `Reservation ${updated.confirmationNumber} marked as no-show`,
    id,
    updated.confirmationNumber,
    tenantId,
    'medium',
    undefined,
    actor
  );

  broadcastReservationCancelled(toEventPayload(updated));
  await refreshCacheAfterMutation(reservation.propertyId);

  return updated;
}

export async function resendConfirmation(
  tenantId: string,
  id: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, id);
  if (reservation.status === 'cancelled') {
    throw new AppError(409, 'Cannot send confirmation for a cancelled reservation', 'CONFLICT');
  }

  await sendReservationConfirmation(tenantId, reservation.id, { force: true });

  await prisma.reservation.update({
    where: { id },
    data: { confirmationSentAt: new Date() },
  });

  await audit(
    `audit-res-resend-${id}`,
    'update',
    'Confirmation Resent',
    `Confirmation email resent for ${reservation.confirmationNumber}`,
    id,
    reservation.confirmationNumber,
    tenantId,
    'low',
    undefined,
    actor
  );

  return { success: true };
}

/* ─── Per-night rate editing ─── */
export async function updateStayRate(
  tenantId: string,
  stayId: string,
  rate: number,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const stay = await prisma.reservationStay.findFirst({
    where: { id: stayId, reservation: { tenantId } },
    include: { reservation: { select: { id: true, confirmationNumber: true } } },
  });
  if (!stay) {
    throw new AppError(404, 'Stay not found', 'NOT_FOUND');
  }
  if (rate < 0) {
    throw new AppError(400, 'Rate cannot be negative', 'VALIDATION_ERROR');
  }

  await prisma.reservationStay.update({
    where: { id: stayId },
    data: { rate },
  });

  const { totalAmount, balance } = await syncReservationTotals(stay.reservationId);

  await audit(
    `audit-res-stayrate-${stayId}`,
    'update',
    'Night Rate Updated',
    `Night ${stay.date.toISOString().slice(0, 10)} rate set to ${rate} on ${stay.reservation.confirmationNumber}`,
    stay.reservationId,
    stay.reservation.confirmationNumber,
    tenantId,
    'low',
    { stayId, rate, totalAmount, balance },
    actor
  );

  return getReservation(tenantId, stay.reservationId);
}

/* ─── Traces (Opera-style internal alarm notes) ─── */
export async function listTraces(tenantId: string, reservationId: string) {
  await getReservation(tenantId, reservationId);
  return prisma.reservationTrace.findMany({
    where: { tenantId, reservationId },
    orderBy: [{ resolvedAt: 'asc' }, { dueAt: 'asc' }, { createdAt: 'desc' }],
  });
}

export async function createTrace(
  tenantId: string,
  reservationId: string,
  input: z.infer<typeof createTraceSchema>,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, reservationId);

  const trace = await prisma.reservationTrace.create({
    data: {
      tenantId,
      reservationId,
      body: input.body,
      department: input.department,
      dueAt: input.dueAt ?? null,
      createdById: actor.id,
    },
  });

  await audit(
    `audit-res-trace-${trace.id}`,
    'update',
    'Trace Added',
    `Trace added to ${reservation.confirmationNumber}`,
    reservationId,
    reservation.confirmationNumber,
    tenantId,
    'low',
    { body: input.body, department: input.department },
    actor
  );

  return trace;
}

export async function resolveTrace(
  tenantId: string,
  traceId: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const trace = await prisma.reservationTrace.findFirst({
    where: { id: traceId, tenantId },
  });
  if (!trace) {
    throw new AppError(404, 'Trace not found', 'NOT_FOUND');
  }

  const updated = await prisma.reservationTrace.update({
    where: { id: traceId },
    data: { resolvedAt: new Date(), resolvedBy: actor.id },
  });

  return updated;
}

/* ─── Companions (share-with) ─── */
export async function listCompanions(tenantId: string, reservationId: string) {
  await getReservation(tenantId, reservationId);
  return prisma.reservationCompanion.findMany({
    where: { tenantId, reservationId },
    orderBy: { createdAt: 'asc' },
  });
}

export async function addCompanion(
  tenantId: string,
  reservationId: string,
  input: z.infer<typeof addCompanionSchema>,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, reservationId);

  if (input.guestId) {
    const guest = await prisma.guest.findFirst({ where: { id: input.guestId, tenantId } });
    if (!guest) {
      throw new AppError(404, 'Guest not found', 'NOT_FOUND');
    }
  }

  const companion = await prisma.reservationCompanion.create({
    data: {
      tenantId,
      reservationId,
      guestId: input.guestId ?? null,
      firstName: input.firstName,
      lastName: input.lastName,
      relationship: input.relationship ?? null,
      sharesFolio: input.sharesFolio,
    },
  });

  await audit(
    `audit-res-companion-${companion.id}`,
    'update',
    'Companion Added',
    `Companion ${input.firstName} ${input.lastName} added to ${reservation.confirmationNumber}`,
    reservationId,
    reservation.confirmationNumber,
    tenantId,
    'low',
    undefined,
    actor
  );

  return companion;
}

export async function removeCompanion(
  tenantId: string,
  companionId: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  void actor; // companion removal audited at reservation level
  const companion = await prisma.reservationCompanion.findFirst({
    where: { id: companionId, tenantId },
  });
  if (!companion) {
    throw new AppError(404, 'Companion not found', 'NOT_FOUND');
  }

  await prisma.reservationCompanion.delete({ where: { id: companionId } });

  return { success: true };
}

export async function deleteReservation(
  tenantId: string,
  id: string,
  actor: AuditActor = SYSTEM_ACTOR
) {
  const reservation = await getReservation(tenantId, id);

  if (reservation.status === 'checked_in') {
    throw new AppError(409, 'Cannot delete a checked-in reservation', 'CONFLICT');
  }

  await prisma.$transaction([
    prisma.reservationTrace.deleteMany({ where: { reservationId: id } }),
    prisma.reservationCompanion.deleteMany({ where: { reservationId: id } }),
    prisma.folioItem.deleteMany({ where: { folio: { reservationId: id } } }),
    prisma.folio.deleteMany({ where: { reservationId: id } }),
    prisma.reservationStay.deleteMany({ where: { reservationId: id } }),
    prisma.reservation.deleteMany({ where: { id, tenantId } }),
  ]);

  await audit(
    `audit-res-delete-${id}`,
    'delete',
    'Reservation Deleted',
    `Reservation ${reservation.confirmationNumber} deleted`,
    id,
    reservation.confirmationNumber,
    tenantId,
    'high',
    undefined,
    actor
  );

  return { success: true };
}

/* 4.1b — undo check-in: guarded revert to 'confirmed'. Blocked once charges
 * were posted during the stay (reverse them first — P33 rebates). Atomic
 * transition guard per P1-C1; audited. */
export async function undoCheckIn(tenantId: string, id: string, actor: AuditActor = SYSTEM_ACTOR) {
  const reservation = await getReservation(tenantId, id);
  if (reservation.status !== 'checked_in') {
    throw new AppError(409, `Cannot undo check-in for status "${reservation.status}"`, 'CONFLICT');
  }
  if (reservation.checkedInAt) {
    const postedSince = await prisma.folioItem.count({
      where: { folio: { reservationId: id }, postedAt: { gt: reservation.checkedInAt } },
    });
    if (postedSince > 0) {
      throw new AppError(
        409,
        'Cannot undo check-in: charges were posted during the stay — reverse them first',
        'CHARGES_POSTED'
      );
    }
  }
  const guard = await prisma.reservation.updateMany({
    where: { id, tenantId, status: 'checked_in' },
    data: { status: 'confirmed', checkedInAt: null, checkedInBy: null },
  });
  if (guard.count === 0) {
    throw new AppError(409, 'Reservation state changed concurrently', 'CONFLICT');
  }
  await prisma.reservationRoom.updateMany({
    where: { reservationId: id },
    data: { status: 'upcoming', checkedInAt: null },
  });
  await audit(
    `audit-res-undo-checkin-${id}`,
    'undo_checkin',
    'Check-in Undone',
    `Check-in undone for ${reservation.confirmationNumber}`,
    id,
    reservation.confirmationNumber,
    tenantId,
    'medium',
    undefined,
    actor
  );
  return prisma.reservation.findUniqueOrThrow({ where: { id } });
}

/* 4.1b — undo check-out: guarded revert to 'checked_in'. Blocked once any
 * folio item was posted after checkout (money moved while the folio was
 * closed). Reopens the reservation's closed folios; the room stays dirty —
 * the departure physically happened. Atomic guard per P1-C1; audited. */
export async function undoCheckOut(tenantId: string, id: string, actor: AuditActor = SYSTEM_ACTOR) {
  const reservation = await getReservation(tenantId, id);
  if (reservation.status !== 'checked_out') {
    throw new AppError(409, `Cannot undo check-out for status "${reservation.status}"`, 'CONFLICT');
  }
  if (reservation.checkedOutAt) {
    const postedSince = await prisma.folioItem.count({
      where: { folio: { reservationId: id }, postedAt: { gt: reservation.checkedOutAt } },
    });
    if (postedSince > 0) {
      throw new AppError(
        409,
        'Cannot undo check-out: folio activity after check-out — settle or reverse it first',
        'POSTED_SINCE_CHECKOUT'
      );
    }
  }
  const guard = await prisma.reservation.updateMany({
    where: { id, tenantId, status: 'checked_out' },
    data: { status: 'checked_in', checkedOutAt: null, checkedOutBy: null },
  });
  if (guard.count === 0) {
    throw new AppError(409, 'Reservation state changed concurrently', 'CONFLICT');
  }
  await prisma.$transaction([
    prisma.reservationRoom.updateMany({
      where: { reservationId: id },
      data: { status: 'checked_in', checkedOutAt: null },
    }),
    prisma.folio.updateMany({
      where: { reservationId: id, status: 'closed' },
      data: { status: 'open' },
    }),
  ]);
  await audit(
    `audit-res-undo-checkout-${id}`,
    'undo_checkout',
    'Check-out Undone',
    `Check-out undone for ${reservation.confirmationNumber}`,
    id,
    reservation.confirmationNumber,
    tenantId,
    'medium',
    undefined,
    actor
  );
  return prisma.reservation.findUniqueOrThrow({ where: { id } });
}
