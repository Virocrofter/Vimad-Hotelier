/* apps/api/src/modules/payments/payments.routes.ts */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { OpenAPIRegistry, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { prisma } from '../../common/prisma.js';
import { z } from 'zod';
import { authMiddleware, tenantScope, requirePermission } from '../auth/auth.middleware.js';
import { validateBody, validateQuery } from '../../common/validate.js';
import { ErrorResponseSchema } from '../../common/openapi-schemas.js';
import { env } from '../../common/env.js';
import { paystackTenantScope } from '../../common/paystack-scope.js';
import { invalidatePaystackScope } from '../../common/paystack-scope.js';
import { encryptSecret } from '../../common/secrets.js';
import { beginPennyTest, verifyPennyTestByReference } from './penny-test.service.js';
import {
  initializePaymentSchema,
  chargeSavedCardSchema,
  refundPaymentSchema,
  vccChargeSchema,
  listPaymentsQuerySchema,
  initializePayment,
  verifyPaymentByReference,
  chargeSavedCard,
  refundPayment,
  recordVccCharge,
  listPayments,
  listGuestPaymentMethods,
  deactivatePaymentMethod,
  postPaymentToFolio,
} from './payments.service.js';
import { enqueue } from '../../common/queue.js';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();
export const paymentsRouter = Router();

const ReferenceParamSchema = z.object({ reference: z.string() });
const IdParamSchema = z.object({ id: z.string() });

// Public config for the Paystack popup (publishable key only) — must be
// registered BEFORE the auth middleware so an unauthenticated client (the
// checkout popup on the payments page) can fetch it.
paymentsRouter.get('/config', (_req: Request, res: Response) => {
  res.json({
    data: {
      publicKey: env.PAYSTACK_PUBLIC_KEY ?? null,
      currency: env.PAYSTACK_CURRENCY,
      configured: Boolean(env.PAYSTACK_SECRET_KEY),
    },
  });
});

paymentsRouter.get(
  '/penny-test/verify/:reference',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await verifyPennyTestByReference(req.params.reference) });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.use(authMiddleware, tenantScope);

// ─── Reconciliation foundations (handoff §8.10) ───
// Read-model over the payment trust spine (payments, durable inbound webhook
// events, payment requests) with SAFE recovery actions only: verify-now,
// retry-posting, replay-event, resolve-with-reason. There is intentionally
// no "mark paid" — settlement authority stays with provider verification.
const RECON_STALE_PENDING_MS = 30 * 60 * 1000;
const RECON_STUCK_EVENT_MS = 10 * 60 * 1000;

