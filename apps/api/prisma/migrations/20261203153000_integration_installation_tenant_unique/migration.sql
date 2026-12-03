-- One installation per provider per tenant (was a plain index — the race allowed duplicates).
DELETE FROM "integration_installations" a
USING "integration_installations" b
WHERE a."tenantId" = b."tenantId"
  AND a."catalogKey" = b."catalogKey"
  AND a."updatedAt" < b."updatedAt";

CREATE UNIQUE INDEX "integration_installation_tenant_provider"
ON "integration_installations"("tenantId", "catalogKey");
