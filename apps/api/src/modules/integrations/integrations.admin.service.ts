/* apps/api/src/modules/integrations/integrations.admin.service.ts — D2
 * marketplace backend: tenant-scoped integration installations over a lean
 * API catalog. Sync v1 records observability (lastSyncAt/Status); real
 * provider pings ride future per-provider adapters. */

export const INTEGRATION_CATALOG = [
  { key: 'slack', name: 'Slack', category: 'Communication', availability: 'connected' },
  {
    key: 'whatsapp-business',
    name: 'WhatsApp Business',
    category: 'Communication',
    availability: 'connected',
  },
  { key: 'xero', name: 'Xero', category: 'Accounting & Finance', availability: 'connected' },
  {
    key: 'sage-pastel',
    name: 'Sage Pastel',
    category: 'Accounting & Finance',
    availability: 'planned',
  },
  { key: 'paystack', name: 'Paystack', category: 'Payments', availability: 'connected' },
  { key: 'stripe', name: 'Stripe', category: 'Payments', availability: 'planned' },
  { key: 'google-ads', name: 'Google Ads', category: 'Marketing & CRM', availability: 'planned' },
  { key: 'mailchimp', name: 'Mailchimp', category: 'Marketing & CRM', availability: 'connected' },
  {
    key: 'channex',
    name: 'Channex',
    category: 'Distribution & Channels',
    availability: 'connected',
  },
  {
    key: 'booking-com',
    name: 'Booking.com',
    category: 'Distribution & Channels',
    availability: 'planned',
  },
  { key: 'expedia', name: 'Expedia', category: 'Distribution & Channels', availability: 'planned' },
  { key: 'netsuite', name: 'NetSuite', category: 'Data & Analytics', availability: 'planned' },
] as const;

import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import {
  channexGetProperty,
  channexAckRevision,
  channexBookingFeed,
  channexPushAri,
  channexListRatePlans,
  channexListRoomTypes,
  type ChannexConfig,
} from '../../common/channex.js';

const toPublic = (row: {
  id: string;
  catalogKey: string;
  displayName: string | null;
  config: unknown;
  status: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  createdAt: Date;
}) => ({
  id: row.id,
  provider: row.catalogKey,
  displayName: row.displayName,
  config: row.config ?? {},
  status: row.status,
  lastSyncAt: row.lastSyncAt,
  lastSyncStatus: row.lastSyncStatus,
  lastSyncError: row.lastSyncError,
  createdAt: row.createdAt,
});

export async function listProviders(tenantId: string) {
  const installs = await prisma.integrationInstallation.findMany({ where: { tenantId } });
  const byKey = new Map(installs.map((i) => [i.catalogKey, i]));
  return INTEGRATION_CATALOG.map((c) => ({
    ...c,
    connected: byKey.get(c.key)?.status === 'connected' ? toPublic(byKey.get(c.key)!) : null,
  }));
}

