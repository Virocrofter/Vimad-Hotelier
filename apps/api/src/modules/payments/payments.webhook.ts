/* apps/api/src/modules/payments/payments.webhook.ts
 * PUBLIC endpoint — no auth middleware. Security = HMAC signature on the raw body.
 * The raw body is captured via the `verify` callback patched into express.json in index.ts (req.rawBody).
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { OpenAPIRegistry, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  verifyWebhookSignature,
  verifyWebhookSignatureV2,
  withPaystackCredentials,
} from '../../common/paystack.js';
import { prisma } from '../../common/prisma.js';
import { getTenantPaystackCredentials } from '../../common/tenant-paystack.js';
import { enqueue } from '../../common/queue.js';
import { logger } from '../../common/logger.js';
import { ErrorResponseSchema } from '../../common/openapi-schemas.js';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

export const PAYMENTS_QUEUE = 'payments';

export const paymentsWebhookRouter = Router();

registry.registerPath({
  method: 'post',
  path: '/v1/payments/webhook',
  tags: ['Payments'],
  description:
    'Paystack webhook receiver (public, HMAC-SHA512 signed). Point the Paystack dashboard here.',
  responses: {
    200: { description: 'Event acknowledged (processed asynchronously via queue)' },
    401: {
      description: 'Invalid signature',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

paymentsWebhookRouter.post('/', async (req: Request, res: Response) => {
  const rawBody = (req as any).rawBody as Buffer | undefined;
  const signature = req.get('x-paystack-signature');
  const v2Signature = req.get('paystack-signature');
  let metadataTenantId: string | null = null;

  // D-1: resolve the tenant from the transaction metadata FIRST, then verify
  // the HMAC with THAT account's secret — each hotel's Paystack signs with
  // their own key. Platform events (no tenant scope) keep the env fallback.
  let tenantCreds: Awaited<ReturnType<typeof getTenantPaystackCredentials>> = null;
  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody.toString('utf-8')) as {
        data?: { metadata?: { tenantId?: string } | null };
      };
      metadataTenantId = parsed?.data?.metadata?.tenantId ?? null;
      if (metadataTenantId) tenantCreds = await getTenantPaystackCredentials(metadataTenantId);
    } catch {
      tenantCreds = null;
    }
  }

  const verified = rawBody
    ? await withPaystackCredentials(tenantCreds, async () => {
        if (v2Signature) return (await verifyWebhookSignatureV2(rawBody, v2Signature)).ok;
        return verifyWebhookSignature(rawBody, signature);
      })
    : false;
  if (!verified) {
    logger.warn({ ip: req.ip }, 'Paystack webhook rejected — bad signature');
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid signature' } });
    return;
  }

  const event = req.body as {
    event: string;
    data: {
      reference?: string;
      id?: number;
      status?: string;
      gateway_response?: string;
      refunded_amount?: number;
      metadata?: { reference?: string } | null;
    };
  };

  const providerEventId = event.data?.id != null ? String(event.data.id) : null;

  // [P0] Durable ingestion: persist the AUTHENTICATED event BEFORE the HTTP
  // acknowledgement. A queue/DB failure after the 200 used to drop the event
  // forever. Resends dedupe on (provider, providerEventId); an unprocessed
  // duplicate falls through to a safe re-enqueue (handlers re-check state).
  if (providerEventId) {
    let existing: { state: string } | null = null;
    try {
      const payloadHash = crypto
        .createHash('sha256')
        .update(rawBody as Buffer)
        .digest('hex');
      existing = await prisma.paymentWebhookEvent.findUnique({
        where: { provider_providerEventId: { provider: 'paystack', providerEventId } },
      });
      if (!existing) {
        await prisma.paymentWebhookEvent.create({
          data: {
            tenantId: metadataTenantId,
            provider: 'paystack',
            providerEventId,
            event: event.event,
            reference: event.data?.metadata?.reference ?? event.data?.reference ?? null,
            payloadHash,
            payload: req.body ?? {},
            signatureVersion: v2Signature ? 'v2' : 'v1',
          },
        });
      }
    } catch (err) {
      logger.error(
        { err, event: event.event },
        'webhook persist failed — refusing ack so Paystack retries'
      );
      res
        .status(500)
        .json({ error: { code: 'PERSIST_FAILED', message: 'Event storage unavailable' } });
      return;
    }
    if (existing && existing.state === 'processed') {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }
  }

  // Acknowledge only after durable storage; process asynchronously via queue.
  res.status(200).json({ received: true });

  // Payment-request charges use Paystack's auto-generated reference on the
  // hosted page; our internal reference rides in metadata.
  const reference = event.data?.metadata?.reference ?? event.data?.reference;
  if (!reference) return;

  switch (event.event) {
    case 'charge.success':
      void enqueue(PAYMENTS_QUEUE, 'post-to-folio', {
        reference,
        eventRef: providerEventId,
        transactionId: event.data.id,
      });
      break;
    case 'charge.failed':
      void enqueue(PAYMENTS_QUEUE, 'mark-failed', {
        reference,
        eventRef: providerEventId,
        reason: event.data.gateway_response ?? 'charge failed',
      });
      break;
    case 'refund.processed':
      void enqueue(PAYMENTS_QUEUE, 'refund-processed', {
        reference,
        eventRef: providerEventId,
        transactionId: event.data.id,
        refundedAmount: event.data.refunded_amount,
      });
      break;
    default:
      logger.debug({ event: event.event }, 'unhandled Paystack webhook event');
  }
});
