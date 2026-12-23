-- 9C floor: layout metadata + deterministic grid backfill, dining bookings, waitlist.
ALTER TABLE "fnb_tables" ADD COLUMN "posX" INTEGER,
ADD COLUMN "posY" INTEGER,
ADD COLUMN "width" INTEGER,
ADD COLUMN "height" INTEGER,
ADD COLUMN "rotation" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "zone" TEXT;

-- Existing rows backfill: grid ordered by (area NULLS LAST, label), 5 per row.
UPDATE "fnb_tables" t
SET "posX" = (x.rn % 5) * 120,
    "posY" = floor(x.rn / 5) * 120,
    "width" = 96,
    "height" = 96
FROM (
  SELECT id, (row_number() OVER (ORDER BY "area" NULLS LAST, label) - 1) AS rn
  FROM "fnb_tables"
) x
WHERE t.id = x.id;

CREATE TABLE "fnb_reservations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "partySize" INTEGER NOT NULL,
    "phone" TEXT,
    "tableId" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'booked',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fnb_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "fnb_reservations_tenantId_propertyId_status_idx" ON "fnb_reservations"("tenantId", "propertyId", "status");
CREATE INDEX "fnb_reservations_tenantId_propertyId_startsAt_idx" ON "fnb_reservations"("tenantId", "propertyId", "startsAt");

CREATE TABLE "fnb_waitlist_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "partySize" INTEGER NOT NULL,
    "phone" TEXT,
    "quotedMinutes" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "bookedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fnb_waitlist_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "fnb_waitlist_entries_tenantId_propertyId_status_idx" ON "fnb_waitlist_entries"("tenantId", "propertyId", "status");

ALTER TABLE "fnb_reservations" ADD CONSTRAINT "fnb_reservations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fnb_reservations" ADD CONSTRAINT "fnb_reservations_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fnb_reservations" ADD CONSTRAINT "fnb_reservations_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "fnb_tables"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "fnb_waitlist_entries" ADD CONSTRAINT "fnb_waitlist_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fnb_waitlist_entries" ADD CONSTRAINT "fnb_waitlist_entries_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
