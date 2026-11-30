/* apps/api/src/common/profiler-collection.ts
 * Phase 2 trustworthy collection: workload classification, bounded sample
 * buffer with drop counters, 5-minute metric buckets, heartbeats, and
 * lease-guarded single-owner scheduling (§10.4-10.6). Request threads NEVER
 * block on persistence - everything is buffered and flushed on a timer. */
import { randomUUID } from 'node:crypto';
import cron from 'node-cron';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import {
  INSTANCE_ID,
  ENVIRONMENT,
  RELEASE,
  heartbeatInstance,
  recordCollectorRun,
  acquireLease,
} from '../modules/admin/profiler-persistence.js';

/* ── Workload classification (§8) ── */
export function classifyWorkload(route: string): string {
  const r = route.toLowerCase();
  if (/check-?out|check-?in|reservation|availability|folio|payment/.test(r))
    return 'critical_interactive';
  if (/booking|guest-portal|guest\/pay/.test(r)) return 'guest_journey';
  if (/export|report|analytics/.test(r)) return 'heavy_reporting';
  if (/night-audit|billing|invoice|worker/.test(r)) return 'background';
  if (/profiler|health/.test(r)) return 'platform_diagnostics';
  return 'standard_back_office';
}
export const THRESHOLD_MS: Record<string, number> = {
  critical_interactive: 800,
  guest_journey: 800,
  standard_back_office: 1500,
  heavy_reporting: 5000,
  background: 10000,
  platform_diagnostics: 5000,
};

/* ── Bounded sample buffer (§10.4) ── */
const MAX_BUFFER = 1000;
const FLUSH_BATCH = 500;
const buf: any[] = [];
const spanBuf: any[] = [];
export const telemetry = { accepted: 0, persisted: 0, droppedOverflow: 0, droppedError: 0 };
let flushing = false;

export function pushRequestSample(s: {
  method: string;
  route: string;
  workload: string;
  statusCode: number;
  errorClass: string | null;
  durationMs: number;
  queryCount: number;
  queryTimeMs: number;
  tenantId: string | null;
  requestId: string | null;
  traceId: string | null;
  spanId: string | null;
  sampleReason: string;
}): void {
  if (buf.length >= MAX_BUFFER) {
    telemetry.droppedOverflow++;
    return;
  }
  buf.push(s);
  telemetry.accepted++;
}

export function pushSpanSample(s: {
  traceId: string;
  parentSpanId: string | null;
  spanId: string;
  kind: string;
  operation: string;
  durationMs: number;
  status: string | null;
  tenantId: string | null;
  requestId: string | null;
}): void {
  if (spanBuf.length >= MAX_BUFFER) {
    telemetry.droppedOverflow++;
    return;
  }
  spanBuf.push(s);
  telemetry.accepted++;
}

export async function flushSamples(): Promise<number> {
  if (flushing || (buf.length === 0 && spanBuf.length === 0)) return 0;
  flushing = true;
  const batch = buf.splice(0, FLUSH_BATCH);
  try {
    for (const s of batch) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "profiler_request_samples"
           (id, environment, "timestamp", "instanceId", release, method, route, workload,
            "statusCode", "errorClass", "durationMs", "queryCount", "queryTimeMs",
            "tenantId", "requestId", "traceId", "spanId", "sampleReason")
         VALUES (gen_random_uuid()::text, $1, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        ENVIRONMENT,
        INSTANCE_ID,
        RELEASE,
        s.method,
        s.route,
        s.workload,
        s.statusCode,
        s.errorClass,
        s.durationMs,
        s.queryCount,
        s.queryTimeMs,
        s.tenantId,
        s.requestId,
        s.traceId,
        s.spanId,
        s.sampleReason
      );
      telemetry.persisted++;
    }
  } catch (err) {
    telemetry.droppedError += batch.length;
    logger.warn({ err }, 'profiler sample flush failed');
    /* spans ride the same flush tick */
    const sBatch = spanBuf.splice(0, FLUSH_BATCH);
    for (const sp of sBatch) {
      try {
        await prisma.$executeRawUnsafe(
          `INSERT INTO "profiler_span_samples"
             (id, "traceId", "parentSpanId", "spanId", kind, operation, "timestamp",
              "durationMs", status, "tenantId", "requestId", environment)
           VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, now(), $6, $7, $8, $9, $10)`,
          sp.traceId,
          sp.parentSpanId,
          sp.spanId,
          sp.kind,
          sp.operation,
          sp.durationMs,
          sp.status,
          sp.tenantId,
          sp.requestId,
          ENVIRONMENT
        );
        telemetry.persisted++;
      } catch {
        telemetry.droppedError++;
      }
    }
  } finally {
    flushing = false;
  }
  return batch.length;
}

