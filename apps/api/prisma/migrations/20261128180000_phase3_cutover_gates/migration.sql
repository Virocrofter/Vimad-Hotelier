-- Phase 3 (2026-11-28): 5-Gate Pilot & Cutover Tracker (blueprint Pillar 4
-- Tab 1). One row per tenant; gates is a JSONB array of
-- {key,status(pending|pass|blocked|skipped),at,by,note}. Gates 2/3 are
-- additionally auto-verified against live tenant data at read time.

CREATE TABLE IF NOT EXISTS "tenant_cutover" (
  "tenantId" TEXT PRIMARY KEY,
  "gates" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
