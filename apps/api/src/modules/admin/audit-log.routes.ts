/* apps/api/src/modules/admin/audit-log.routes.ts — verify + CSV export.
 * Mounted UNDER /admin/audit-logs (sub-paths only; the exact /audit-logs and
 * /audit-logs/stats routes on adminRouter keep precedence). */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { verifyAuditChain, exportAuditCsv } from './audit-log.service.js';

export const auditLogRouter = Router();

auditLogRouter.get('/verify', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await verifyAuditChain());
  } catch (err) {
    return next(err);
  }
});

auditLogRouter.get('/export.csv', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const csv = await exportAuditCsv(req.query as Record<string, string>);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="vimad-audit-log.csv"');
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});
