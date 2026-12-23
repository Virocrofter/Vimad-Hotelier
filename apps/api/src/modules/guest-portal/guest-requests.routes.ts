/* apps/api/src/modules/guest-portal/guest-requests.routes.ts — F8-01
 * Unified guest requests: one list + one submit per stay token.
 * Every accepted submit writes exactly one canonical record
 * (HousekeepingTask / ConciergeItem / Ticket) plus one GuestRequestClaim
 * row — the durable mapping (stay <-> canonical record) that powers the
 * unified list, cross-stay denial, and clientMutationId duplicate retry.
 * Orders are read into the list from GuestOrder (they are created via the
 * commerce endpoint, which owns charging — F8-01 does not re-create them).
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { validateBody } from '../../common/validate.js';
import { resolveToken } from './guest-portal.service.js';
import { assertStayRequestsOpen } from './guest-stay-actions.js';
import { createGuestTicket } from '../tickets/tickets.service.js';

export const guestRequestsRouter = Router();

const SERVICE_REQUEST_TYPES = ['housekeeping', 'maintenance', 'concierge', 'amenity'];
const CONCIERGE_REQUEST_TYPES = [
  'wake_up_call',
  'restaurant_booking',
  'activity_booking',
  'special_request',
  // F7-04: arrival pickups are the one request creatable pre-arrival.
  'airport_pickup',
];

const submitSchema = z.object({
  kind: z.enum(['service_request', 'concierge', 'ticket']),
  type: z.string().min(1).max(50).optional(),
  title: z.string().min(1).max(200),
  message: z.string().max(2000).optional(),
  category: z.string().max(50).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  clientMutationId: z.string().min(8).max(64).optional(),
});

async function createCanonical(
  reservation: any,
  input: z.infer<typeof submitSchema>
): Promise<string> {
  const room = reservation.stays[0]?.room ?? null;

  if (input.kind === 'service_request') {
    const type = input.type ?? 'housekeeping';
    if (!SERVICE_REQUEST_TYPES.includes(type)) {
      throw new AppError(400, `Unsupported service_request type "${type}"`, 'VALIDATION_ERROR');
    }
    if ((type === 'housekeeping' || type === 'maintenance') && room) {
      const task = await prisma.housekeepingTask.create({
        data: {
          tenantId: reservation.tenantId,
          propertyId: reservation.propertyId,
          roomId: room.id,
          type: type === 'maintenance' ? 'maintenance' : 'cleaning',
          priority: 'normal',
          status: 'pending',
          notes: `Guest portal request: ${input.title}${input.message ? ` — ${input.message}` : ''}`,
          scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : new Date(),
        },
      });
      return task.id;
    }
    // concierge / amenity (or room not assigned yet) -> ConciergeItem.
    // F8-01 canonical fix: the reservation.notes append with a fake req-* id
    // is deleted — this path now persists a real record.
    const item = await prisma.conciergeItem.create({
      data: {
        tenantId: reservation.tenantId,
        propertyId: reservation.propertyId,
        type: 'special_request',
        title: input.title.slice(0, 200),
        description: input.message ?? null,
        guestId: reservation.guestId,
        reservationId: reservation.id,
        roomId: room?.id ?? null,
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        priceMinor: 0,
        source: 'guest_portal',
      },
    });
    return item.id;
  }

  if (input.kind === 'concierge') {
    const type = input.type ?? 'special_request';
    if (!CONCIERGE_REQUEST_TYPES.includes(type)) {
      throw new AppError(400, `Unsupported concierge type "${type}"`, 'VALIDATION_ERROR');
    }
    const item = await prisma.conciergeItem.create({
      data: {
        tenantId: reservation.tenantId,
        propertyId: reservation.propertyId,
        type,
        title: input.title.slice(0, 200),
        description: input.message?.slice(0, 2000) ?? null,
        guestId: reservation.guestId,
        reservationId: reservation.id,
        roomId: room?.id ?? null,
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        priceMinor: 0,
        source: 'guest_portal',
      },
    });
    return item.id;
  }

  // kind === 'ticket'
  const ticket = await createGuestTicket(
    reservation.tenantId,
    reservation.guestId,
    reservation.id,
    {
      subject: input.title,
      message: input.message ?? input.title,
      category: input.category ?? 'general',
      priority: input.priority ?? 'medium',
    }
  );
  return ticket.id;
}

// GET /stay/:token/requests — the ONLY list the unified hook consumes.
guestRequestsRouter.get(
  '/stay/:token/requests',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reservation = await resolveToken(String(req.params.token));
      const claims = await prisma.guestRequestClaim.findMany({
        where: { tenantId: reservation.tenantId, reservationId: reservation.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      const items: Record<string, unknown>[] = [];
      for (const c of claims) {
        let status = 'unknown';
        if (c.kind === 'ticket') {
          const t = await prisma.ticket.findFirst({
            where: { id: c.canonicalId, tenantId: c.tenantId },
            select: { status: true },
          });
          status = t?.status ?? 'unknown';
        } else {
          // service_request / concierge -> HousekeepingTask or ConciergeItem
          const hk = await prisma.housekeepingTask.findFirst({
            where: { id: c.canonicalId, tenantId: c.tenantId },
            select: { status: true },
          });
          const ci = hk
            ? null
            : await prisma.conciergeItem.findFirst({
                where: { id: c.canonicalId, tenantId: c.tenantId },
                select: {
                  status: true,
                  type: true,
                  scheduledAt: true,
                  tripStatus: true,
                  flightNumber: true,
                  metadata: true,
                },
              });
          status = hk?.status ?? ci?.status ?? 'unknown';
          if (ci) {
            // F7-04 C-2: scoped trip/flight metadata for the guest UI.
            const flight = (ci.metadata ?? {}) as { flight?: Record<string, unknown> };
            items.push({
              id: c.canonicalId,
              kind: c.kind,
              type: c.type ?? undefined,
              title: c.title,
              status,
              scheduledAt: ci.scheduledAt,
              tripStatus: ci.tripStatus,
              flightNumber: ci.flightNumber,
              flight: flight.flight ?? null,
              createdAt: c.createdAt,
            });
            continue;
          }
        }
        items.push({
          id: c.canonicalId,
          kind: c.kind,
          type: c.type ?? undefined,
          title: c.title,
          status,
          createdAt: c.createdAt,
        });
      }

      // Legacy guest concierge items (pre-F8-01, no claim row) belong to this
      // stay too — surfaced stay-scoped, never cross-stay.
      const claimed = new Set(claims.map((c) => c.canonicalId));
      const legacyItems = await prisma.conciergeItem.findMany({
        where: { tenantId: reservation.tenantId, reservationId: reservation.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          type: true,
          title: true,
          status: true,
          scheduledAt: true,
          tripStatus: true,
          flightNumber: true,
          metadata: true,
          createdAt: true,
        },
      });
      for (const li of legacyItems) {
        if (claimed.has(li.id)) continue;
        const flight = (li.metadata ?? {}) as { flight?: Record<string, unknown> };
        items.push({
          id: li.id,
          kind: 'concierge',
          type: li.type,
          title: li.title,
          status: li.status,
          scheduledAt: li.scheduledAt,
          tripStatus: li.tripStatus,
          flightNumber: li.flightNumber,
          flight: flight.flight ?? null,
          createdAt: li.createdAt,
        });
      }

      // Orders are created (and charged) by the commerce endpoint; surface
      // them here so the unified list is complete without double-writing.
      const orders = await prisma.guestOrder.findMany({
        where: { tenantId: reservation.tenantId, reservationId: reservation.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, status: true, total: true, createdAt: true },
      });
      for (const o of orders) {
        if (claimed.has(o.id)) continue;
        const lines = await prisma.guestOrderItem.findMany({ where: { orderId: o.id } });
        items.push({
          id: o.id,
          kind: 'order',
          title: 'Room service order',
          status: o.status,
          total: Number(o.total),
          items: lines.map((i) => ({ ...i, unitPrice: Number(i.unitPrice) })),
          createdAt: o.createdAt,
        });
      }

      items.sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
      return res.json({ data: items });
    } catch (err) {
      return next(err);
    }
  }
);

// POST /stay/:token/requests
guestRequestsRouter.post(
  '/stay/:token/requests',
  validateBody(submitSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reservation = await resolveToken(String(req.params.token));
      // F7-04 C-3: one phase rule for in-stay request creation.
      await assertStayRequestsOpen(reservation, req.validatedBody as { kind: string; type?: string });
      const input = req.validatedBody as z.infer<typeof submitSchema>;

      if (input.clientMutationId) {
        const existing = await prisma.guestRequestClaim.findUnique({
          where: {
            tenantId_clientMutationId: {
              tenantId: reservation.tenantId,
              clientMutationId: input.clientMutationId,
            },
          },
        });
        if (existing) {
          // Duplicate retry: same record, same id, no double write.
          return res.status(201).json({
            data: { id: existing.canonicalId, kind: existing.kind, deduplicated: true },
          });
        }
      }

      const canonicalId = await createCanonical(reservation, input);
      await prisma.guestRequestClaim.create({
        data: {
          tenantId: reservation.tenantId,
          propertyId: reservation.propertyId,
          reservationId: reservation.id,
          guestId: reservation.guestId,
          kind: input.kind,
          type: input.type ?? null,
          title: input.title,
          canonicalId,
          clientMutationId: input.clientMutationId ?? null,
        },
      });

      return res.status(201).json({ data: { id: canonicalId, kind: input.kind } });
    } catch (err) {
      return next(err);
    }
  }
);
