ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "idempotencyFingerprint" TEXT;
DROP INDEX IF EXISTS "payments_idempotencyKey_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payments_tenantId_idempotencyKey_key" ON "payments" ("tenantId", "idempotencyKey");
