/* apps/api/src/modules/admin/analytics.routes.ts */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { analyticsOverview, analyticsTimeseries } from './analytics.service.js';

export const analyticsRouter = Router();

analyticsRouter.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await analyticsOverview(String(req.query.range ?? '7d')));
  } catch (err) {
    return next(err);
  }
});

analyticsRouter.get('/timeseries', async (req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await analyticsTimeseries(String(req.query.range ?? '7d')));
  } catch (err) {
    return next(err);
  }
});
