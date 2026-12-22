-- F6-04 front desk (additive only):
-- staff check-in ID capture + create double-submit replay key.
ALTER TABLE "reservations" ADD COLUMN "idDocType" TEXT,
ADD COLUMN "idDocNumber" TEXT,
ADD COLUMN "clientMutationId" TEXT;

-- GuestRequestClaim replay pattern: optional clientMutationId unique per tenant.
-- Multiple NULLs are allowed, so creates without a key are unaffected.
CREATE UNIQUE INDEX "reservations_tenantId_clientMutationId_key" ON "reservations"("tenantId", "clientMutationId");