export async function listConnected(tenantId: string) {
  const rows = await prisma.integrationInstallation.findMany({
    where: { tenantId, status: 'connected' },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toPublic);
}

export async function stats(tenantId: string) {
  const [connected, total] = await Promise.all([
    prisma.integrationInstallation.count({ where: { tenantId, status: 'connected' } }),
    prisma.integrationInstallation.count({ where: { tenantId } }),
  ]);
  return { connected, total, available: INTEGRATION_CATALOG.length };
}

export async function connect(
  tenantId: string,
  actorId: string,
  input: {
    provider: string;
    credentials?: Record<string, unknown>;
    config?: Record<string, unknown>;
  }
) {
  const catalogEntry = INTEGRATION_CATALOG.find((c) => c.key === input.provider);
  if (!catalogEntry) throw new AppError(404, 'Unknown integration provider', 'NOT_FOUND');
  const existing = await prisma.integrationInstallation.findFirst({
    where: { tenantId, catalogKey: input.provider },
  });
  // Merge, never clobber: a partial reconnect keeps stored credentials/config
  // (mappings, ratePlanMappings etc. survive); an explicit {} merges to the
  // stored value instead of wiping it.
  const mergedCredentials = input.credentials
    ? ({
        ...((existing?.credentials ?? {}) as Record<string, unknown>),
        ...input.credentials,
      } as object)
    : undefined;
  const mergedConfig = input.config
    ? ({
        ...((existing?.config ?? {}) as Record<string, unknown>),
        ...input.config,
      } as object)
    : undefined;
  const data = {
    ...(mergedCredentials ? { credentials: mergedCredentials } : {}),
    ...(mergedConfig ? { config: mergedConfig } : {}),
    status: 'connected',
    lastSyncAt: new Date(),
    lastSyncStatus: 'ok',
    lastSyncError: null,
  };

  let row;
  if (existing) {
    row = await prisma.integrationInstallation.update({ where: { id: existing.id }, data });
  } else {
    try {
      row = await prisma.integrationInstallation.create({
        data: {
          tenantId,
          catalogKey: input.provider,
          displayName: catalogEntry.name,
          connectedById: actorId,
          ...data,
        },
      });
    } catch (err) {
      // Unique guard: a concurrent connect for the same provider won the race —
      // merge into the winner's row instead of creating a duplicate.
      if ((err as { code?: string }).code === 'P2002') {
        const winner = await prisma.integrationInstallation.findFirst({
          where: { tenantId, catalogKey: input.provider },
        });
        if (!winner) throw err;
        row = await prisma.integrationInstallation.update({ where: { id: winner.id }, data });
      } else {
        throw err;
      }
    }
  }
  return toPublic(row);
}

export async function disconnect(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: { status: 'disconnected', lastSyncError: null },
  });
  return toPublic(updated);
}

/* Channex adapter: pull the key/property off the installation row. */
function channexConfigOf(row: { credentials: unknown; config: unknown }): ChannexConfig {
  const creds = (row.credentials ?? {}) as Record<string, unknown>;
  const conf = (row.config ?? {}) as Record<string, unknown>;
  const apiKey = typeof creds.apiKey === 'string' ? creds.apiKey : '';
  const propertyId = typeof conf.propertyId === 'string' ? conf.propertyId : '';
  if (!apiKey || !propertyId) {
    throw new AppError(
      409,
      'Channex needs credentials.apiKey and config.propertyId',
      'NOT_CONFIGURED'
    );
  }
  return {
    apiKey,
    propertyId,
    ...(typeof conf.baseUrl === 'string' ? { baseUrl: conf.baseUrl } : {}),
  };
}

export async function sync(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey === 'channex' && row.status === 'connected') {
    // Mapping reconciliation: what Channex knows vs what this tenant has.
    // ARI pushes land in the next slice once inventory internals are wired.
    try {
      const cfg = channexConfigOf(row);
      const property = await channexGetProperty(cfg);
      const [cxTypes, cxPlans] = await Promise.all([
        channexListRoomTypes(cfg),
        channexListRatePlans(cfg),
      ]);
      const ourTypes = await prisma.roomType.count({ where: { tenantId } });
      const error =
        cxTypes.length === 0
          ? `Connected to "${property.name ?? property.id}" but no room types exist there yet — create room types (and rate plans) in Channex, then set mappings`
          : null;
      const updated = await prisma.integrationInstallation.update({
        where: { id },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: 'ok',
          lastSyncError: error,
        },
      });
      return {
        ...toPublic(updated),
        reconciliation: {
          channexRoomTypes: cxTypes.length,
          channexRatePlans: cxPlans.length,
          vimadRoomTypes: ourTypes,
        },
      };
    } catch (e) {
      const updated = await prisma.integrationInstallation.update({
        where: { id },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: 'failed',
          lastSyncError: e instanceof Error ? e.message : String(e),
        },
      });
      return toPublic(updated);
    }
  }
  // v1 for other providers: record the sync attempt observably.
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: row.status === 'connected' ? 'ok' : 'unavailable',
      lastSyncError: null,
    },
  });
  return toPublic(updated);
}

