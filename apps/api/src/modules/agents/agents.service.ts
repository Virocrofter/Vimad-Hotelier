/* apps/api/src/modules/agents/agents.service.ts — D8 travel-agent portal v1.
 * Agents are CorporateAccounts (isAgent) with contract terms; agent users are
 * User rows (role 'travel_agent') bound to the account. The portal is scoped
 * to the bound account: overview, bookings (with cutoff + net-rate pricing),
 * invoices (the shipped AR lifecycle, read-only). */

export async function overview(tenantId: string, agentAccountId: string) {
  const account = await prisma.corporateAccount.findFirst({
    where: { id: agentAccountId, tenantId, isAgent: true },
  });
  if (!account) throw new AppError(404, 'Agent account not found', 'NOT_FOUND');
  const [bookingCount, openInvoices, arrivals] = await Promise.all([
    prisma.reservation.count({ where: { tenantId, agentAccountId } }),
    prisma.arInvoice.aggregate({
      where: {
        tenantId,
        corporateAccountId: agentAccountId,
        status: { in: ['sent', 'partially_paid', 'overdue'] },
      },
      _sum: { total: true, amountPaid: true },
      _count: true,
    }),
    prisma.reservation.count({
      where: {
        tenantId,
        agentAccountId,
        arrivalDate: { gte: startOfToday() },
        status: 'confirmed',
      },
    }),
  ]);
  return {
    account: {
      id: account.id,
      name: account.name,
      commissionPct: account.commissionPct ? Number(account.commissionPct) : null,
      cutoffDays: account.cutoffDays,
      netRateDiscountPct: account.netRateDiscountPct ? Number(account.netRateDiscountPct) : null,
      creditLimit: account.creditLimit ? Number(account.creditLimit) : null,
      paymentTermsDays: account.paymentTermsDays,
    },
    bookingCount,
    upcomingArrivals: arrivals,
    openInvoiceCount: openInvoices._count,
    openBalance: Number(openInvoices._sum.total ?? 0) - Number(openInvoices._sum.amountPaid ?? 0),
  };
}

export async function bookings(tenantId: string, agentAccountId: string) {
  const rows = await prisma.reservation.findMany({
    where: { tenantId, agentAccountId },
    include: { guest: { select: { firstName: true, lastName: true, email: true } } },
    orderBy: { arrivalDate: 'desc' },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    confirmationNumber: r.confirmationNumber,
    status: r.status,
    arrivalDate: r.arrivalDate,
    departureDate: r.departureDate,
    nights: r.nights,
    grossAmount: Number(r.totalAmount),
    guest: `${r.guest.firstName} ${r.guest.lastName}`,
  }));
}

export async function invoices(tenantId: string, agentAccountId: string) {
  const rows = await prisma.arInvoice.findMany({
    where: { tenantId, corporateAccountId: agentAccountId },
    orderBy: { issueDate: 'desc' },
    take: 200,
  });
  return rows.map((inv) => ({
    id: inv.id,
    number: inv.number,
    status: inv.status,
    total: Number(inv.total),
    amountPaid: Number(inv.amountPaid),
    balance: Number(inv.total) - Number(inv.amountPaid),
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
  }));
}

/* Agent self-service booking (Round 3A — A1/A2/A3): cutoff enforced from the
 * contract. A1: the SERVER quotes — nightly rates from the room type's
 * active rate plan (rule/AI overrides honoured), gross = Σ nightly, net =
 * gross × (1 − contract discount); any client-supplied amount is ignored.
 * A2: availability uses the public-booking path (assertSellable + a
 * property/roomType advisory lock, allocation re-checked inside — the last
 * concurrent booking loses) and the contract creditLimit blocks over-limit
 * bookings. A3: guest identity is never rewritten — email-less travellers
 * each get a DISTINCT guest; a supplied email links the existing guest and,
 * when the name differs, flags a possible duplicate for merge instead of
 * renaming. */
