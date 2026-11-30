-- Phase 2 (2026-11-30): profiler trust schema. ADDITIVE ONLY - no drops,
-- no resets. Raw tables (TEXT ids) + ALTER extensions on the Prisma-managed
-- profiler models (slow-query args were already removed in Phase 1).

-- ─── Sampled request measurements ───
CREATE TABLE IF NOT EXISTS "profiler_request_samples" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "environment" TEXT NOT NULL DEFAULT 'dev',
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "instanceId" TEXT,
  "release" TEXT,
  "method" TEXT,
  "route" TEXT,
  "workload" TEXT,
  "statusCode" INTEGER,
  "errorClass" TEXT,
  "durationMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "queryCount" INTEGER NOT NULL DEFAULT 0,
  "queryTimeMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "tenantId" TEXT,
  "requestId" TEXT,
  "traceId" TEXT,
  "spanId" TEXT,
  "sampleReason" TEXT NOT NULL DEFAULT 'baseline'
);
CREATE INDEX IF NOT EXISTS "prs_env_ts" ON "profiler_request_samples" ("environment", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "prs_tenant_ts" ON "profiler_request_samples" ("tenantId", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "prs_route_ts" ON "profiler_request_samples" ("route", "timestamp" DESC);
CREATE INDEX IF NOT EXISTS "prs_request_id" ON "profiler_request_samples" ("requestId");
CREATE INDEX IF NOT EXISTS "prs_trace_id" ON "profiler_request_samples" ("traceId");

-- ─── Span samples (http/db/queue, parent-child) ───
CREATE TABLE IF NOT EXISTS "profiler_span_samples" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "traceId" TEXT NOT NULL,
  "parentSpanId" TEXT,
  "spanId" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'http',
  "operation" TEXT NOT NULL DEFAULT '',
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "durationMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT,
  "tenantId" TEXT,
  "requestId" TEXT,
  "environment" TEXT NOT NULL DEFAULT 'dev'
);
CREATE INDEX IF NOT EXISTS "pss_trace" ON "profiler_span_samples" ("traceId");
CREATE INDEX IF NOT EXISTS "pss_ts" ON "profiler_span_samples" ("timestamp" DESC);

-- ─── Windowed metric buckets (counters + histogram distributions) ───
CREATE TABLE IF NOT EXISTS "profiler_metric_buckets" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "environment" TEXT NOT NULL DEFAULT 'dev',
  "instanceId" TEXT,
  "bucketStart" TIMESTAMPTZ NOT NULL,
  "bucketMinutes" INTEGER NOT NULL DEFAULT 5,
  "kind" TEXT NOT NULL DEFAULT 'http',
  "label" TEXT NOT NULL DEFAULT '',
  "workload" TEXT,
  "release" TEXT,
  "count" INTEGER NOT NULL DEFAULT 0,
  "errorCount" INTEGER NOT NULL DEFAULT 0,
  "sumMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "buckets" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "queryCount" INTEGER NOT NULL DEFAULT 0,
  "queryTimeMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "pmb_lookup" ON "profiler_metric_buckets" ("environment", "kind", "label", "bucketStart" DESC);
CREATE INDEX IF NOT EXISTS "pmb_start" ON "profiler_metric_buckets" ("bucketStart" DESC);

-- ─── Collector runs + instance heartbeats ───
CREATE TABLE IF NOT EXISTS "profiler_collector_runs" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "collector" TEXT NOT NULL,
  "instanceId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ok',
  "durationMs" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "records" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finishedAt" TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS "pcr_collector_ts" ON "profiler_collector_runs" ("collector", "startedAt" DESC);

CREATE TABLE IF NOT EXISTS "profiler_instances" (
  "id" TEXT PRIMARY KEY,
  "environment" TEXT NOT NULL DEFAULT 'dev',
  "release" TEXT,
  "bootedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lastSeenAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─── Alert rules (seeded with the §8 workload policy; editable + audited) ───
CREATE TABLE IF NOT EXISTS "profiler_alert_rules" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "workload" TEXT NOT NULL,
  "sloSuccessPct" DOUBLE PRECISION NOT NULL DEFAULT 99.9,
  "p95Ms" DOUBLE PRECISION,
  "p99Ms" DOUBLE PRECISION,
  "minSamples" INTEGER NOT NULL DEFAULT 30,
  "burnRateFast" DOUBLE PRECISION NOT NULL DEFAULT 14.4,
  "burnRateSlow" DOUBLE PRECISION NOT NULL DEFAULT 6,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "severity" TEXT NOT NULL DEFAULT 'warning',
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO "profiler_alert_rules" ("id","workload","sloSuccessPct","p95Ms","p99Ms","minSamples","severity")
VALUES
 ('rule-critical-interactive','critical_interactive',99.9,800,2000,30,'critical'),
 ('rule-guest-journey','guest_journey',99.9,800,2000,30,'critical'),
 ('rule-back-office','standard_back_office',99.5,1500,NULL,30,'warning')
ON CONFLICT ("id") DO NOTHING;

-- ─── Release markers (unknown stays unknown - never invented) ───
CREATE TABLE IF NOT EXISTS "profiler_release_markers" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "environment" TEXT NOT NULL DEFAULT 'dev',
  "service" TEXT NOT NULL DEFAULT 'api',
  "release" TEXT NOT NULL,
  "commitSha" TEXT,
  "observedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "source" TEXT NOT NULL DEFAULT 'unknown'
);

-- ─── Tenant cost buckets (period-bucketed; usage_records stays the source) ───
CREATE TABLE IF NOT EXISTS "profiler_tenant_cost_buckets" (
  "id" TEXT PRIMARY KEY DEFAULT (gen_random_uuid()::text),
  "tenantId" TEXT NOT NULL,
  "bucketStart" TIMESTAMPTZ NOT NULL,
  "bucketHours" INTEGER NOT NULL DEFAULT 24,
  "queryCount" INTEGER NOT NULL DEFAULT 0,
  "queryTimeMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "slowQueries" INTEGER NOT NULL DEFAULT 0,
  "apiCalls" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "ptcb_tenant_bucket" ON "profiler_tenant_cost_buckets" ("tenantId", "bucketStart" DESC);

-- ─── Identity + correlation extensions (additive ALTERs only) ───
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "queryid" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "dbid" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "userid" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "toplevel" BOOLEAN;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "traceId" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "environment" TEXT NOT NULL DEFAULT 'dev';
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "instanceId" TEXT;
ALTER TABLE "profiler_slow_queries" ADD COLUMN IF NOT EXISTS "release" TEXT;

ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "queryid" TEXT;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "dbid" TEXT;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "userid" TEXT;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "toplevel" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "statsResetAt" TIMESTAMPTZ;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "deallocCount" INTEGER;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "deltaCalls" INTEGER;
ALTER TABLE "profiler_query_snapshots" ADD COLUMN IF NOT EXISTS "deltaTotalMs" DOUBLE PRECISION;
