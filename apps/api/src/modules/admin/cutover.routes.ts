/* apps/api/src/modules/admin/cutover.routes.ts — founder-side cutover
 * tracker. Mounted at /admin/cutover after authMiddleware +
 * requireAdminRole (admin.routes). */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { listCutovers, setGate } from './cutover.service.js';

export const cutoverRouter = Router();

cutoverRouter.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await listCutovers());
  } catch (err) {
    return next(err);
  }
});

const GatePatchSchema = z.object({
  status: z.enum(['pending', 'pass', 'blocked', 'skipped']),
  note: z.string().max(1000).optional(),
});

cutoverRouter.put(
  '/:tenantId/gates/:key',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = GatePatchSchema.parse(req.body ?? {});
      const admin = (req as any).internalAdmin;
      return res.json(
        await setGate(req.params.tenantId, req.params.key, { ...body, by: admin.email })
      );
    } catch (err) {
      return next(err);
    }
  }
);