async function reconciliationSnapshot(tenantId: string) {
  const stalePendingBefore = new Date(Date.now() - RECON_STALE_PENDING_MS);
  const stuckEventBefore = new Date(Date.now() - RECON_STUCK_EVENT_MS);
  const [
    pendingTooLong,
    localSuccessUnposted,
    verificationMismatches,
    failedAfterPosting,
    stuckInboundEvents,
    orphanEvents,
    overdueRequests,
  ] = await Promise.all([
    prisma.payment.count({
      where: { tenantId, status: 'pending', createdAt: { lt: stalePendingBefore } },
    }),
    prisma.payment.count({
      where: { tenantId, status: 'success', postedToFolio: false },
    }),
    prisma.payment.count({
      where: { tenantId, status: 'failed', failureReason: { contains: 'verification_mismatch' } },
    }),
    prisma.payment.count({
      where: { tenantId, status: 'failed', postedToFolio: true },
    }),
    prisma.paymentWebhookEvent.count({
      where: { tenantId, state: 'received', receivedAt: { lt: stuckEventBefore } },
    }),
    prisma.paymentWebhookEvent.count({ where: { tenantId: null } }),
    prisma.paymentRequest.count({
      where: { tenantId, status: 'pending', dueDate: { lt: new Date() } },
    }),
  ]);
  const [recentPending, recentStuck] = await Promise.all([
    prisma.payment.findMany({
      where: { tenantId, status: 'pending', createdAt: { lt: stalePendingBefore } },
      select: { id: true, reference: true, amountMinor: true, currency: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    }),
    prisma.paymentWebhookEvent.findMany({
      where: { tenantId, state: 'received', receivedAt: { lt: stuckEventBefore } },
      select: { id: true, providerEventId: true, event: true, reference: true, receivedAt: true },
      orderBy: { receivedAt: 'asc' },
      take: 20,
    }),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    buckets: {
      pendingTooLong,
      localSuccessUnposted,
      verificationMismatches,
      failedAfterPosting,
      stuckInboundEvents,
      orphanEvents,
      overdueRequests,
    },
    recentPending,
    recentStuckEvents: recentStuck,
  };
}

paymentsRouter.get(
  '/reconciliation',
  requirePermission('folio', 'read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await reconciliationSnapshot(req.tenantId) });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  '/reconciliation/verify-now',
  requirePermission('folio', 'payment'),
  validateBody(z.object({ reference: z.string().min(3) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reference } = req.validatedBody as { reference: string };
      const payment = await verifyPaymentByReference(req.tenantId, reference);
      res.json({ data: payment });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  '/reconciliation/retry-posting',
  requirePermission('folio', 'payment'),
  validateBody(z.object({ paymentId: z.string().min(1) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { paymentId } = req.validatedBody as { paymentId: string };
      const payment = await prisma.payment.findFirst({
        where: { id: paymentId, tenantId: req.tenantId },
      });
      if (!payment) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'payment not found' } });
        return;
      }
      // Shared writer with an atomic postedToFolio claim — a retried post can
      // never double-post the folio.
      await postPaymentToFolio(payment.id);
      res.json({ data: { retried: true } });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  '/reconciliation/replay-event',
  requirePermission('folio', 'payment'),
  validateBody(z.object({ providerEventId: z.string().min(1) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { providerEventId } = req.validatedBody as { providerEventId: string };
      const evt = await prisma.paymentWebhookEvent.findFirst({
        where: { provider: 'paystack', providerEventId, tenantId: req.tenantId },
      });
      if (!evt) {
        res
          .status(404)
          .json({ error: { code: 'NOT_FOUND', message: 'event not found for this tenant' } });
        return;
      }
      if (!evt.reference) {
        res
          .status(409)
          .json({ error: { code: 'NO_REFERENCE', message: 'event has no reference' } });
        return;
      }
      // Re-enqueue through the durable event ref; the worker re-checks state
      // before any write, so a replayed event can never double-settle.
      await enqueue('payments', 'post-to-folio', {
        reference: evt.reference,
        eventRef: evt.providerEventId,
      });
      res.json({ data: { replayed: true } });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  '/reconciliation/resolve',
  requirePermission('folio', 'payment'),
  validateBody(z.object({ providerEventId: z.string().min(1), reason: z.string().trim().min(3) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.validatedBody as { providerEventId: string; reason: string };
      const evt = await prisma.paymentWebhookEvent.findFirst({
        where: {
          provider: 'paystack',
          providerEventId: body.providerEventId,
          tenantId: req.tenantId,
        },
      });
      if (!evt) {
        res
          .status(404)
          .json({ error: { code: 'NOT_FOUND', message: 'event not found for this tenant' } });
        return;
      }
      await prisma.paymentWebhookEvent.updateMany({
        where: { id: evt.id, state: { not: 'processed' } },
        data: {
          state: 'processed',
          processedAt: new Date(),
          error: `resolved: ${body.reason.slice(0, 400)}`,
        },
      });
      res.json({ data: { resolved: true } });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.use(paystackTenantScope);

registry.registerPath({
  method: 'get',
  path: '/v1/payments',
  tags: ['Payments'],
  responses: { 200: { description: 'Payment list' } },
});
paymentsRouter.get(
  '/',
  requirePermission('folio', 'read'),
  validateQuery(listPaymentsQuerySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await listPayments(req.tenantId, req.validatedQuery as any);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.post(
  '/penny-test',
  requirePermission('folio', 'payment'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await beginPennyTest(
        req.tenantId,
        String((req as any).auth?.user?.email ?? `owner+${req.tenantId}@example.com`)
      );
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.put(
  '/tenant-keys',
  requirePermission('folio', 'payment'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const role = String((req as any).auth?.user?.role ?? '');
      if (role !== 'owner' && role !== 'admin') {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Owner/admin only' } });
        return;
      }
      const parsed = z
        .object({ secretKey: z.string().min(10), publicKey: z.string().min(5) })
        .safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: { code: 'VALIDATION_ERROR', message: 'secretKey + publicKey required' } });
        return;
      }
      await prisma.tenant.update({
        where: { id: req.tenantId },
        data: {
          paystackSecretEnc: encryptSecret(parsed.data.secretKey),
          paystackPublicKey: parsed.data.publicKey,
          pennyTestAt: null, // keys changed → re-run the penny test
        },
      });
      invalidatePaystackScope(req.tenantId);
      res.json({ data: { connected: true } });
    } catch (err) {
      next(err);
    }
  }
);

paymentsRouter.get(
  '/tenant-keys',
  requirePermission('folio', 'payment'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const role = String((req as any).auth?.user?.role ?? '');
      if (role !== 'owner' && role !== 'admin') {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Owner/admin only' } });
        return;
      }
      const tenant = await prisma.tenant.findFirst({
        where: { id: req.tenantId },
        select: {
          paystackSecretEnc: true,
          paystackPublicKey: true,
          pennyTestAt: true,
          pennyTestReference: true,
        },
      });
      res.json({
        data: {
          connected: Boolean(tenant?.paystackSecretEnc),
          publicKey: tenant?.paystackPublicKey ?? null,
          pennyTestAt: tenant?.pennyTestAt ?? null,
          pennyTestReference: tenant?.pennyTestReference ?? null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/v1/payments/initialize',
  tags: ['Payments'],
  responses: {
    200: { description: 'Checkout URL created' },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});
paymentsRouter.post(
  '/initialize',
  requirePermission('folio', 'payment'),
  validateBody(initializePaymentSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await initializePayment(
        req.tenantId,
        (req as any).auth.user.id,
        req.validatedBody as z.infer<typeof initializePaymentSchema>
      );
      res.status(201).json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'get',
  path: '/v1/payments/verify/{reference}',
  tags: ['Payments'],
  request: { params: ReferenceParamSchema },
  responses: {
    200: { description: 'Verified payment' },
    404: {
      description: 'Not found',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});
paymentsRouter.get(
  '/verify/:reference',
  requirePermission('folio', 'read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await verifyPaymentByReference(req.tenantId, req.params.reference);
      res.json({ data: payment });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/v1/payments/charge',
  tags: ['Payments'],
  responses: {
    200: { description: 'Charge result' },
    404: {
      description: 'Card not found',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});
paymentsRouter.post(
  '/charge',
  requirePermission('folio', 'payment'),
  validateBody(chargeSavedCardSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await chargeSavedCard(
        req.tenantId,
        (req as any).auth.user.id,
        req.validatedBody as z.infer<typeof chargeSavedCardSchema>
      );
      res.json({ data: payment });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/v1/payments/{id}/refund',
  tags: ['Payments'],
  request: { params: IdParamSchema },
  responses: {
    200: { description: 'Refunded' },
    409: {
      description: 'Not refundable',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});
paymentsRouter.post(
  '/:id/refund',
  requirePermission('folio', 'refund'),
  validateBody(refundPaymentSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await refundPayment(
        req.tenantId,
        (req as any).auth.user.id,
        req.params.id,
        req.validatedBody as z.infer<typeof refundPaymentSchema>
      );
      res.json({ data: payment });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/v1/payments/vcc-charge',
  tags: ['Payments'],
  responses: { 201: { description: 'VCC capture recorded' } },
});
paymentsRouter.post(
  '/vcc-charge',
  requirePermission('folio', 'payment'),
  validateBody(vccChargeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await recordVccCharge(
        req.tenantId,
        (req as any).auth.user.id,
        req.validatedBody as z.infer<typeof vccChargeSchema>
      );
      res.status(201).json({ data: payment });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'get',
  path: '/v1/payments/guests/{guestId}/methods',
  tags: ['Payments'],
  request: { params: z.object({ guestId: z.string() }) },
  responses: { 200: { description: 'Saved payment methods for the guest' } },
});
paymentsRouter.get(
  '/guests/:guestId/methods',
  requirePermission('folio', 'read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await listGuestPaymentMethods(req.tenantId, req.params.guestId);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'delete',
  path: '/v1/payments/methods/{id}',
  tags: ['Payments'],
  request: { params: IdParamSchema },
  responses: { 204: { description: 'Payment method deactivated' } },
});
paymentsRouter.delete(
  '/methods/:id',
  requirePermission('folio', 'payment'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await deactivatePaymentMethod(req.tenantId, req.params.id);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);
