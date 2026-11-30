/* apps/api/src/modules/admin/profiler-persistence.ts
 * Phase 2 persistence helpers: collector-run ledger, instance heartbeats,
 * retention sweeps, buffered delivery counters. Raw SQL (TEXT ids) -
 * profiler writes stay outside the Prisma $use instrumentation (6.11). */
import { prisma } from '../../common/prisma.js';

export const INSTANCE_ID = process.env.INSTANCE_ID || `api-${process.pid}`;
export const ENVIRONMENT = process.env.NODE_ENV === 'production' ? 'production' : 'dev';
export const RELEASE = process.env.APP_RELEASE || null;

export async function recordCollectorRun(input: {
  collector: string;
  durationMs: number;
  status: 'ok' | 'error';
  error?: string;
  records?: number;
}): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "profiler_collector_runs" (id, collector, "instanceId", status, "durationMs", error, records, "startedAt", "finishedAt")
     VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, now() - ($4 || ' milliseconds')::interval, now())`,
    input.collector,
    INSTANCE_ID,
    input.status,
    Math.round(input.durationMs),
    input.error ?? null,
    input.records ?? 0
  );
}

export async function heartbeatInstance(): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "profiler_instances" (id, environment, release, "bootedAt", "lastSeenAt")
     VALUES ($1, $2, $3, now(), now())
     ON CONFLICT (id) DO UPDATE SET "lastSeenAt" = now(), release = EXCLUDED.release, environment = EXCLUDED.environment`,
    INSTANCE_ID,
    ENVIRONMENT,
    RELEASE
  );
}

/* Bounded, indexed retention sweeps (§11 defaults). */
export async function runRetentionSweep(): Promise<Record<string, number>> {
  const del = async (table: string, days: number): Promise<number> => {
    const cutoff = new Date(Date.now() - days * 86_400_000);
    return prisma.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE "timestamp" < $1`,
      cutoff
    ) as Promise<number>;
  };
  const out: Record<string, number> = {};
  out.requestSamples = await del('profiler_request_samples', 7).catch(() => 0);
  out.spanSamples = await del('profiler_span_samples', 7).catch(() => 0);
  out.slowQueries = await prisma
    .$executeRawUnsafe(
      `DELETE FROM "ProfilerSlowQuery" WHERE "createdAt" < $1`,
      new Date(Date.now() - 30 * 86_400_000)
    )
    .catch(() => 0);
  out.metricBuckets = await prisma
    .$executeRawUnsafe(
      `DELETE FROM "profiler_metric_buckets" WHERE "bucketStart" < $1`,
      new Date(Date.now() - 2 * 86_400_000)
    )
    .catch(() => 0);
  out.collectorRuns = await prisma
    .$executeRawUnsafe(
      `DELETE FROM "profiler_collector_runs" WHERE "startedAt" < $1`,
      new Date(Date.now() - 90 * 86_400_000)
    )
    .catch(() => 0);
  return out;
}

/* Atomic lease: single-owner across processes. A stale holder's lease is
 * taken over only after expiry - no split-brain, no session-lock pitfalls. */
export async function acquireLease(name: string, ttlMs: number): Promise<boolean> {
  const rows = (await prisma.$queryRawUnsafe(
    `INSERT INTO "profiler_collector_leases" (name, "instanceId", "expiresAt")
     VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)
     ON CONFLICT (name) DO UPDATE SET
       "instanceId" = EXCLUDED."instanceId",
       "expiresAt" = EXCLUDED."expiresAt"
     WHERE "profiler_collector_leases"."expiresAt" < now()
     RETURNING name`,
    name,
    INSTANCE_ID,
    ttlMs
  )) as any[];
  return rows.length > 0;
}

export async function listInstances(): Promise<any[]> {
  return (await prisma.$queryRawUnsafe(
    `SELECT id, environment, release, "bootedAt"::text AS "bootedAt",
            "lastSeenAt"::text AS "lastSeenAt",
            ("lastSeenAt" > now() - interval '2 minutes') AS alive
     FROM "profiler_instances" ORDER BY "lastSeenAt" DESC LIMIT 20`
  )) as any[];
}

export async function recentCollectorRuns(hours = 24): Promise<any[]> {
  return (await prisma.$queryRawUnsafe(
    `SELECT collector, status, count(*)::int AS runs,
            max("finishedAt")::text AS "lastFinishedAt",
            max("durationMs")::int AS "lastDurationMs"
     FROM "profiler_collector_runs"
     WHERE "startedAt" > now() - ($1 || ' hours')::interval
     GROUP BY collector, status ORDER BY collector, status`,
    hours
  )) as any[];
}
