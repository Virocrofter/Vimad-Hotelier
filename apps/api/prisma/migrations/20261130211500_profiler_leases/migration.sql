-- Phase 2: lease-based single-owner scheduling (§10.5).
CREATE TABLE IF NOT EXISTS "profiler_collector_leases" (
  "name" TEXT PRIMARY KEY,
  "instanceId" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL
);