/* ── 5-minute metric buckets (§10.6) ── */
const BUCKET_MS = 5 * 60_000;
const LAT_BUCKETS = [50, 100, 200, 400, 800, 1500, 3000, 6000];
const buckets = new Map<
  string,
  {
    bucketStart: Date;
    label: string;
    workload: string;
    count: number;
    errorCount: number;
    sumMs: number;
    dist: Record<string, number>;
    queryCount: number;
    queryTimeMs: number;
  }
>();

export function tickHttpBucket(input: {
  label: string;
  workload: string;
  statusCode: number;
  ms: number;
  queryCount: number;
  queryTimeMs: number;
}): void {
  const startMs = Math.floor(Date.now() / BUCKET_MS) * BUCKET_MS;
  const key = `${input.label}|${startMs}`;
  let b = buckets.get(key);
  if (!b) {
    b = {
      bucketStart: new Date(startMs),
      label: input.label,
      workload: input.workload,
      count: 0,
      errorCount: 0,
      sumMs: 0,
      dist: {},
      queryCount: 0,
      queryTimeMs: 0,
    };
    buckets.set(key, b);
  }
  b.count++;
  if (input.statusCode >= 500) b.errorCount++;
  b.sumMs += input.ms;
  b.queryCount += input.queryCount;
  b.queryTimeMs += input.queryTimeMs;
  const edge = LAT_BUCKETS.find((e) => input.ms < e) ?? 'inf';
  b.dist[String(edge)] = (b.dist[String(edge)] ?? 0) + 1;
  // Lazy-flush closed buckets (older than one window).
  for (const [k, v] of buckets) {
    if (Date.now() - v.bucketStart.getTime() > BUCKET_MS * 2) {
      buckets.delete(k);
      void flushBucketRow(v);
    }
  }
}

async function flushBucketRow(
  b: typeof buckets extends Map<string, infer V> ? V : never
): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "profiler_metric_buckets"
         (id, environment, "instanceId", "bucketStart", "bucketMinutes", kind, label,
          workload, release, count, "errorCount", "sumMs", buckets, "queryCount", "queryTimeMs")
       VALUES (gen_random_uuid()::text, $1, $2, $3, 5, 'http', $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
      ENVIRONMENT,
      INSTANCE_ID,
      b.bucketStart,
      b.label,
      b.workload,
      RELEASE,
      b.count,
      b.errorCount,
      b.sumMs,
      JSON.stringify(b.dist),
      b.queryCount,
      b.queryTimeMs
    );
  } catch (err) {
    telemetry.droppedError++;
    logger.warn({ err }, 'profiler bucket flush failed');
  }
}

/* Flush buckets whose window has closed (>1 window old) - every 30s below. */
export async function flushClosedBuckets(): Promise<number> {
  let n = 0;
  for (const [k, v] of buckets) {
    if (Date.now() - v.bucketStart.getTime() > BUCKET_MS) {
      buckets.delete(k);
      await flushBucketRow(v);
      n++;
    }
  }
  return n;
}

/* ── Sampling decision (§10.2): errors, thresholds, baseline lottery ── */
export function decideSample(input: {
  workload: string;
  statusCode: number;
  durationMs: number;
}): 'error' | 'threshold' | 'baseline' | null {
  if (input.statusCode >= 500) return 'error';
  if (input.durationMs > (THRESHOLD_MS[input.workload] ?? 1500)) return 'threshold';
  if (Math.floor(Math.random() * 50) === 0) return 'baseline';
  return null;
}

