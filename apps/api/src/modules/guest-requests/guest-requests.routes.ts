/* apps/api/src/modules/guest-requests/guest-requests.routes.ts — F8-02
 * Staff "Guest requests" lens routes. task:read lists the aggregate + reads
 * internal notes; task:update runs every action (D7 lock). Guest-portal tokens
 * 401 at authMiddleware (wrong shape → no user → 401).
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  authMiddleware,
  tenantScope,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth/auth.middleware.js';
import { validateBody, validateQuery } from '../../common/validate.js';
import {
  listGuestRequests,
  dispatchAction,
  listNotes,
  REQUEST_KINDS,
  REQUEST_ACTIONS,
  type RequestKind,
  type RequestAction,
} from './guest-requests.service.js';

export const guestRequestsStaffRouter = Router();

guestRequestsStaffRouter.use(authMiddleware, tenantScope);

const listQuerySchema = z.object({
  status: z.string().optional(),
  kind: z.string().optional(),
  propertyId: z.string().optional(),
  openOnly: z.enum(['true', 'false']).optional(),
  q: z.string().optional(),
});

const kindSchema = z.enum(REQUEST_KINDS);
const actionSchema = z.enum(REQUEST_ACTIONS);
const actionBodySchema = z.object({
  assigneeId: z.string().min(1).max(64).optional(),
  reason: z.string().max(500).optional(),
  body: z.string().max(2000).optional(),
});

guestRequestsStaffRouter.get(
  '/',
  requirePermission('task', 'read'),
  validateQuery(listQuerySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const data = await listGuestRequests(
        authReq.tenantId,
        req.validatedQuery as z.infer<typeof listQuerySchema>
      );
      return res.json({ data });
    } catch (err) {
      return next(err);
    }
  }
);

guestRequestsStaffRouter.get(
  '/:kind/:id/notes',
  requirePermission('task', 'read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const kind = kindSchema.parse(req.params.kind) as RequestKind;
      const data = await listNotes(authReq.tenantId, kind, req.params.id);
      return res.json({ data });
    } catch (err) {
      return next(err);
    }
  }
);

guestRequestsStaffRouter.post(
  '/:kind/:id/:action',
  requirePermission('task', 'update'),
  validateBody(actionBodySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const kind = kindSchema.parse(req.params.kind) as RequestKind;
      const action = actionSchema.parse(req.params.action) as RequestAction;
      const data = await dispatchAction(
        authReq.tenantId,
        authReq.auth.user.id,
        kind,
        req.params.id,
        action,
        req.validatedBody,
        req
      );
      return res.json({ data });
    } catch (err) {
      return next(err);
    }
  }
);