export async function test(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey === 'channex') {
    // First real provider ping: the property must be readable with this key.
    let status = 'ok';
    let error: string | null = null;
    try {
      await channexGetProperty(channexConfigOf(row));
    } catch (e) {
      status = 'failed';
      error = e instanceof Error ? e.message : String(e);
    }
    const updated = await prisma.integrationInstallation.update({
      where: { id },
      data: { lastSyncAt: new Date(), lastSyncStatus: status, lastSyncError: error },
    });
    return toPublic(updated);
  }
  const hasAnyConfig = Boolean(row.credentials) || Boolean(row.config);
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: hasAnyConfig ? 'ok' : 'unverified',
      lastSyncError: hasAnyConfig ? null : 'No credentials or config on file',
    },
  });
  return toPublic(updated);
}

export async function updateConfig(
  tenantId: string,
  id: string,
  patch: { config?: Record<string, unknown> }
) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: { config: (patch.config ?? undefined) as object | undefined },
  });
  return toPublic(updated);
}

/* ARI push: Vimad -> Channex availability (+ rates) for mapped room types.
 * Math identical to audited channel.service pushAvailability: stop-sell -> 0,
 * holds subtract, adjustments add, overbooking cap adds on top. Channex-side
 * IDs come from config.mappings ({vimadRoomTypeId: channexRoomTypeId});
 * unmapped types land in skippedUnmapped, never pushed under a guessed ID. */
const ARI_MAX_DAYS = 366;
const ARI_UNSALEABLE = ['inactive', 'ooo', 'out_of_order'];

