CREATE TABLE IF NOT EXISTS "guest_request_claims" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "reservationId" TEXT NOT NULL,
  "guestId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "type" TEXT,
  "title" TEXT NOT NULL,
  "canonicalId" TEXT NOT NULL,
  "clientMutationId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_request_claims_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "guest_request_claims_tenantId_clientMutationId_key"
  ON "guest_request_claims"("tenantId", "clientMutationId");
CREATE INDEX IF NOT EXISTS "guest_request_claims_tenantId_reservationId_createdAt_idx"
  ON "guest_request_claims"("tenantId", "reservationId", "createdAt");
