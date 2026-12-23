/* apps/api/src/modules/preauth/preauth.routes.ts — preauth hold API. */
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, tenantScope, requirePermission } from '../auth/auth.middleware.js';
import { paystackTenantScope } from '../../common/paystack-scope.js';
import {
  createHold,
  capture,
  voidHold,
  listHolds,
  verifyHoldByReference,
} from './preauth.service.js';

export const preauthRouter = Router();

/* Public: the guest's browser returns here from Paystack's hosted page. */
preauthRouter.get('/verify/:reference', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ data: await verifyHoldByReference(String(req.params.reference)) });
  } catch (err) {
    next(err);
  }
});

preauthRouter.use(authMiddleware, tenantScope);
preauthRouter.use(paystackTenantScope);

preauthRouter.get('/', requirePermission('folio', 'read'), async (req, res, next) => {
  try {
    const q = req.query as Record<string, string>;
    res.json({ data: await listHolds(req.tenantId, q.reservationId) });
  } catch (err) {
    next(err);
  }
});

preauthRouter.post(
  '/',
  requirePermission('folio', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          propertyId: z.string().min(1),
          reservationId: z.string().min(1),
          email: z.string().email(),
          amountMinor: z.number().int().positive(),
          currency: z.string().max(3).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'propertyId + reservationId + email + amountMinor required',
          },
        });
        return;
      }
      const data = await createHold(req.tenantId, parsed.data);
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

preauthRouter.post(
  '/:id/capture',
  requirePermission('folio', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      // F7-03 G3: bounded partial capture against an explicit folio, with reason.
      const parsed = z
        .object({
          amountMinor: z.number().int().positive().optional(),
          folioId: z.string().min(1).optional(),
          reason: z.string().max(300).optional(),
        })
        .safeParse(req.body ?? {});
      const opts = parsed.success ? parsed.data : undefined;
      const data = await capture(req.tenantId, String(req.params.id), opts);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

preauthRouter.post(
  '/:id/void',
  requirePermission('folio', 'update'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reason =
        (req.body as { reason?: string } | undefined)?.reason?.slice(0, 300) ?? undefined;
      const data = await voidHold(req.tenantId, String(req.params.id), reason);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);