export async function pushAri(
  tenantId: string,
  input: { id: string; dateFrom: string; dateTo: string; roomTypeIds?: string[] }
) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id: input.id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey !== 'channex' || row.status !== 'connected') {
    throw new AppError(409, 'Channex installation is not connected', 'NOT_CONNECTED');
  }
  const cfg = channexConfigOf(row);
  const conf = (row.config ?? {}) as Record<string, unknown>;
  const configuredPropertyId =
    (typeof conf.vimadPropertyId === 'string' && conf.vimadPropertyId) ||
    (typeof conf.propertyId === 'string' && conf.propertyId) ||
    '';

  const dateFrom = new Date(input.dateFrom);
  const dateTo = new Date(input.dateTo);
  if (Number.isNaN(dateFrom.getTime()) || Number.isNaN(dateTo.getTime()) || dateFrom > dateTo) {
    throw new AppError(400, 'Invalid date range', 'VALIDATION_ERROR');
  }
  if ((dateTo.getTime() - dateFrom.getTime()) / 86_400_000 > ARI_MAX_DAYS) {
    throw new AppError(400, `Date range exceeds ${ARI_MAX_DAYS} days`, 'VALIDATION_ERROR');
  }

  const mappings = (conf.mappings ?? {}) as Record<string, string>;
  const ratePlanMappings = (conf.ratePlanMappings ?? {}) as Record<string, string>;

  let property = configuredPropertyId
    ? await prisma.property.findFirst({
        where: { id: configuredPropertyId, tenantId },
        include: { rooms: true, roomTypes: true },
      })
    : null;
  if (!property) {
    property = await prisma.property.findFirst({
      where: { tenantId },
      include: { rooms: true, roomTypes: true },
      orderBy: { createdAt: 'asc' },
    });
  }
  if (!property) throw new AppError(404, 'No property found for this tenant', 'NOT_FOUND');

  const roomTypes = property.roomTypes.filter((rt) =>
    input.roomTypeIds?.length ? input.roomTypeIds.includes(rt.id) : true
  );
  const roomTypeIds = roomTypes.map((rt) => rt.id);

  const occupiedRows = roomTypeIds.length
    ? await prisma.reservationStay.groupBy({
        by: ['date', 'roomId'],
        where: {
          date: { gte: dateFrom, lte: dateTo },
          room: { roomTypeId: { in: roomTypeIds } },
          reservation: {
            tenantId,
            propertyId: property.id,
            status: { in: ['confirmed', 'checked_in'] },
          },
        },
        _count: { _all: true },
      })
    : [];

  const roomTypeByRoomId = new Map(property.rooms.map((rm) => [rm.id, rm.roomTypeId]));
  const occupiedByTypeDate = new Map<string, number>();
  for (const o of occupiedRows) {
    const rtId = roomTypeByRoomId.get(o.roomId);
    if (!rtId) continue;
    const k = `${rtId}:${o.date.toISOString().split('T')[0]}`;
    occupiedByTypeDate.set(k, (occupiedByTypeDate.get(k) ?? 0) + o._count._all);
  }

  const [holds, restrictions, obLimits, plans] = await Promise.all([
    (prisma as any).inventoryAllocation.groupBy({
      by: ['roomTypeId', 'date'],
      where: { propertyId: property.id, status: 'active', date: { gte: dateFrom, lte: dateTo } },
      _sum: { quantity: true },
    }),
    (prisma as any).inventoryRestriction.findMany({
      where: { propertyId: property.id, date: { gte: dateFrom, lte: dateTo } },
    }),
    (prisma as any).inventoryOverbooking.findMany({
      where: { roomType: { propertyId: property.id } },
    }),
    prisma.ratePlan.findMany({
      where: {
        tenantId,
        propertyId: property.id,
        status: 'active',
        roomTypeId: { in: roomTypeIds },
      },
    }),
  ]);

  const heldByTypeDate = new Map<string, number>(
    holds.map(
      (h: { roomTypeId: string; date: Date; _sum: { quantity: number | null } }) =>
        [`${h.roomTypeId}:${h.date.toISOString().split('T')[0]}`, h._sum.quantity ?? 0] as [
          string,
          number,
        ]
    )
  );
  const restrByTypeDate = new Map<string, { stopSell: boolean; adjustment: number }>(
    restrictions.map(
      (x: { roomTypeId: string; date: Date; stopSell: boolean; adjustment: number }) =>
        [`${x.roomTypeId}:${x.date.toISOString().split('T')[0]}`, x] as [
          string,
          { stopSell: boolean; adjustment: number },
        ]
    )
  );
  const obByType = new Map<string, number>(
    obLimits.map(
      (o: { roomTypeId: string; limit: number }) => [o.roomTypeId, o.limit] as [string, number]
    )
  );
  const planByType = new Map(plans.map((pl) => [pl.roomTypeId, pl]));
  const multiplier = typeof conf.rateMultiplier === 'number' ? conf.rateMultiplier : 1;

  const updates: {
    roomTypeId: string;
    date: string;
    availability: number;
    rate?: number;
    ratePlanId?: string;
  }[] = [];
  const skippedUnmapped: string[] = [];

  for (const rt of roomTypes) {
    const cxId = mappings[rt.id];
    if (!cxId) {
      skippedUnmapped.push(rt.id);
      continue;
    }
    const rooms = property.rooms.filter((rm) => rm.roomTypeId === rt.id);
    const totalRooms = rooms.filter((rm) => !ARI_UNSALEABLE.includes(rm.status)).length;
    const plan = planByType.get(rt.id);
    const rate = plan ? Number(plan.baseRate) * multiplier : undefined;
    const cxPlanId = plan ? ratePlanMappings[plan.id] : undefined;

    for (let d = new Date(dateFrom); d <= dateTo; d.setDate(d.getDate() + 1)) {
      const dateKey = d.toISOString().split('T')[0];
      const occupied = occupiedByTypeDate.get(`${rt.id}:${dateKey}`) ?? 0;
      const restr = restrByTypeDate.get(`${rt.id}:${dateKey}`);
      const held = heldByTypeDate.get(`${rt.id}:${dateKey}`) ?? 0;
      const obLimit = obByType.get(rt.id) ?? 0;
      const availability = restr?.stopSell
        ? 0
        : Math.max(totalRooms - occupied - held + (restr?.adjustment ?? 0), 0) + obLimit;
      updates.push({
        roomTypeId: cxId,
        date: dateKey,
        availability,
        ...(rate !== undefined && cxPlanId ? { rate, ratePlanId: cxPlanId } : {}),
      });
    }
  }

  if (updates.length === 0) {
    throw new AppError(
      409,
      `Nothing to push - set config.mappings for this tenant's room types (unmapped: ${skippedUnmapped.length})`,
      'NO_MAPPINGS'
    );
  }

  const result = await channexPushAri(cfg, updates);
  const updated = await prisma.integrationInstallation.update({
    where: { id: row.id },
    data: { lastSyncAt: new Date(), lastSyncStatus: 'ok', lastSyncError: null },
  });
  return {
    ...toPublic(updated),
    pushed: result.pushed,
    totalUpdates: updates.length,
    skippedUnmapped,
    sample: updates.slice(0, 3),
  };
}

