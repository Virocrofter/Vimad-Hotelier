-- Phase 3 (2026-11-29): Backups & DR defaults - PMS-grade out of the box.
-- Seeded RPO/RTO targets + a nightly full-backup schedule so a fresh
-- install is PROTECTED BY DEFAULT (stale detector stays silent).
--
-- Runbook R1 fix (P3018): Prisma applies migrations in lexicographic folder
-- order; the hand-named batch ledgers (P14_backups_dr ...) sort AFTER every
-- timestamped folder, so this migration's target tables did not exist on a
-- fresh database. The CREATEs below are IF NOT EXISTS and byte-identical to
-- P14_backups_dr, whose later creates/inserts then no-op. Both seed INSERTs
-- use ON CONFLICT DO NOTHING, so replay is idempotent.

CREATE TABLE IF NOT EXISTS "backup_settings" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "rpoTargetMinutes" INTEGER NOT NULL DEFAULT 1440,
  "rtoTargetHours" INTEGER NOT NULL DEFAULT 4,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "backup_schedules" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'full',
  "cron" TEXT NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "tables" JSONB NOT NULL DEFAULT '[]',
  "retentionDays" INTEGER NOT NULL DEFAULT 30,
  "storage" TEXT NOT NULL DEFAULT 'local',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastRunAt" TIMESTAMP(3),
  "nextRunAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "backup_settings" ("id", "rpoTargetMinutes", "rtoTargetHours", "updatedAt")
VALUES ('default', 1440, 4, now())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "backup_schedules"
  ("id", "name", "type", "cron", "tables", "retentionDays", "storage", "isActive", "nextRunAt", "createdAt", "updatedAt")
VALUES ('00000000-0000-4000-8000-dr-nightly', 'Nightly full backup', 'full', '30 2 * * *',
        '[]'::jsonb, 30, 'local', true, now() + interval '1 day', now(), now())
ON CONFLICT ("id") DO NOTHING;
