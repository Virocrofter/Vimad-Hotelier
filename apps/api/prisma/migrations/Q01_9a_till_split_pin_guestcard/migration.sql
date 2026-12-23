-- 9A waiter till: seat attribution, check discounts, share attribution, staff PINs.
ALTER TABLE "till_checks" ADD COLUMN "discountMinor" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "till_check_items" ADD COLUMN "seat" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "till_payments" ADD COLUMN "share" INTEGER;

CREATE TABLE "staff_pins" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_pins_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "staff_pins_tenantId_userId_key" ON "staff_pins"("tenantId", "userId");

ALTER TABLE "staff_pins" ADD CONSTRAINT "staff_pins_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_pins" ADD CONSTRAINT "staff_pins_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