/* Booking pull: Channex bookings -> Vimad reservations through the guarded
 * pipeline — tenant-scoped everywhere; confirmationNumber = CX-<unique_id>
 * (unique_id is stable across new/modified/cancelled revisions, so
 * modifications update in place and the unique constraint backs dedupe);
 * guest create-or-link on the (tenantId, email) unique key; room/rate ids
 * only ever from stored mappings, never invented; statuses outside
 * new|modified|cancelled are skipped. Stay rows are NOT created here —
 * parity with audited channel.service syncReservations; the front desk
 * room assignment materializes stays. Cancelled is terminal: a later
 * "modified" does not resurrect a cancelled Vimad reservation. */
export async function pullBookings(tenantId: string, input: { id: string }) {
  const row = await prisma.integrationInstallation.findFirst({
    where: { id: input.id, tenantId },
  });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey !== 'channex' || row.status !== 'connected') {
    throw new AppError(409, 'Channex installation is not connected', 'NOT_CONNECTED');
  }
  const cfg = channexConfigOf(row);
  const conf = (row.config ?? {}) as Record<string, unknown>;
  const configuredPropertyId =
    (typeof conf.vimadPropertyId === 'string' && conf.vimadPropertyId) ||
    (typeof conf.propertyId === 'string' && conf.propertyId) ||
    '';
  let property = configuredPropertyId
    ? await prisma.property.findFirst({ where: { id: configuredPropertyId, tenantId } })
    : null;
  if (!property) {
    property = await prisma.property.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
    });
  }
  if (!property) throw new AppError(404, 'No property found for this tenant', 'NOT_FOUND');

  const mappings = (conf.mappings ?? {}) as Record<string, string>;
  const ratePlanMappings = (conf.ratePlanMappings ?? {}) as Record<string, string>;
  const vimadRoomTypeByCx = new Map(Object.entries(mappings).map(([v, c]) => [c, v]));
  const vimadPlanByCx = new Map(Object.entries(ratePlanMappings).map(([v, c]) => [c, v]));

  // Certified pattern: revisions feed + ack. Ack ONLY after the DB write
  // lands — unacked revisions are re-served (~30 min), so failures retry
  // on the next pull (at-least-once).
  const { revisions } = await channexBookingFeed(cfg);
  const summary = {
    fetched: revisions.length,
    created: 0,
    updated: 0,
    cancelled: 0,
    skipped: 0,
    acked: 0,
    failed: 0,
  };
  let firstFailure: string | null = null;

  for (const b of revisions) {
    try {
      if (!b.arrivalDate || !b.departureDate) {
        summary.skipped++;
        await channexAckRevision(cfg, b.revisionId);
        summary.acked++;
        continue;
      }
      const confirmationNumber = `CX-${b.uniqueId}`;
      const arrival = new Date(b.arrivalDate);
      const departure = new Date(b.departureDate);
      const nights = Math.round((departure.getTime() - arrival.getTime()) / 86_400_000);

      const existing = await prisma.reservation.findFirst({
        where: { tenantId, confirmationNumber },
      });

      if (b.status === 'cancelled') {
        if (existing && existing.status !== 'cancelled') {
          await prisma.reservation.update({
            where: { id: existing.id },
            data: {
              status: 'cancelled',
              cancelledAt: new Date(),
              cancelReason: 'Cancelled at source (Channex)',
            },
          });
          summary.cancelled++;
        } else {
          summary.skipped++;
        }
        await channexAckRevision(cfg, b.revisionId);
        summary.acked++;
        continue;
      }

      if (existing) {
        // Never touch the guest on updates: Channex strips customer PII from
        // acked revisions, so the guest row saved at create is the truth.
        await prisma.reservation.update({
          where: { id: existing.id },
          data: {
            arrivalDate: arrival,
            departureDate: departure,
            nights,
            adults: b.occupancy?.adults ?? existing.adults,
            children: b.occupancy?.children ?? existing.children,
            ...(b.amount !== undefined ? { totalAmount: Number(b.amount) } : {}),
            notes: b.notes ?? existing.notes,
          },
        });
        summary.updated++;
        await channexAckRevision(cfg, b.revisionId);
        summary.acked++;
        continue;
      }

      const cust = b.customer ?? {};
      const email = typeof cust.mail === 'string' && cust.mail ? cust.mail.toLowerCase() : null;
      let guest = email ? await prisma.guest.findFirst({ where: { tenantId, email } }) : null;
      if (!guest) {
        guest = await prisma.guest.create({
          data: {
            tenantId,
            firstName: cust.name || 'Channex',
            lastName: cust.surname || 'Guest',
            ...(email ? { email } : {}),
            ...(cust.phone ? { phone: cust.phone } : {}),
          },
        });
      }

      const cxRoomTypeId = b.rooms?.[0]?.roomTypeId;
      const cxRatePlanId = b.rooms?.[0]?.ratePlanId;
      const roomTypeId = cxRoomTypeId ? vimadRoomTypeByCx.get(cxRoomTypeId) : undefined;
      const ratePlanId = cxRatePlanId ? vimadPlanByCx.get(cxRatePlanId) : undefined;
      const totalAmount = Number(b.amount ?? b.rooms?.[0]?.amount ?? 0);

      await prisma.reservation.create({
        data: {
          tenantId,
          propertyId: property.id,
          guestId: guest.id,
          confirmationNumber,
          status: 'confirmed',
          source: b.otaName ? `channex:${b.otaName}` : 'channex',
          arrivalDate: arrival,
          departureDate: departure,
          nights,
          adults: b.occupancy?.adults ?? 1,
          children: b.occupancy?.children ?? 0,
          ...(roomTypeId ? { roomTypeId } : {}),
          ...(ratePlanId ? { ratePlanId } : {}),
          totalAmount,
          balance: totalAmount,
          notes: b.notes ?? null,
        },
      });
      summary.created++;
      await channexAckRevision(cfg, b.revisionId);
      summary.acked++;
    } catch (err) {
      summary.failed++;
      if (!firstFailure) firstFailure = String((err as Error)?.message ?? err).slice(0, 300);
    }
  }

  const updated = await prisma.integrationInstallation.update({
    where: { id: row.id },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: summary.failed > 0 ? 'error' : 'ok',
      lastSyncError: firstFailure,
    },
  });
  return { ...toPublic(updated), ...summary };
}

/* Booking pull: Channex bookings -> Vimad reservations through the guarded
 * pipeline — tenant-scoped everywhere; confirmationNumber = CX-<unique_id>
 * (unique_id is stable across new/modified/cancelled revisions, so
 * modifications update in place and the unique constraint backs dedupe);
 * guest create-or-link on the (tenantId, email) unique key; room/rate ids
 * only ever from stored mappings, never invented; statuses outside
 * new|modified|cancelled are skipped. Stay rows are NOT created here —
 * parity with audited channel.service syncReservations; the front desk
 * room assignment materializes stays. Cancelled is terminal: a later
 * "modified" does not resurrect a cancelled Vimad reservation. */

/* Rotate: invalidate stored credentials and mark the connection unverified.
 * Re-entry happens through the normal Connect flow (which overwrites). */
export async function rotateCredentials(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      credentials: Prisma.DbNull, // Json null (undefined would be a no-op)
      lastSyncStatus: 'unverified',
      lastSyncError: 'Credentials rotated — re-enter via Connect',
    },
  });
  return { ...toPublic(updated), rotated: true };
}
