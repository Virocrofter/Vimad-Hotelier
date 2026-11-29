/* apps/api/src/modules/admin/popia-portal.routes.ts — founder-side POPIA
 * monitor. Mounted at /admin/popia after authMiddleware + requireAdminRole. */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getPopiaOverview, setRetentionHold } from './popia-portal.service.js';

export const popiaRouter = Router();

popiaRouter.get('/overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await getPopiaOverview());
  } catch (err) {
    return next(err);
  }
});

const HoldSchema = z.object({
  legalHold: z.boolean(),
  holdReason: z.string().max(500).nullable().optional(),
});

popiaRouter.put('/policies/:id/hold', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = HoldSchema.parse(req.body ?? {});
    const admin = (req as any).internalAdmin;
    return res.json(
      await setRetentionHold(req.params.id, body.legalHold, body.holdReason ?? null, admin.email)
    );
  } catch (err) {
    return next(err);
  }
});
