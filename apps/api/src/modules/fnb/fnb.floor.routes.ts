/* apps/api/src/modules/fnb/fnb.floor.routes.ts — 9C dining bookings and
 * waitlist under the existing FnB staff guards (mounted at /v1/fnb). */
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { authMiddleware, tenantScope, requirePermission } from '../auth/auth.middleware.js';

export const fnbFloorRouter = Router();

fnbFloorRouter.use(authMiddleware, tenantScope);

/* ─── 9C: dining bookings ─── */
const BOOKING_FLOW: Record<string, string[]> = {
  booked: ['seated', 'no_show', 'cancelled'],
  seated: ['completed'],
  no_show: [],
  cancelled: [],
  completed: [],
};

fnbFloorRouter.post('/bookings', requirePermission('ticket', 'update'), async (req, res, next) => {
  try {
    const parsed = z
      .object({
        propertyId: z.string().min(1),
        name: z.string().min(1).max(120),
        partySize: z.number().int().min(1).max(30),
        phone: z.string().max(40).optional(),
        tableId: z.string().optional(),
        startsAt: z.coerce.date(),
        endsAt: z.coerce.date().optional(),
        notes: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid booking' } });
      return;
    }
    if (parsed.data.tableId) {
      const t = await prisma.fnBTable.findFirst({
        where: { id: parsed.data.tableId, tenantId: req.tenantId, propertyId: parsed.data.propertyId },
      });
      if (!t) throw new AppError(404, 'Table not found in this property', 'NOT_FOUND');
    }
    const data = await prisma.fnBReservation.create({
      data: { tenantId: req.tenantId, status: 'booked', ...parsed.data },
    });
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
});

fnbFloorRouter.get('/bookings', requirePermission('ticket', 'read'), async (req, res, next) => {
  try {
    const q = req.query as Record<string, string>;
    const rows = await prisma.fnBReservation.findMany({
      where: {
        tenantId: req.tenantId,
        ...(q.propertyId ? { propertyId: q.propertyId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      orderBy: { startsAt: 'asc' },
      take: 200,
    });
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

fnbFloorRouter.post(
  '/bookings/:id/status',
  requirePermission('ticket', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({ status: z.enum(['seated', 'no_show', 'cancelled', 'completed']) })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid status' } });
        return;
      }
      const booking = await prisma.fnBReservation.findFirst({
        where: { id: String(req.params.id), tenantId: req.tenantId },
      });
      if (!booking) throw new AppError(404, 'Booking not found', 'NOT_FOUND');
      const allowed = BOOKING_FLOW[booking.status] ?? [];
      if (!allowed.includes(parsed.data.status)) {
        throw new AppError(
          409,
          `Cannot move a ${booking.status} booking to ${parsed.data.status}`,
          'INVALID_TRANSITION',
          { allowed }
        );
      }
      const data = await prisma.fnBReservation.update({
        where: { id: booking.id },
        data: { status: parsed.data.status },
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

fnbFloorRouter.post(
  '/bookings/:id/seat',
  requirePermission('ticket', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({ tableId: z.string().min(1), checkId: z.string().min(1) })
        .safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: { code: 'VALIDATION_ERROR', message: 'tableId + checkId required' } });
        return;
      }
      const data = await prisma.$transaction(async (tx) => {
        const booking = await tx.fnBReservation.findFirst({
          where: { id: String(req.params.id), tenantId: req.tenantId },
        });
        if (!booking) throw new AppError(404, 'Booking not found', 'NOT_FOUND');
        if (booking.status !== 'booked') {
          throw new AppError(409, `Booking is ${booking.status}`, 'INVALID_TRANSITION');
        }
        const table = await tx.fnBTable.findFirst({
          where: { id: parsed.data.tableId, tenantId: req.tenantId },
        });
        if (!table) throw new AppError(404, 'Table not found', 'NOT_FOUND');
        const check = await tx.tillCheck.findFirst({
          where: { id: parsed.data.checkId, tenantId: req.tenantId },
        });
        if (!check) throw new AppError(404, 'Check not found', 'NOT_FOUND');
        if (check.status !== 'open')
          throw new AppError(409, 'Only open checks can be seated', 'CHECK_CLOSED');
        if (check.propertyId !== table.propertyId || booking.propertyId !== table.propertyId) {
          throw new AppError(409, 'Check, booking and table must share a property', 'CROSS_PROPERTY');
        }
        const claimed = await tx.fnBTable.updateMany({
          where: { id: table.id, tenantId: req.tenantId, status: 'free' },
          data: { status: 'seated', checkId: check.id },
        });
        if (claimed.count === 0) {
          throw new AppError(409, `Table is ${table.status} — free it first`, 'TABLE_BUSY');
        }
        return tx.fnBReservation.update({
          where: { id: booking.id },
          data: { status: 'seated', tableId: table.id },
        });
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

/* ─── 9C: waitlist ─── */
fnbFloorRouter.post('/waitlist', requirePermission('ticket', 'update'), async (req, res, next) => {
  try {
    const parsed = z
      .object({
        propertyId: z.string().min(1),
        name: z.string().min(1).max(120),
        partySize: z.number().int().min(1).max(30),
        phone: z.string().max(40).optional(),
        quotedMinutes: z.number().int().min(0).max(600).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid waitlist entry' } });
      return;
    }
    const data = await prisma.fnBWaitlistEntry.create({
      data: { tenantId: req.tenantId, status: 'waiting', ...parsed.data },
    });
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
});

fnbFloorRouter.get('/waitlist', requirePermission('ticket', 'read'), async (req, res, next) => {
  try {
    const q = req.query as Record<string, string>;
    const rows = await prisma.fnBWaitlistEntry.findMany({
      where: {
        tenantId: req.tenantId,
        ...(q.propertyId ? { propertyId: q.propertyId } : {}),
        ...(q.status ? { status: q.status } : {}),
      },
      orderBy: { bookedAt: 'asc' },
      take: 200,
    });
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

fnbFloorRouter.post(
  '/waitlist/:id/status',
  requirePermission('ticket', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({ status: z.enum(['seated', 'left']) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid status' } });
        return;
      }
      const entry = await prisma.fnBWaitlistEntry.findFirst({
        where: { id: String(req.params.id), tenantId: req.tenantId },
      });
      if (!entry) throw new AppError(404, 'Waitlist entry not found', 'NOT_FOUND');
      if (entry.status !== 'waiting') {
        throw new AppError(409, `Entry is already ${entry.status}`, 'INVALID_TRANSITION');
      }
      const data = await prisma.fnBWaitlistEntry.update({
        where: { id: entry.id },
        data: {
          status: parsed.data.status,
          ...(parsed.data.status === 'seated' ? { seatedAt: new Date() } : {}),
        },
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

fnbFloorRouter.post(
  '/waitlist/:id/promote',
  requirePermission('ticket', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({ startsAt: z.coerce.date().optional() })
        .safeParse(req.body ?? {});
      const entry = await prisma.fnBWaitlistEntry.findFirst({
        where: { id: String(req.params.id), tenantId: req.tenantId },
      });
      if (!entry) throw new AppError(404, 'Waitlist entry not found', 'NOT_FOUND');
      if (entry.status !== 'waiting') {
        throw new AppError(409, `Entry is already ${entry.status}`, 'INVALID_TRANSITION');
      }
      const result = await prisma.$transaction(async (tx) => {
        const booking = await tx.fnBReservation.create({
          data: {
            tenantId: entry.tenantId,
            propertyId: entry.propertyId,
            name: entry.name,
            partySize: entry.partySize,
            phone: entry.phone,
            startsAt: parsed.data?.startsAt ?? new Date(),
            notes: `Promoted from the waitlist (quoted ${entry.quotedMinutes ?? '—'} min)`,
          },
        });
        await tx.fnBWaitlistEntry.update({
          where: { id: entry.id },
          data: { status: 'seated', seatedAt: new Date() },
        });
        return booking;
      });
      res.json({ data: { entryId: entry.id, booking: result } });
    } catch (err) {
      next(err);
    }
  }
);
