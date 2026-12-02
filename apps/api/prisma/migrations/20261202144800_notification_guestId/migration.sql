ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "guestId" TEXT;
CREATE INDEX IF NOT EXISTS "notifications_guestId_idx" ON "notifications"("guestId");
