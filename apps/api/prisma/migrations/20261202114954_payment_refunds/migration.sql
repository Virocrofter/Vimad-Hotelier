CREATE TABLE "payment_refunds" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "idempotencyKey" TEXT,
  "providerRefundId" INTEGER,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'requested',
  "failureReason" TEXT,
  "requestedById" TEXT,
  "processedAt" TIMESTAMP(3),
  "folioPostedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_refunds_reference_key" ON "payment_refunds"("reference");
CREATE INDEX "payment_refunds_tenantId_paymentId_idx" ON "payment_refunds"("tenantId", "paymentId");
CREATE INDEX "payment_refunds_tenantId_status_idx" ON "payment_refunds"("tenantId", "status");