export async function createBooking(
  tenantId: string,
  agentAccountId: string,
  input: {
    guestFirstName: string;
    guestLastName: string;
    guestEmail?: string;
    roomTypeId: string;
    arrivalDate: string;
    departureDate: string;
  }
) {
  const account = await prisma.corporateAccount.findFirst({
    where: { id: agentAccountId, tenantId, isAgent: true },
  });
  if (!account) throw new AppError(404, 'Agent account not found', 'NOT_FOUND');
  const arrival = new Date(input.arrivalDate + 'T12:00:00');
  const departure = new Date(input.departureDate + 'T12:00:00');
  if (
    Number.isNaN(arrival.getTime()) ||
    Number.isNaN(departure.getTime()) ||
    departure <= arrival
  ) {
    throw new AppError(400, 'Invalid date range', 'VALIDATION_ERROR');
  }
  const minArrival = addDays(startOfToday(), account.cutoffDays);
  if (arrival < minArrival) {
    throw new AppError(
      409,
      `Contract cutoff: bookings must arrive at least ${account.cutoffDays} day(s) out`,
      'CUTOFF_BREACHED'
    );
  }
  const roomType = await prisma.roomType.findFirst({ where: { id: input.roomTypeId, tenantId } });
  if (!roomType) throw new AppError(404, 'Room type not found', 'NOT_FOUND');

  const nights = Math.round((departure.getTime() - arrival.getTime()) / 86400_000);
  const nightsArr = Array.from({ length: nights }, (_, i) => addDaysUTC(dayUTC(arrival), i));

  // A1 — server quote.
  const plan = await prisma.ratePlan.findFirst({
    where: { roomTypeId: roomType.id, status: 'active' },
    orderBy: { code: 'asc' },
  });
  if (!plan) throw new AppError(409, 'No active rate plan for this room type', 'NO_RATE');
  const overrides = await prisma.rateOverride.findMany({
    where: { ratePlanId: plan.id, date: { gte: dayUTC(arrival), lt: dayUTC(departure) } },
  });
  const oMap = new Map(overrides.map((o) => [dstrUTC(o.date), Number(o.effectiveRate)]));
  const base = Number(plan.baseRate);
  const nightly = nightsArr.map((d) => oMap.get(dstrUTC(d)) ?? base);
  const grossAmount = round2(nightly.reduce((s, r) => s + r, 0));
  const discount = account.netRateDiscountPct ? Number(account.netRateDiscountPct) : 0;
  const netAmount = round2(grossAmount * (1 - discount / 100));

  // A2 — contract credit limit.
  const creditLimit = account.creditLimit != null ? Number(account.creditLimit) : null;
  if (creditLimit != null) {
    const open = await prisma.arInvoice.aggregate({
      where: {
        tenantId,
        corporateAccountId: agentAccountId,
        status: { in: ['sent', 'partially_paid', 'overdue'] },
      },
      _sum: { total: true, amountPaid: true },
    });
    const openBalance = Number(open._sum.total ?? 0) - Number(open._sum.amountPaid ?? 0);
    if (openBalance + netAmount > creditLimit) {
      throw new AppError(
        409,
        `Contract credit limit exceeded: open ${openBalance} + booking ${netAmount} > limit ${creditLimit}`,
        'CREDIT_LIMIT_EXCEEDED'
      );
    }
  }

  // A3 — guest identity is never rewritten by an agent request.
  const firstName = input.guestFirstName.trim();
  const lastName = input.guestLastName.trim();
  const email = input.guestEmail?.toLowerCase().trim() ?? null;
  let guest;
  if (email) {
    guest = await prisma.guest.findFirst({ where: { tenantId, email } });
    if (guest) {
      const mismatch =
        guest.firstName.toLowerCase() !== firstName.toLowerCase() ||
        guest.lastName.toLowerCase() !== lastName.toLowerCase();
      if (mismatch) {
        void logAuditEvent({
          tenantId,
          action: 'guest_possible_duplicate',
          category: 'guest',
          label: 'Possible duplicate guest (agent booking)',
          description: `Agent supplied "${firstName} ${lastName}" for existing guest ${email}`,
          entityType: 'guest',
          entityId: guest.id,
          severity: 'low',
          metadata: { email, suppliedFirstName: firstName, suppliedLastName: lastName },
        });
      }
    } else {
      guest = await prisma.guest.create({ data: { tenantId, firstName, lastName, email } });
    }
  } else {
    guest = await prisma.guest.create({
      data: {
        tenantId,
        firstName,
        lastName,
        email: `agent-${agentAccountId}-${Date.now().toString(36)}${Math.random()
          .toString(36)
          .slice(2, 8)}@placeholder`,
      },
    });
  }

  // A2 — public-booking availability path, then lock + re-check inside.
  try {
    await assertSellable(tenantId, roomType.propertyId, roomType.id, arrival, departure);
  } catch (err) {
    if (err instanceof AppError && err.code === 'INVENTORY_SOLD_OUT') {
      throw new AppError(409, 'No availability for those dates', 'SOLD_OUT');
    }
    throw err;
  }

  const reservation = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${inventoryLockKey(
        roomType.propertyId,
        roomType.id
      )}))`;

      // Re-check the allocation INSIDE the lock: rooms claimed by overlapping
      // active reservations (reservation_rooms exists from confirmation) or
      // occupied by stays — the last concurrent booking loses.
      const [claimed, stayed] = await Promise.all([
        tx.reservationRoom.findMany({
          where: {
            propertyId: roomType.propertyId,
            room: { roomTypeId: roomType.id },
            reservation: {
              tenantId,
              status: { in: ['confirmed', 'checked_in'] },
              arrivalDate: { lt: departure },
              departureDate: { gt: arrival },
            },
          },
          select: { roomId: true },
        }),
        tx.reservationStay.findMany({
          where: {
            date: { in: nightsArr },
            reservation: {
              tenantId,
              propertyId: roomType.propertyId,
              status: { in: ['confirmed', 'checked_in'] },
            },
          },
          select: { roomId: true },
        }),
      ]);
      const taken = new Set(
        [...claimed, ...stayed].map((r) => r.roomId).filter((id): id is string => Boolean(id))
      );
      const freeRoom = await tx.room.findFirst({
        where: {
          propertyId: roomType.propertyId,
          roomTypeId: roomType.id,
          status: { notIn: ['inactive', 'ooo', 'out_of_order'] },
          ...(taken.size ? { id: { notIn: [...taken] } } : {}),
        },
        select: { id: true },
      });
      if (!freeRoom) throw new AppError(409, 'No availability for those dates', 'SOLD_OUT');

      const created = await createReservation(
        tenantId,
        {
          propertyId: roomType.propertyId,
          guestId: guest.id,
          arrivalDate: arrival,
          departureDate: departure,
          nights,
          adults: 1,
          children: 0,
          roomId: freeRoom.id,
          rate: round2(netAmount / nights),
          // the createReservation source enum has no travel_agent value; the
          // row is re-marked post-create inside the same lock.
          source: 'direct',
        },
        { id: `agent:${agentAccountId}`, name: account.name, role: 'travel_agent' },
        tx
      );
      await tx.reservation.update({
        where: { id: created.id },
        // createReservation's source enum has no travel_agent value — set
        // both markings after the canonical create, inside the same lock.
        data: { agentAccountId, source: 'travel_agent' },
      });
      return created;
    },
    { maxWait: 15000, timeout: 15000 }
  );

  return {
    id: reservation.id,
    confirmationNumber: reservation.confirmationNumber,
    status: reservation.status,
    grossAmount,
    netAmount,
    nights,
  };
}

import { assertSellable } from '../inventory/inventory.service.js';
import { createReservation, inventoryLockKey } from '../reservations/reservations.service.js';
import { logAuditEvent } from '../audit/audit.service.js';

/* ─── helpers ─── */
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';

function dayUTC(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}
function addDaysUTC(d: Date, n: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}
function dstrUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function round2(n: number) {
  return Math.round(n * 100) / 100;
}
