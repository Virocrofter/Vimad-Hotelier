/* Admin profiler routes - ONE authorization boundary (§13).
 * Exactly one authMiddleware + requireAdminRole check for all profiler reads;
 * /explain and alert-rule writes additionally require the FOUNDER role. */
import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../auth/auth.middleware.js';
import { requireAdminRole, requireInternalRole } from './admin.middleware.js';
import * as profiler from './admin.profiler.service.js';

export const adminProfilerRouter = Router();

adminProfilerRouter.use(authMiddleware, requireAdminRole);

const wrap = (fn: any) => async (req: any, res: any) => {
  try {
    res.json({ data: await fn(req) });
  } catch (err: any) {
    req.log?.error?.({ err }, 'admin profiler route failed');
    const isZod = err?.name === 'ZodError';
    const status = err?.statusCode ?? (isZod ? 400 : 500);
    res.status(status).json({
      error: {
        code: err?.code ?? (isZod ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR'),
        message: err?.message || 'profiler error',
      },
    });
  }
};

adminProfilerRouter.get(
  '/profiler/summary',
  wrap(async () => profiler.getSummary())
);
adminProfilerRouter.get(
  '/profiler/queries-window',
  wrap(async () => profiler.getQueryWindowStats())
);
adminProfilerRouter.get(
  '/profiler/slow-queries',
  wrap(async (req: any) => {
    const rangeH = Math.min(168, Math.max(1, Number(req.query.range ?? 24) || 24));
    const search = String(req.query.search ?? '').slice(0, 120);
    return profiler.getSlowQueries(rangeH, search);
  })
);
adminProfilerRouter.get(
  '/profiler/endpoints',
  wrap(async () => profiler.getEndpoints())
);
adminProfilerRouter.get(
  '/profiler/endpoints-window',
  wrap(async (req: any) => profiler.getEndpointWindows(Number(req.query.range ?? 24)))
);
adminProfilerRouter.get(
  '/profiler/tenants',
  wrap(async () => profiler.getTenants())
);
adminProfilerRouter.get(
  '/profiler/traces',
  wrap(async (req: any) => profiler.getRecentTraces(Number(req.query.limit ?? 50)))
);
adminProfilerRouter.get(
  '/profiler/traces/lookup',
  wrap(async (req: any) => {
    const id = String(req.query.id ?? '');
    if (!id) throw new Error('id query param required');
    return profiler.getTrace(id);
  })
);
adminProfilerRouter.get(
  '/profiler/alert-rules',
  wrap(async () => profiler.getAlertRules())
);
adminProfilerRouter.put(
  '/profiler/alert-rules/:id',
  requireInternalRole('FOUNDER'),
  wrap(async (req: any) => {
    const body = z
      .object({
        sloSuccessPct: z.number().min(0).max(100).optional(),
        p95Ms: z.number().nullable().optional(),
        p99Ms: z.number().nullable().optional(),
        minSamples: z.number().int().min(1).optional(),
        burnRateFast: z.number().optional(),
        burnRateSlow: z.number().optional(),
        enabled: z.boolean().optional(),
        severity: z.enum(['critical', 'warning', 'info']).optional(),
      })
      .parse(req.body ?? {});
    const admin = (req as any).internalAdmin;
    return profiler.updateAlertRule(req.params.id, body, admin?.email ?? 'unknown');
  })
);
adminProfilerRouter.get(
  '/profiler/collector-health',
  wrap(async () => profiler.getCollectorHealth())
);
adminProfilerRouter.get(
  '/profiler/database',
  wrap(async () => profiler.getDatabase())
);
adminProfilerRouter.get(
  '/profiler/queues',
  wrap(async () => profiler.getQueues())
);
adminProfilerRouter.get(
  '/profiler/runtime',
  wrap(async () => profiler.getRuntime())
);
adminProfilerRouter.post(
  '/profiler/explain',
  requireInternalRole('FOUNDER'),
  wrap(async (req: any) => {
    const { query } = z.object({ query: z.string().min(10).max(4000) }).parse(req.body);
    return profiler.runExplain(query);
  })
);
