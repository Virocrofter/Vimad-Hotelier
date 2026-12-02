CREATE TABLE "guest_access_challenges" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "reservationId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "guest_access_challenges_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "guest_access_challenges_reservationId_idx" ON "guest_access_challenges"("reservationId");
CREATE INDEX "guest_access_challenges_expiresAt_idx" ON "guest_access_challenges"("expiresAt");
