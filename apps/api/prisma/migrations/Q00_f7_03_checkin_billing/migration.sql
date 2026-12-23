-- F7-03 check-in/key/billing/split composition (additive columns only).
ALTER TABLE "preauths" ADD COLUMN "capturedMinor" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "key_issuances" ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "expiresAt" TIMESTAMP(3);

ALTER TABLE "folio_split_requests" ADD COLUMN "declineReason" TEXT,
ADD COLUMN "targetFolioId" TEXT;

ALTER TABLE "reservation_documents" ADD COLUMN "signedKey" TEXT;
