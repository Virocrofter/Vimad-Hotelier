/* apps/api/src/common/profiler.ts — production profiler instrumentation.
   Side effects on import: Prisma $use query timing, request-context ALS,
   in-memory endpoint/N+1 aggregation, tenant cost flush, hourly snapshot cron. */
import type { Request, Response, NextFunction } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { schedule } from 'node-cron';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import {
  classifyWorkload,
  decideSample,
  newTraceId,
  pushRequestSample,
  pushSpanSample,
  tickHttpBucket,
} from './profiler-collection.js';

interface ReqCtx {
  tenantId: string | null;
  route: string;
  queryCount: number;
  queryTimeMs: number;
  traceId: string;
  requestId: string | null;
  queries: Array<{ op: string; ms: number }>;
}
const als = new AsyncLocalStorage<ReqCtx>();

const SLOW_MS = 300;
const slow = (ms: number) => ms > SLOW_MS;
/* One shared N+1 threshold for middleware warnings AND endpoint flags (§12). */
export const NPLUS1_QUERY_THRESHOLD = 25;
/* Telemetry writes use these models - they must never re-enter the profiler (6.11). */
const PROFILER_TELEMETRY_MODELS = new Set([
  'ProfilerSlowQuery',
  'ProfilerQuerySnapshot',
  'ProfilerTenantCost',
]);

// ── In-memory endpoint map (N+1 + recent latency/error signal) ──
interface EpAgg {
  samples: number[];
  errors: number;
  count: number;
  sumMs: number;
  queryCounts: number[];
}
const epMap = new Map<string, EpAgg>();
const epKey = (m: string, r: string) => `${m} ${r}`;

function epBump(key: string, ms: number, err: boolean, qc: number) {
  const existing = epMap.get(key);
  const e: EpAgg = existing ?? { samples: [], errors: 0, count: 0, sumMs: 0, queryCounts: [] };
  e.samples.push(ms);
  if (e.samples.length > 500) e.samples.shift();
  e.queryCounts.push(qc);
  if (e.queryCounts.length > 500) e.queryCounts.shift();
  e.count += 1;
  e.sumMs += ms;
  if (err) e.errors += 1;
  epMap.set(key, e);
}

export function epSnapshot() {
  return [...epMap.entries()].map(([key, e]) => {
    const s = [...e.samples].sort((a, b) => a - b);
    const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
    const qc = e.queryCounts.reduce((a, b) => a + b, 0);
    return {
      key,
      count: e.count,
      avgMs: e.count ? e.sumMs / e.count : 0,
      p50: q(0.5),
      p95: q(0.95),
      errors: e.errors,
      queryCountAvg: e.queryCounts.length ? qc / e.queryCounts.length : 0,
    };
  });
}

