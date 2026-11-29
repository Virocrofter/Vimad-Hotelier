-- Phase 3 (2026-11-29): Backups & DR defaults - PMS-grade out of the box.
-- Seeded RPO/RTO targets + a nightly full-backup schedule so a fresh
-- install is PROTECTED BY DEFAULT (stale detector stays silent).

INSERT INTO "backup_settings" ("id", "rpoTargetMinutes", "rtoTargetHours", "updatedAt")
VALUES ('default', 1440, 4, now())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "backup_schedules"
  ("id", "name", "type", "cron", "tables", "retentionDays", "storage", "isActive", "nextRunAt", "createdAt", "updatedAt")
VALUES ('00000000-0000-4000-8000-dr-nightly', 'Nightly full backup', 'full', '30 2 * * *',
        '[]'::jsonb, 30, 'local', true, now() + interval '1 day', now(), now())
ON CONFLICT ("id") DO NOTHING;
