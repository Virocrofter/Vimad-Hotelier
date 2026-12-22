CREATE TABLE IF NOT EXISTS "guest_request_notes" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "canonicalId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_request_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "guest_request_notes_tenantId_kind_canonicalId_idx" ON "guest_request_notes"("tenantId", "kind", "canonicalId");
