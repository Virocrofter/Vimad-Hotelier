CREATE TABLE "payment_webhook_events" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT,
  "provider" TEXT NOT NULL DEFAULT 'paystack',
  "provider_event_id" TEXT NOT NULL,
  "event" TEXT NOT NULL,
  "reference" TEXT,
  "payload_hash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "signature_version" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'received',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_webhook_events_provider_provider_event_id_key" ON "payment_webhook_events"("provider", "provider_event_id");
CREATE INDEX "payment_webhook_events_tenant_id_state_idx" ON "payment_webhook_events"("tenant_id", "state");
CREATE INDEX "payment_webhook_events_reference_idx" ON "payment_webhook_events"("reference");
