CREATE TABLE "reservation_date_change_quotes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "roomId" TEXT,
    "ratePlanId" TEXT,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "arrivalDate" DATE NOT NULL,
    "departureDate" DATE NOT NULL,
    "nightly" JSONB NOT NULL,
    "subtotalCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "folioImpactCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "availability" JSONB NOT NULL,
    "restrictions" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "committedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reservation_date_change_quotes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reservation_date_change_quotes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "reservation_date_change_quotes_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "reservation_date_change_quotes_tenantId_reservationId_version_key" ON "reservation_date_change_quotes"("tenantId", "reservationId", "version");
CREATE INDEX "reservation_date_change_quotes_tenantId_reservationId_status_idx" ON "reservation_date_change_quotes"("tenantId", "reservationId", "status");
CREATE INDEX "reservation_date_change_quotes_expiresAt_idx" ON "reservation_date_change_quotes"("expiresAt");
