/* apps/api/src/modules/keys/keys.routes.ts — [KEYS] V1-prime: room key/card
 * issuance registry. Issue at check-in, return at check-out, mark lost.
 * One ACTIVE issuance per room (409 on conflict). Permissions ride the task
 * pair until a dedicated keys permission is seeded. */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  authMiddleware,
  requirePermission,
  tenantScope,
  type AuthenticatedRequest,
} from '../auth/auth.middleware.js';
import { validateBody, validateQuery } from '../../common/validate.js';
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';

export const keysRouter = Router();
keysRouter.use(authMiddleware, tenantScope);

async function auditKey(
  tenantId: string,
  propertyId: string,
  action: 'key_issued' | 'key_returned' | 'key_lost' | 'key_voided',
  issuanceId: string,
  metadata: Record<string, unknown>
) {
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: null,
      action,
      entity: 'key_issuance',
      entityId: issuanceId,
      propertyId,
      metadata: metadata as Prisma.InputJsonObject,
      ipAddress: '0.0.0.0',
    },
  });
}

const listQuerySchema = z.object({
  propertyId: z.string().optional(),
  status: z.string().optional(),
});
const issueSchema = z.object({
  roomId: z.string().min(1),
  reservationId: z.string().optional(),
  guestName: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
  expiresAt: z.string().optional(),
});

keysRouter.get(
  '/',
  requirePermission('task', 'read'),
  validateQuery(listQuerySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenantId = (req as AuthenticatedRequest).auth.tenantId;
      const q = req.validatedQuery as { propertyId?: string; status?: string };
      const issuances = await prisma.keyIssuance.findMany({
        where: {
          tenantId,
          ...(q.propertyId ? { propertyId: q.propertyId } : {}),
          ...(q.status ? { status: q.status } : {}),
        },
        include: { room: { select: { number: true } } },
        orderBy: { issuedAt: 'desc' },
        take: 300,
      });
      res.json({ data: issuances });
    } catch (err) {
      next(err);
    }
  }
);

keysRouter.post(
  '/issue',
  requirePermission('task', 'create'),
  validateBody(issueSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = (req as AuthenticatedRequest).auth;
      const body = req.validatedBody as {
        roomId: string;
        reservationId?: string;
        guestName?: string;
        notes?: string;
        expiresAt?: string;
      };
      const room = await prisma.room.findFirst({
        where: { id: body.roomId, tenantId: auth.tenantId },
        select: { id: true, number: true, propertyId: true },
      });
      if (!room) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Room not found' } });
        return;
      }
      // F7-03 G4: a supplied reservation must belong to THIS tenant — the
      // room tenancy check alone never covered it.
      if (body.reservationId) {
        const reservation = await prisma.reservation.findFirst({
          where: { id: body.reservationId, tenantId: auth.tenantId },
          select: { id: true },
        });
        if (!reservation) {
          res.status(404).json({
            error: { code: 'NOT_FOUND', message: 'Reservation not found in this tenant' },
          });
          return;
        }
      }
      const active = await prisma.keyIssuance.findFirst({
        where: { roomId: room.id, status: 'active' },
      });
      if (active) {
        res.status(409).json({
          error: { code: 'CONFLICT', message: `Room ${room.number} already has an active key` },
        });
        return;
      }
      const issuer = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { firstName: true, lastName: true, email: true },
      });
      const issuance = await prisma.keyIssuance.create({
        data: {
          tenantId: auth.tenantId,
          propertyId: room.propertyId,
          roomId: room.id,
          reservationId: body.reservationId ?? null,
          guestName: body.guestName ?? null,
          issuedBy: auth.userId,
          issuerName:
            [issuer?.firstName, issuer?.lastName].filter(Boolean).join(' ') ||
            issuer?.email ||
            'Staff',
          notes: body.notes ?? null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        },
      });
      await auditKey(auth.tenantId, room.propertyId, 'key_issued', issuance.id, {
        roomId: room.id,
        roomNumber: room.number,
        reservationId: body.reservationId ?? null,
      });
      res.status(201).json({ data: issuance });
    } catch (err) {
      next(err);
    }
  }
);

const closeSchema = z.object({ notes: z.string().max(500).optional() });

keysRouter.post(
  '/:id/return',
  requirePermission('task', 'update'),
  validateBody(closeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenantId = (req as AuthenticatedRequest).auth.tenantId;
      const { notes } = req.validatedBody as { notes?: string };
      const updated = await prisma.keyIssuance.updateMany({
        where: { id: req.params.id, tenantId, status: 'active' },
        data: { status: 'returned', returnedAt: new Date(), ...(notes ? { notes } : {}) },
      });
      if (updated.count === 0) {
        res.status(409).json({ error: { code: 'CONFLICT', message: 'No active issuance' } });
        return;
      }
      const returned = await prisma.keyIssuance.findFirst({ where: { id: String(req.params.id), tenantId } });
      if (returned) {
        await auditKey(tenantId, returned.propertyId, 'key_returned', returned.id, {
          roomId: returned.roomId,
          reservationId: returned.reservationId,
        });
      }
      res.json({ data: { returned: true } });
    } catch (err) {
      next(err);
    }
  }
);

keysRouter.post(
  '/:id/lost',
  requirePermission('task', 'update'),
  validateBody(closeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenantId = (req as AuthenticatedRequest).auth.tenantId;
      const { notes } = req.validatedBody as { notes?: string };
      const updated = await prisma.keyIssuance.updateMany({
        where: { id: req.params.id, tenantId, status: 'active' },
        data: { status: 'lost', returnedAt: new Date(), ...(notes ? { notes } : {}) },
      });
      if (updated.count === 0) {
        res.status(409).json({ error: { code: 'CONFLICT', message: 'No active issuance' } });
        return;
      }
      const lostRow = await prisma.keyIssuance.findFirst({ where: { id: String(req.params.id), tenantId } });
      if (lostRow) {
        await auditKey(tenantId, lostRow.propertyId, 'key_lost', lostRow.id, {
          roomId: lostRow.roomId,
          reservationId: lostRow.reservationId,
        });
      }
      res.json({ data: { lost: true } });
    } catch (err) {
      next(err);
    }
  }
);

keysRouter.post(
  '/:id/void',
  requirePermission('task', 'update'),
  validateBody(closeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tenantId = (req as AuthenticatedRequest).auth.tenantId;
      const { notes } = req.validatedBody as { notes?: string };
      const updated = await prisma.keyIssuance.updateMany({
        where: { id: req.params.id, tenantId, status: 'active' },
        data: { status: 'voided', voidedAt: new Date(), ...(notes ? { notes } : {}) },
      });
      if (updated.count === 0) {
        res.status(409).json({ error: { code: 'CONFLICT', message: 'No active issuance' } });
        return;
      }
      const row = await prisma.keyIssuance.findUnique({ where: { id: String(req.params.id) } });
      if (row) {
        await auditKey(tenantId, row.propertyId, 'key_voided', row.id, {
          roomId: row.roomId,
          reservationId: row.reservationId,
          reason: notes ?? null,
        });
      }
      res.json({ data: row });
    } catch (err) {
      next(err);
    }
  }
);