// ── Tenant cost accumulation (flushed to profiler_tenant_costs) ──
const tenantTime = new Map<string, { queries: number; timeMs: number; slowQueries: number }>();
export function tenantBump(tenantId: string | null, ms: number) {
  if (!tenantId) return;
  let t = tenantTime.get(tenantId);
  if (!t) {
    t = { queries: 0, timeMs: 0, slowQueries: 0 };
    tenantTime.set(tenantId, t);
  }
  t.queries += 1;
  t.timeMs += ms;
  if (slow(ms)) t.slowQueries += 1;
}
export async function flushTenantCosts(): Promise<void> {
  if (tenantTime.size === 0) return;
  const batch = [...tenantTime.entries()];
  tenantTime.clear();
  for (const [tenantId, t] of batch) {
    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "profiler_tenant_costs" ("tenantId","queries","totalTimeMs","slowQueries","updatedAt")
         VALUES ($1,$2,$3,$4,now())
         ON CONFLICT ("tenantId") DO UPDATE SET
           "queries" = "profiler_tenant_costs"."queries" + EXCLUDED."queries",
           "totalTimeMs" = "profiler_tenant_costs"."totalTimeMs" + EXCLUDED."totalTimeMs",
           "slowQueries" = "profiler_tenant_costs"."slowQueries" + EXCLUDED."slowQueries",
           "updatedAt" = now()`,
        tenantId,
        t.queries,
        t.timeMs,
        t.slowQueries
      );
    } catch (err) {
      logger.warn({ err, tenantId }, 'profiler tenant flush failed');
    }
  }
}

// ── Express middleware: per-request context + endpoint aggregation ──
export function profilerMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/metrics') return next();
  const t0 = Date.now();
  const auth = (req as any).auth;
  let tenantId: string | null = auth?.user?.tenantId ?? auth?.user?.tenant?.id ?? null;
  /* 6.3: attribution ONLY from trusted auth context. Unverified Bearer payloads
   * are never decoded - a forged token must not pollute another tenant's telemetry. */
  const ctx: ReqCtx = {
    tenantId,
    route: `${req.baseUrl}${req.path}`,
    queryCount: 0,
    queryTimeMs: 0,
    traceId: (req.headers['x-trace-id'] as string | undefined) || newTraceId(),
    requestId: (req as any).requestId ?? null,
    queries: [],
  };
  als.run(ctx, () => {
    res.on('finish', () => {
      const ms = Date.now() - t0;
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : ctx.route;
      const err = res.statusCode >= 500;
      epBump(epKey(req.method, route), ms, err, ctx.queryCount);
      if (ctx.queryCount > NPLUS1_QUERY_THRESHOLD)
        logger.warn({ route, queryCount: ctx.queryCount, ms }, 'profiler: possible N+1');
      /* Phase 2: windowed bucket + sampled request telemetry (never blocks). */
      try {
        const statusCode = res.statusCode ?? 0;
        const workload = classifyWorkload(route);
        tickHttpBucket({
          label: route,
          workload,
          statusCode,
          ms,
          queryCount: ctx.queryCount,
          queryTimeMs: ctx.queryTimeMs,
        });
        const reason = decideSample({ workload, statusCode, durationMs: ms });
        if (reason) {
          const rootSpanId = newTraceId();
          pushRequestSample({
            method: req.method ?? 'GET',
            route,
            workload,
            statusCode,
            errorClass: statusCode >= 500 ? `http_${statusCode}` : null,
            durationMs: ms,
            queryCount: ctx.queryCount,
            queryTimeMs: ctx.queryTimeMs,
            tenantId: ctx.tenantId ?? null,
            requestId: ctx.requestId ?? null,
            traceId: ctx.traceId ?? null,
            spanId: rootSpanId,
            sampleReason: reason,
          });
          pushSpanSample({
            traceId: ctx.traceId,
            parentSpanId: null,
            spanId: rootSpanId,
            kind: 'http',
            operation: `${req.method ?? 'GET'} ${route}`,
            durationMs: ms,
            status: String(statusCode),
            tenantId: ctx.tenantId ?? null,
            requestId: ctx.requestId ?? null,
          });
          if (ctx.queryCount > 0) {
            pushSpanSample({
              traceId: ctx.traceId,
              parentSpanId: rootSpanId,
              spanId: newTraceId(),
              kind: 'db',
              operation: `${ctx.queryCount} queries (aggregate)`,
              durationMs: ctx.queryTimeMs,
              status: null,
              tenantId: ctx.tenantId ?? null,
              requestId: ctx.requestId ?? null,
            });
          }
          for (const q of ctx.queries.filter((x) => x.ms > 300).slice(0, 10)) {
            pushSpanSample({
              traceId: ctx.traceId,
              parentSpanId: rootSpanId,
              spanId: newTraceId(),
              kind: 'db',
              operation: q.op,
              durationMs: q.ms,
              status: null,
              tenantId: ctx.tenantId ?? null,
              requestId: ctx.requestId ?? null,
            });
          }
        }
      } catch {
        /* telemetry must never break a request */
      }
    });
    next();
  });
}

// ── Prisma $use: time every query, capture slow ones, count N+1 ──
/* 6.2: parameterized static text ONLY. Argument values (guest details, tokens,
 * payment values) are never persisted. */
function summarize(params: any): string {
  return `${params.model ?? 'raw'}.${params.action}`;
}
let prismaAttached = false;
export function attachPrismaProfiler(): void {
  if (prismaAttached) return;
  prismaAttached = true;
  prisma.$use(async (params, nextPrisma) => {
    if (params.model && PROFILER_TELEMETRY_MODELS.has(params.model)) {
      return nextPrisma(params); // telemetry-excluded: never instrument profiler writes
    }
    const t0 = Date.now();
    try {
      return await nextPrisma(params);
    } finally {
      const ms = Date.now() - t0;
      const ctx = als.getStore();
      if (ctx) {
        ctx.queryCount += 1;
        ctx.queryTimeMs += ms;
      }
      if (ctx && ctx.queries.length < 50) {
        try {
          ctx.queries.push({ op: summarize(params), ms });
        } catch {
          /* ignore */
        }
      }
      tenantBump(ctx?.tenantId ?? null, ms);
      if (slow(ms)) {
        const query = summarize(params);
        prisma.profilerSlowQuery
          .create({
            data: {
              tenantId: ctx?.tenantId ?? null,
              route: ctx?.route ?? null,
              query,
              durationMs: ms,
              rows: null,
            },
          })
          .catch((err) => logger.warn({ err }, 'profiler slow-query write failed'));
      }
    }
  });
  logger.info('profiler: prisma $use middleware attached');
}

// ── Runtime monitor (event loop delay) ──
let eld: IntervalHistogram | null = null;
export function startRuntimeMonitor(): void {
  if (eld) return;
  eld = monitorEventLoopDelay({ resolution: 20 });
  eld.enable();
}
export function runtimeSnapshot() {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();
  return {
    eventLoopMs: eld
      ? {
          p50: eld.percentile(50) / 1e6,
          p95: eld.percentile(95) / 1e6,
          p99: eld.percentile(99) / 1e6,
          max: (eld.max || 0) / 1e6,
        }
      : null,
    memoryMb: {
      rss: mem.rss / 1048576,
      heapUsed: mem.heapUsed / 1048576,
      heapTotal: mem.heapTotal / 1048576,
      external: mem.external / 1048576,
    },
    cpuUs: { user: cpu.user, system: cpu.system },
    uptimeSec: Math.round(process.uptime()),
    activeHandles: (process as any)._getActiveHandles?.().length ?? 0,
    loadAvg: (process as any).loadavg?.() ?? [],
    node: process.version,
    pid: process.pid,
  };
}

// ── pg_stat_statements snapshot (hourly at :07 + boot) ──
export async function snapshotPgStatStatements(): Promise<{
  ok: boolean;
  rows?: number;
  reason?: string;
}> {
  try {
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT md5(query || queryid::text) AS fp, queryid::text AS queryid,
              dbid::text AS dbid, userid::text AS userid, toplevel::bool AS toplevel,
              LEFT(query, 2000) AS q,
              calls::int AS calls, total_exec_time::float AS total_ms,
              mean_exec_time::float AS mean_ms, rows::float AS rows
       FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 100`
    );
    if (!rows.length) return { ok: true, rows: 0 };
    await flushTenantCosts();

    /* Phase 3: per-queryid deltas vs the previous snapshot batch (§10.7).
     * Counter reset (current < previous) means the statistics were reset:
     * the current cumulative value IS the delta window. Rows absent now were
     * deallocated by the server. */
    let statsResetAt: Date | null = null;
    try {
      const info = (await prisma.$queryRawUnsafe<any[]>(
        `SELECT stats_reset FROM pg_stat_statements_info`
      )) as any[];
      statsResetAt = info[0]?.stats_reset ? new Date(info[0].stats_reset) : null;
    } catch {
      /* PG < 15 or restricted - deltas still compute per-queryid */
    }
    const prevBatch = (await prisma.$queryRawUnsafe<any[]>(
      `SELECT "queryid", calls::int AS calls, "totalTimeMs"::float AS total
       FROM "profiler_query_snapshots"
       WHERE "capturedAt" = (SELECT max("capturedAt") FROM "profiler_query_snapshots")
         AND "queryid" IS NOT NULL`
    )) as any[];
    const prevById = new Map(prevBatch.map((r) => [r.queryid as string, r]));
    const seen = new Set<string>();

    for (const r of rows) {
      const prev = prevById.get(r.queryid as string);
      let deltaCalls: number | null = null;
      let deltaTotalMs: number | null = null;
      if (prev) {
        const c = Number(r.calls);
        const t = Number(r.total_ms);
        if (c >= (prev.calls ?? 0) && t >= (prev.total ?? 0)) {
          deltaCalls = c - prev.calls;
          deltaTotalMs = +(t - prev.total).toFixed(2);
        } else {
          deltaCalls = c; // statistics reset - snapshot value is the window
          deltaTotalMs = +t.toFixed(2);
        }
      }
      seen.add(r.queryid as string);
      /* Raw SQL: the Phase-2 identity/delta columns are migration-added and
       * not in schema.prisma - and raw inserts never re-enter $use (6.11). */
      await prisma.$executeRawUnsafe(
        `INSERT INTO "profiler_query_snapshots"
           (id, fingerprint, queryid, dbid, userid, toplevel, "query", calls,
            "totalTimeMs", "meanTimeMs", rows, "statsResetAt", "deltaCalls", "deltaTotalMs", "capturedAt")
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
        r.fp,
        r.queryid,
        r.dbid,
        r.userid,
        r.toplevel,
        r.q,
        Number(r.calls),
        Number(r.total_ms),
        Number(r.mean_ms),
        Number(r.rows),
        statsResetAt,
        deltaCalls,
        deltaTotalMs
      );
    }
    const deallocated = [...prevById.keys()].filter((id) => !seen.has(id)).length;
    if (deallocated > 0)
      logger.info({ deallocated }, 'profiler: pg_stat_statements entries deallocated');
    await prisma.$executeRawUnsafe(
      `DELETE FROM "profiler_query_snapshots" WHERE "capturedAt" < now() - interval '14 days'`
    );
    return { ok: true, rows: rows.length };
  } catch (err: any) {
    const reason = String(err?.message ?? err);
    if (!reason.includes('pg_stat_statements')) logger.warn({ err }, 'profiler snapshot failed');
    return {
      ok: false,
      reason: reason.includes('pg_stat_statements')
        ? 'pg_stat_statements extension not enabled'
        : reason,
    };
  }
}

// ── Self-registration (import side effects; idempotent) ──
attachPrismaProfiler();
startRuntimeMonitor();
/* Snapshots are owned by the lease-guarded runner in profiler-collection
 * (started from index.ts) - single-owner across processes (§10.5). */
schedule('*/5 * * * *', () => {
  flushTenantCosts().catch(() => {});
});
