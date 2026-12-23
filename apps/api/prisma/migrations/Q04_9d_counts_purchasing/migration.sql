-- 9D stock: count sheets + variance workflow, purchasing documents, idempotency keys.
CREATE TABLE "stock_count_sheets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "note" TEXT,
    "requestId" TEXT,
    "createdById" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_count_sheets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_count_sheet_lines" (
    "id" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "stockItemId" TEXT NOT NULL,
    "countedQty" DECIMAL(10,3) NOT NULL,
    "expectedQty" DECIMAL(10,3) NOT NULL,
    "varianceQty" DECIMAL(10,3) NOT NULL,
    "reason" TEXT,

    CONSTRAINT "stock_count_sheet_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_purchase_orders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "supplierName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "requestId" TEXT,
    "createdById" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_purchase_order_lines" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "stockItemId" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "unitCost" DECIMAL(10,2),
    "receivedQty" DECIMAL(10,3) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_purchase_order_lines_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "stock_count_sheets" ADD CONSTRAINT "stock_count_sheets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_count_sheets" ADD CONSTRAINT "stock_count_sheets_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_count_sheet_lines" ADD CONSTRAINT "stock_count_sheet_lines_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "stock_count_sheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_count_sheet_lines" ADD CONSTRAINT "stock_count_sheet_lines_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_purchase_orders" ADD CONSTRAINT "stock_purchase_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_purchase_orders" ADD CONSTRAINT "stock_purchase_orders_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_purchase_order_lines" ADD CONSTRAINT "stock_purchase_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "stock_purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_purchase_order_lines" ADD CONSTRAINT "stock_purchase_order_lines_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "stock_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "stock_count_sheets_tenantId_requestId_key" ON "stock_count_sheets"("tenantId", "requestId");
CREATE INDEX "stock_count_sheets_tenantId_propertyId_status_idx" ON "stock_count_sheets"("tenantId", "propertyId", "status");
CREATE INDEX "stock_count_sheet_lines_sheetId_idx" ON "stock_count_sheet_lines"("sheetId");
CREATE UNIQUE INDEX "stock_purchase_orders_tenantId_requestId_key" ON "stock_purchase_orders"("tenantId", "requestId");
CREATE INDEX "stock_purchase_orders_tenantId_propertyId_status_idx" ON "stock_purchase_orders"("tenantId", "propertyId", "status");
CREATE INDEX "stock_purchase_order_lines_orderId_idx" ON "stock_purchase_order_lines"("orderId");
