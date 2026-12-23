-- 9B KDS: status timestamps, course firing, age thresholds, stations.
ALTER TABLE "fnb_orders" ADD COLUMN "preparingAt" TIMESTAMP(3),
ADD COLUMN "firedAt" TIMESTAMP(3),
ADD COLUMN "servedAt" TIMESTAMP(3),
ADD COLUMN "bumpedAt" TIMESTAMP(3),
ADD COLUMN "firedCourses" JSONB;

ALTER TABLE "properties" ADD COLUMN "kdsWarnAfterMinutes" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN "kdsUrgentAfterMinutes" INTEGER NOT NULL DEFAULT 20;

CREATE TABLE "fnb_stations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fnb_stations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "fnb_stations_tenantId_propertyId_name_key" ON "fnb_stations"("tenantId", "propertyId", "name");