/* ── Single-owner scheduling (§10.5) ── */
let started = false;
export function startProfilerCollection(opts: { snapshotFn?: () => Promise<unknown> }): void {
  if (started) return;
  started = true;

  void heartbeatInstance().catch((e) => logger.warn({ err: e }, 'profiler heartbeat failed'));
  cron.schedule('*/1 * * * *', () => {
    void heartbeatInstance().catch((e) => logger.warn({ err: e }, 'profiler heartbeat failed'));
  });

  cron.schedule('*/10 * * * * *', () => {
    void flushSamples().catch(() => {});
  });

  cron.schedule('*/30 * * * * *', () => {
    void flushClosedBuckets().catch(() => {});
  });

  cron.schedule('20 4 * * *', () => {
    void (async () => {
      if (!(await acquireLease('profiler-retention', 3600_000))) return;
      const t0 = Date.now();
      try {
        const { runRetentionSweep } = await import('../modules/admin/profiler-persistence.js');
        const out = await runRetentionSweep();
        await recordCollectorRun({
          collector: 'retention',
          durationMs: Date.now() - t0,
          status: 'ok',
          records: Object.values(out).reduce((a, b) => a + b, 0),
        });
      } catch (err: any) {
        await recordCollectorRun({
          collector: 'retention',
          durationMs: Date.now() - t0,
          status: 'error',
          error: String(err?.message ?? err),
        });
      }
    })();
  });

  /* Alert evaluation: rules x buckets -> deduplicated incidents (§8/§12). */
  cron.schedule('*/5 * * * *', () => {
    void (async () => {
      if (!(await acquireLease('profiler-alerts', 600_000))) return;
      const t0 = Date.now();
      try {
        const out = await evaluateAlertRules();
        await recordCollectorRun({
          collector: 'alert-evaluation',
          durationMs: Date.now() - t0,
          status: 'ok',
          records: out.fired + out.linked,
        });
      } catch (err: any) {
        await recordCollectorRun({
          collector: 'alert-evaluation',
          durationMs: Date.now() - t0,
          status: 'error',
          error: String(err?.message ?? err),
        });
      }
    })();
  });

  if (opts.snapshotFn) {
    cron.schedule('7 * * * *', () => {
      void (async () => {
        if (!(await acquireLease('profiler-snapshots', 3600_000))) return;
        const t0 = Date.now();
        try {
          const res = (await opts.snapshotFn!()) as any;
          const ok = typeof res === 'number' ? true : (res?.ok ?? true);
          const n = typeof res === 'number' ? res : (res?.rows ?? 0);
          if (!ok) throw new Error(res?.reason ?? 'snapshot collector failed');
          await recordCollectorRun({
            collector: 'pg_stat_statements-snapshot',
            durationMs: Date.now() - t0,
            status: 'ok',
            records: n,
          });
        } catch (err: any) {
          await recordCollectorRun({
            collector: 'pg_stat_statements-snapshot',
            durationMs: Date.now() - t0,
            status: 'error',
            error: String(err?.message ?? err),
          });
        }
      })();
    });
  }
}

export function newTraceId(): string {
  return randomUUID();
}

/* ── Phase 4: alert evaluation (multi-window burn-rate v1) ──
 * v1: 1-hour success-rate window vs the rule SLO with minimum-sample
 * suppression and 24h per-rule dedupe into the existing incidents table.
 * Burn-rate fast/slow windows come next; this never pages on low traffic. */
export async function evaluateAlertRules(): Promise<{
  evaluated: number;
  fired: number;
  linked: number;
  skippedLowSamples: number;
}> {
  const rules = (await prisma.$queryRawUnsafe(
    `SELECT * FROM "profiler_alert_rules" WHERE enabled`
  )) as any[];
  let fired = 0;
  let linked = 0;
  let skippedLowSamples = 0;
  for (const rule of rules) {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT count::int AS count, "errorCount"::int AS errors, buckets
       FROM "profiler_metric_buckets"
       WHERE kind = 'http' AND workload = $1 AND "bucketStart" >= now() - interval '1 hour'`,
      rule.workload
    )) as any[];
    const count = rows.reduce((a, r) => a + (r.count ?? 0), 0);
    if (count < (rule.minSamples ?? 30)) {
      skippedLowSamples++;
      continue; /* §8: a single low-traffic failure is not a fleet event */
    }
    const errors = rows.reduce((a, r) => a + (r.errors ?? 0), 0);
    const successPct = ((count - errors) / count) * 100;
    if (successPct >= (rule.sloSuccessPct ?? 99.9)) continue;

    const title = `SLO breach: ${rule.workload} success ${successPct.toFixed(2)}% < ${rule.sloSuccessPct}% (1h, ${count} samples)`;
    const existing = (await prisma.$queryRawUnsafe(
      `SELECT id FROM "incidents"
       WHERE "createdBy" = 'profiler' AND status <> 'resolved'
         AND title LIKE $1 AND "startedAt" > now() - interval '24 hours'
       LIMIT 1`,
      `SLO breach: ${rule.workload}%`
    )) as any[];
    const evidence = {
      at: new Date().toISOString(),
      event: `${title} | successful ${count - errors}/${count}`,
    };
    if (existing.length) {
      await prisma.$executeRawUnsafe(
        `UPDATE "incidents" SET timeline = timeline || $1::jsonb, "updatedAt" = now() WHERE id = $2`,
        JSON.stringify([evidence]),
        existing[0].id
      );
      linked++;
      continue;
    }
    await prisma.$executeRawUnsafe(
      `INSERT INTO "incidents" (id, severity, title, status, "affectedTenantIds", timeline, "startedAt", "createdBy", "createdAt", "updatedAt")
       VALUES (gen_random_uuid()::text, $1, $2, 'investigating', '[]'::jsonb, $3::jsonb, now(), 'profiler', now(), now())`,
      rule.severity ?? 'warning',
      title,
      JSON.stringify([evidence])
    );
    fired++;
  }
  return { evaluated: rules.length, fired, linked, skippedLowSamples };
}
