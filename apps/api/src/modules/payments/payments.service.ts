import { isDemoTenantId } from '../../common/demo-guard.js';
/* apps/api/src/modules/payments/payments.service.ts */
import crypto from 'node:crypto';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { env } from '../../common/env.js';
import { skipTake, paginate, type PaginationInput } from '../../common/pagination.js';
import {
  initializeTransaction,
  verifyTransaction,
  chargeAuthorization,
  createRefund,
  newReference,
  type PaystackTransaction,
} from '../../common/paystack.js';
import { sendPaymentReceipt } from '../notifications/transactional.service.js';
// [A5] immutable SARS receipt on every successful posting
import { recordReceipt } from '../invoices/invoices.service.js';
import { fireTrigger } from '../automations/automation.service.js';

// ─── Schemas ───

export const initializePaymentSchema = z.object({
  guestId: z.string().optional(),
  reservationId: z.string().optional(),
  folioId: z.string().optional(),
  email: z.string().email(),
  amountMinor: z.number().int().positive().max(100_000_000),
  type: z.enum(['deposit', 'balance_charge', 'no_show_fee']),
  idempotencyKey: z.string().min(8).max(128),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const chargeSavedCardSchema = z.object({
  paymentMethodId: z.string(),
  reservationId: z.string().optional(),
  folioId: z.string().optional(),
  amountMinor: z.number().int().positive().max(100_000_000),
  type: z.enum(['balance_charge', 'no_show_fee', 'deposit']),
  idempotencyKey: z.string().min(8).max(128),
});

export const refundPaymentSchema = z.object({
  amountMinor: z.number().int().positive().optional(), // omit = full refund
  reason: z.string().max(500).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const vccChargeSchema = z.object({
  reservationId: z.string().optional(),
  folioId: z.string().optional(),
  ota: z.enum(['bookingcom', 'expedia', 'airbnb', 'agoda', 'tripcom', 'vrbo', 'other']),
  cardLast4: z.string().regex(/^\d{4}$/),
  expMonth: z.string().regex(/^\d{2}$/),
  expYear: z.string().regex(/^\d{2,4}$/),
  amountMinor: z.number().int().positive().max(100_000_000),
  currency: z.string().length(3).default('ZAR'),
  note: z.string().max(500).optional(),
  idempotencyKey: z.string().min(8).max(128),
});

export const listPaymentsQuerySchema = z.object({
  status: z.string().optional(),
  type: z.string().optional(),
  guestId: z.string().optional(),
  reservationId: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(20),
});

const minorToMajor = (minor: number) => Math.round(minor) / 100;

// ─── Folio posting (single writer — service + job both call this) ───

export async function postPaymentToFolio(
  paymentId: string,
  // F9-01: an optional tx client lets tenders/proof approvals compose the
  // posting into a wider transaction (interactive clients have no nested
  // $transaction — the body runs directly on them).
  client: Prisma.TransactionClient | PrismaClient = prisma
): Promise<void> {
  const payment = await client.payment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.status !== 'success' || payment.postedToFolio) return;

  const folio = await resolveFolio(payment.tenantId, payment.reservationId, payment.folioId, client);
  if (!folio) {
    logger.warn({ paymentId }, 'payment success but no folio to post to — skipping');
    return;
  }

  const amountMajor = new Prisma.Decimal(minorToMajor(payment.amountMinor));

  const post = async (tx: Prisma.TransactionClient) => {
    // Atomic idempotency claim: a duplicate/late webhook processed by a
    // concurrent worker can only lose this flip — the loser returns without
    // touching the folio. Same-transaction, so a later failure rolls the
    // claim back and the next attempt can retry.
    const claim = await tx.payment.updateMany({
      where: { id: payment.id, postedToFolio: false },
      data: { postedToFolio: true, postedAt: new Date() },
    });
    if (claim.count === 0) return;

    // F9-01: desk tenders carry their caller's description (e.g. EFT proof
    // approvals, voucher redemptions) in metadata.
    const tenderDescription = (payment.metadata as { description?: string } | null)?.description;
    await tx.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId: folio.id,
        type: 'payment',
        description:
          tenderDescription ??
          (payment.type === 'deposit'
            ? `Deposit via Paystack •••• ${payment.cardLast4 ?? ''} (${payment.reference})`
            : payment.type === 'no_show_fee'
              ? `No-show fee via Paystack (${payment.reference})`
              : `Card payment via Paystack •••• ${payment.cardLast4 ?? ''} (${payment.reference})`),
        amount: amountMajor,
        quantity: 1,
      },
    });

    const updated = await tx.folio.update({
      where: { id: folio.id },
      data: {
        totalPayments: { increment: amountMajor },
        balance: { decrement: amountMajor },
      },
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: { folioId: folio.id },
    });

    // depositPaid was a dead column — nothing wrote it, the room plan read it.
    // A posted deposit IS paid by definition; keep the reservation in sync here.
    if (payment.type === 'deposit' && payment.reservationId) {
      await tx.reservation.update({
        where: { id: payment.reservationId },
        data: { depositPaid: { increment: amountMajor } },
      });
    }

    logger.info(
      { paymentId, folioId: folio.id, balance: updated.balance.toString() },
      'payment posted to folio'
    );
  };

  if (client !== prisma) await post(client);
  else await prisma.$transaction(post);

  // [A3] guest receipt — one trigger point for every flow that posts a
  // successful payment (desk card payments, saved-card charges, VCC captures,
  // and webhook settlements via payment.job). The transactional service
  // dedupes via email_logs, so idempotent re-runs never double-email.
  // Fire-and-forget: an email failure must never fail folio posting.
  const fresh = await prisma.payment.findUnique({
    where: { id: payment.id },
    select: { id: true, status: true, tenantId: true },
  });
  if (fresh?.status === 'success') {
    void sendPaymentReceipt(fresh.tenantId, fresh.id).catch((err) =>
      logger.warn({ err, paymentId: payment.id }, 'payment receipt email failed')
    );
    // [A5] immutable SARS receipt (PDF + guest email) — idempotent per payment
    void recordReceipt(payment.id).catch((err) =>
      logger.warn({ err, paymentId: payment.id }, 'receipt issuance failed')
    );
  }
}

export async function postRefundToFolio(paymentId: string, refundMinor: number): Promise<void> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment?.folioId) return;

  const amountMajor = new Prisma.Decimal(minorToMajor(refundMinor));

  await prisma.$transaction(async (tx) => {
    await tx.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId: payment.folioId!,
        type: 'refund',
        description: `Refund to card •••• ${payment.cardLast4 ?? ''} (${payment.reference})`,
        amount: amountMajor.negated(),
        quantity: 1,
      },
    });
    await tx.folio.update({
      where: { id: payment.folioId! },
      data: {
        totalPayments: { decrement: amountMajor },
        balance: { increment: amountMajor },
      },
    });
  });
}

async function resolveFolio(
  tenantId: string,
  reservationId: string | null,
  folioId: string | null,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  if (folioId) {
    return client.folio.findFirst({ where: { id: folioId, tenantId } });
  }
  if (!reservationId) return null;

  const existing = await client.folio.findFirst({
    where: { reservationId },
    orderBy: { createdAt: 'asc' },
  });
  if (existing) return existing;

  // Auto-create the folio the first time money arrives.
  return prisma.folio.create({
    data: { reservationId, tenantId, status: 'open' },
  });
}

// ─── Save tokenized card after a successful charge ───

async function maybeSaveCard(
  tenantId: string,
  payment: { guestId: string | null; authorizationCode: string | null },
  txData: PaystackTransaction
): Promise<void> {
  const auth = txData.authorization;
  if (!payment.guestId || !auth?.reusable || !auth.authorization_code) return;

  await prisma.guestPaymentMethod.upsert({
    where: {
      guestId_authorizationCode: {
        guestId: payment.guestId,
        authorizationCode: auth.authorization_code,
      },
    },
    update: {
      cardExpMonth: auth.exp_month,
      cardExpYear: auth.exp_year,
      isActive: true,
    },
    create: {
      tenantId,
      guestId: payment.guestId,
      paystackCustomerCode: txData.customer?.customer_code,
      authorizationCode: auth.authorization_code,
      cardType: auth.card_type || auth.brand,
      cardLast4: auth.last4 ?? '0000',
      cardExpMonth: auth.exp_month,
      cardExpYear: auth.exp_year,
      bank: auth.bank,
      channel: auth.channel,
      reusable: true,
    },
  });
}

function applyTxSuccess(
  payment: { id: string; guestId: string | null; authorizationCode: string | null },
  txData: PaystackTransaction
) {
  return prisma.payment.update({
    where: { id: payment.id },
    data: {
      status: 'success',
      paystackId: BigInt(txData.id),
      authorizationCode: txData.authorization?.authorization_code ?? null,
      cardLast4: txData.authorization?.last4 ?? null,
      cardBrand: txData.authorization?.brand ?? null,
      channel: txData.channel ?? 'card',
      feeMinor: txData.fees ?? 0,
      failureReason: null,
    },
  });
}

// [P0] Tenant-safe idempotency (handoff §8.2): the key is scoped by tenant and
// paired with a canonical fingerprint of the request payload. Same key + same
// fingerprint replays the original result; same key + different fingerprint is
// a 409; the same key in another tenant is invisible. Legacy rows with a NULL
// fingerprint replay as same-payload (pre-migration behavior preserved).
export function canonicalFingerprint(kind: string, payload: Record<string, unknown>): string {
  const stable = Object.keys(payload)
    .filter((k) => payload[k] !== undefined)
    .sort()
    .reduce<Record<string, unknown>>((acc, k) => {
      acc[k] = payload[k] ?? null;
      return acc;
    }, {});
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ kind, ...stable }))
    .digest('hex');
}

export async function claimIdempotentPayment(
  tenantId: string,
  idempotencyKey: string,
  fingerprint: string
): Promise<{ existing: any | null }> {
  const existing = await prisma.payment.findFirst({ where: { tenantId, idempotencyKey } });
  if (
    existing &&
    existing.idempotencyFingerprint &&
    existing.idempotencyFingerprint !== fingerprint
  ) {
    throw new AppError(
      409,
      'Idempotency key was already used with a different payload',
      'IDEMPOTENCY_CONFLICT'
    );
  }
  return { existing };
}

// ─── Initialize (hosted checkout) ───

export async function initializePayment(
  tenantId: string,
  userId: string,
  input: z.infer<typeof initializePaymentSchema>
) {
  if (await isDemoTenantId(tenantId))
    throw new AppError(403, 'Payments are disabled in demo mode', 'PAYMENTS_DEMO_BLOCKED');
  if (input.reservationId) {
    const res = await prisma.reservation.findFirst({
      where: { id: input.reservationId, tenantId },
    });
    if (!res) throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
  }
  if (input.guestId) {
    const guest = await prisma.guest.findFirst({ where: { id: input.guestId, tenantId } });
    if (!guest) throw new AppError(404, 'Guest not found', 'NOT_FOUND');
  }

  const fingerprint = canonicalFingerprint('init', {
    amountMinor: input.amountMinor,
    currency: env.PAYSTACK_CURRENCY,
    reservationId: input.reservationId ?? null,
    folioId: input.folioId ?? null,
    guestId: input.guestId ?? null,
    type: input.type,
    email: input.email,
  });
  const { existing } = await claimIdempotentPayment(tenantId, input.idempotencyKey, fingerprint);
  if (existing) {
    return {
      reference: existing.reference,
      authorizationUrl: (existing.metadata as { authorizationUrl?: string } | null)
        ?.authorizationUrl,
    };
  }

  const reference = newReference();
  const callbackUrl = `${env.WEB_URL.replace(/\/$/, '')}/app/billing/payments?verified=1`;

  const checkout = await initializeTransaction({
    email: input.email,
    amountMinor: input.amountMinor,
    currency: env.PAYSTACK_CURRENCY,
    reference,
    callbackUrl,
    metadata: { tenantId, type: input.type, ...input.metadata },
  });

  await prisma.payment.create({
    data: {
      tenantId,
      propertyId: null,
      reservationId: input.reservationId ?? null,
      guestId: input.guestId ?? null,
      folioId: input.folioId ?? null,
      reference,
      amountMinor: input.amountMinor,
      currency: env.PAYSTACK_CURRENCY,
      type: input.type,
      status: 'pending',
      idempotencyKey: input.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      createdById: userId,
      metadata: { authorizationUrl: checkout.authorization_url, ...input.metadata },
    },
  });

  return { reference, authorizationUrl: checkout.authorization_url };
}

// ─── Verify (called from callback + webhook path) ───

export async function verifyPaymentByReference(tenantId: string, reference: string) {
  const payment = await prisma.payment.findFirst({ where: { reference, tenantId } });
  if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND');
  if (payment.status === 'success' && payment.postedToFolio) return payment;

  const txData = await verifyTransaction(reference);

  if (txData.status === 'success' && txData.amount === payment.amountMinor) {
    const updated = await applyTxSuccess(payment, txData);
    await maybeSaveCard(tenantId, updated, txData);
    await postPaymentToFolio(payment.id);
    return prisma.payment.findUnique({ where: { id: payment.id } });
  }

  if (txData.status === 'failed') {
    void fireTrigger(tenantId, 'payment.failed', {
      paymentId: payment.id,
      reference: payment.reference,
      amountMinor: payment.amountMinor,
      reservationId: payment.reservationId,
      failureReason: txData.gateway_response ?? txData.message ?? 'verification failed',
    }).catch(() => undefined);
  }
  return prisma.payment.update({
    where: { id: payment.id },
    data: {
      status: txData.status === 'failed' ? 'failed' : 'pending',
      failureReason: txData.gateway_response ?? txData.message ?? 'verification failed',
    },
  });
}

// ─── Charge a saved card (guest not present) ───

export async function chargeSavedCard(
  tenantId: string,
  userId: string,
  input: z.infer<typeof chargeSavedCardSchema>
) {
  const method = await prisma.guestPaymentMethod.findFirst({
    where: { id: input.paymentMethodId, tenantId, isActive: true },
    include: { guest: true },
  });
  if (!method) throw new AppError(404, 'Saved card not found', 'NOT_FOUND');
  if (!method.reusable) {
    throw new AppError(409, 'This card is not reusable (one-time token)', 'CARD_NOT_REUSABLE');
  }

  const fingerprint = canonicalFingerprint('charge', {
    amountMinor: input.amountMinor,
    currency: env.PAYSTACK_CURRENCY,
    reservationId: input.reservationId ?? null,
    folioId: input.folioId ?? null,
    paymentMethodId: input.paymentMethodId,
    type: input.type,
  });
  const { existing } = await claimIdempotentPayment(tenantId, input.idempotencyKey, fingerprint);
  if (existing) return existing;

  const reference = newReference();
  const payment = await prisma.payment.create({
    data: {
      tenantId,
      reservationId: input.reservationId ?? null,
      folioId: input.folioId ?? null,
      guestId: method.guestId,
      reference,
      amountMinor: input.amountMinor,
      currency: env.PAYSTACK_CURRENCY,
      type: input.type,
      status: 'pending',
      idempotencyKey: input.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      createdById: userId,
    },
  });

  try {
    const txData = await chargeAuthorization({
      authorizationCode: method.authorizationCode,
      email: method.guest.email ?? `guest-${method.guestId}@vimad.local`,
      amountMinor: input.amountMinor,
      currency: env.PAYSTACK_CURRENCY,
      reference,
      metadata: { tenantId, type: input.type, paymentMethodId: method.id },
    });

    if (txData.status !== 'success') throw new Error(txData.gateway_response ?? 'charge failed');

    const updated = await applyTxSuccess(payment, txData);
    await postPaymentToFolio(payment.id);
    return updated;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void fireTrigger(tenantId, 'payment.failed', {
      paymentId: payment.id,
      reference: payment.reference,
      amountMinor: payment.amountMinor,
      reservationId: payment.reservationId,
      failureReason: message.slice(0, 500),
    }).catch(() => undefined);
    return prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'failed', failureReason: message.slice(0, 500) },
    });
  }
}

// ─── Refund (durable state machine — handoff §8.9) ───

// The ONLY writer that moves refundedMinor for staff-initiated refunds.
// Compare-and-set on the outstanding amount; folio reversal strictly after
// the durable claim; the merchant reference anchors provider idempotency.
export async function settleRefund(
  tenantId: string,
  refundId: string
): Promise<'settled' | 'already' | 'attention'> {
  const outcome = await prisma.$transaction(async (tx) => {
    const refund = await tx.paymentRefund.findFirst({ where: { id: refundId, tenantId } });
    if (!refund) throw new AppError(404, 'Refund not found', 'NOT_FOUND');
    if (refund.status === 'processed') return { kind: 'already' as const, refund };
    const payment = await tx.payment.findFirst({ where: { id: refund.paymentId, tenantId } });
    if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND');

    // Atomic outstanding guard: refundedMinor can only advance by this refund once.
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, refundedMinor: { lte: payment.amountMinor - refund.amountMinor } },
      data: { refundedMinor: { increment: refund.amountMinor } },
    });
    if (claimed.count === 0) {
      await tx.paymentRefund.update({
        where: { id: refund.id },
        data: {
          status: 'needs_attention',
          failureReason: 'outstanding guard rejected the refund progression (race or over-refund)',
        },
      });
      return { kind: 'attention' as const, refund };
    }
    const fresh = (await tx.payment.findUnique({ where: { id: payment.id } }))!;
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: fresh.refundedMinor >= payment.amountMinor ? 'refunded' : 'partially_refunded',
      },
    });
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'processed', processedAt: new Date() },
    });
    return { kind: 'settled' as const, refund, payment };
  });

  if (outcome.kind === 'settled' && outcome.payment) {
    // Folio reversal AFTER the durable claim; folioPostedAt only on success, so
    // a crash leaves a recon-visible "processed / folio unposted" row.
    try {
      await postRefundToFolio(outcome.payment.id, outcome.refund.amountMinor);
      await prisma.paymentRefund.updateMany({
        where: { id: outcome.refund.id, folioPostedAt: null },
        data: { folioPostedAt: new Date() },
      });
      // Preserve the transaction-sheet metadata the UI already reads.
      await prisma.payment.update({
        where: { id: outcome.payment.id },
        data: {
          metadata: {
            ...(outcome.payment.metadata as object),
            lastRefund: {
              refundId: outcome.refund.providerRefundId,
              amountMinor: outcome.refund.amountMinor,
              by: outcome.refund.requestedById,
              at: new Date().toISOString(),
              reason: outcome.refund.reason,
            },
          } as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      await prisma.paymentRefund.update({
        where: { id: outcome.refund.id },
        data: { status: 'needs_attention', failureReason: `folio reversal failed: ${message}` },
      });
      return 'attention';
    }
  }

  // Crash-recovery: processed but the folio never got its reversal.
  if (outcome.kind === 'already' && !outcome.refund.folioPostedAt) {
    const payment = await prisma.payment.findFirst({
      where: { id: outcome.refund.paymentId, tenantId },
    });
    if (payment) {
      try {
        await postRefundToFolio(payment.id, outcome.refund.amountMinor);
        await prisma.paymentRefund.updateMany({
          where: { id: outcome.refund.id, folioPostedAt: null },
          data: { folioPostedAt: new Date() },
        });
      } catch {
        return 'attention';
      }
    }
  }

  return outcome.kind;
}

export async function refundPayment(
  tenantId: string,
  userId: string,
  paymentId: string,
  input: z.infer<typeof refundPaymentSchema>
) {
  const payment = await prisma.payment.findFirst({ where: { id: paymentId, tenantId } });
  if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND');
  if (payment.status !== 'success' && payment.status !== 'partially_refunded') {
    throw new AppError(409, `Cannot refund a payment with status "${payment.status}"`, 'CONFLICT');
  }
  if (!payment.paystackId) {
    throw new AppError(409, 'Payment has no Paystack transaction id', 'NOT_REFUNDABLE');
  }

  const outstanding = payment.amountMinor - payment.refundedMinor;
  const refundMinor = input.amountMinor ?? outstanding;
  if (refundMinor > outstanding) {
    throw new AppError(
      400,
      `Refund exceeds outstanding amount (${outstanding} minor units)`,
      'VALIDATION_ERROR'
    );
  }

  // Idempotent retry: same key returns the existing refund record.
  if (input.idempotencyKey) {
    const existingRefund = await prisma.paymentRefund.findFirst({
      where: { tenantId, idempotencyKey: input.idempotencyKey },
    });
    if (existingRefund) return existingRefund;
  }

  // Durable record first — the merchant reference anchors provider idempotency.
  const reference = newReference('REF');
  const refund = await prisma.paymentRefund.create({
    data: {
      tenantId,
      paymentId: payment.id,
      reference,
      idempotencyKey: input.idempotencyKey ?? null,
      amountMinor: refundMinor,
      currency: payment.currency,
      reason: input.reason ?? null,
      requestedById: userId,
      status: 'requested',
    },
  });

  let provider: Awaited<ReturnType<typeof createRefund>>;
  try {
    provider = await createRefund({
      transactionId: Number(payment.paystackId),
      amountMinor: refundMinor,
      currency: payment.currency,
      reference,
    });
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    await prisma.paymentRefund.update({
      where: { id: refund.id },
      data: {
        status: err instanceof AppError && err.statusCode === 502 ? 'needs_attention' : 'failed',
        failureReason: message,
      },
    });
    throw err;
  }

  await prisma.paymentRefund.update({
    where: { id: refund.id },
    data: { providerRefundId: provider.id, status: 'pending' },
  });
  // 'processed' is owned EXCLUSIVELY by settleRefund — pre-setting it here
  // short-circuits the refundedMinor claim (the p77 S1/S4 lesson).

  // Settle immediately when the provider already processed; otherwise the
  // refund.processed webhook (worker delta) and the recon retry converge —
  // both are claim-guarded, so no double reversal is possible.
  if (provider.status === 'processed' || provider.status === 'success') {
    await settleRefund(tenantId, refund.id);
  }

  return prisma.paymentRefund.findFirst({ where: { id: refund.id } });
}

// ─── VCC capture (OTA virtual card — funds arrive from the OTA) ───

export async function recordVccCharge(
  tenantId: string,
  userId: string,
  input: z.infer<typeof vccChargeSchema>
) {
  const fingerprint = canonicalFingerprint('vcc', {
    amountMinor: input.amountMinor,
    currency: input.currency,
    reservationId: input.reservationId ?? null,
    folioId: input.folioId ?? null,
    ota: input.ota,
    cardLast4: input.cardLast4,
  });
  const { existing } = await claimIdempotentPayment(tenantId, input.idempotencyKey, fingerprint);
  if (existing) return existing;

  const reference = newReference('VCC');

  const payment = await prisma.payment.create({
    data: {
      tenantId,
      reservationId: input.reservationId ?? null,
      folioId: input.folioId ?? null,
      reference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      type: 'vcc_charge',
      status: 'success',
      channel: 'vcc',
      cardLast4: input.cardLast4,
      cardBrand: `${input.ota.toUpperCase()} VCC`,
      idempotencyKey: input.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      createdById: userId,
      metadata: {
        ota: input.ota,
        expMonth: input.expMonth,
        expYear: input.expYear,
        note: input.note,
      },
    },
  });

  await postPaymentToFolio(payment.id);
  return payment;
}

// ─── Queries ───

export async function listPayments(
  tenantId: string,
  query: z.infer<typeof listPaymentsQuerySchema>
) {
  const { page, pageSize } = query as PaginationInput;
  const where: Prisma.PaymentWhereInput = {
    tenantId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.type ? { type: query.type } : {}),
    ...(query.guestId ? { guestId: query.guestId } : {}),
    ...(query.reservationId ? { reservationId: query.reservationId } : {}),
    ...(query.dateFrom || query.dateTo
      ? {
          createdAt: {
            ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
            ...(query.dateTo ? { lte: new Date(query.dateTo + 'T23:59:59') } : {}),
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            { reference: { contains: query.search, mode: 'insensitive' } },
            { cardLast4: { contains: query.search } },
            { guest: { firstName: { contains: query.search, mode: 'insensitive' } } },
            { guest: { lastName: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      include: {
        guest: { select: { id: true, firstName: true, lastName: true } },
        reservation: { select: { id: true, confirmationNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
      ...skipTake({ page, pageSize }),
    }),
  ]);

  // Summary strip for the page header
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [collectedToday, refundedTotal, pendingCount] = await Promise.all([
    prisma.payment.aggregate({
      where: { tenantId, status: 'success', type: { not: 'refund' }, createdAt: { gte: dayAgo } },
      _sum: { amountMinor: true },
    }),
    prisma.payment.aggregate({
      where: { tenantId, refundedMinor: { gt: 0 } },
      _sum: { refundedMinor: true },
    }),
    prisma.payment.count({ where: { tenantId, status: 'pending' } }),
  ]);

  return {
    ...paginate(items, total, { page, pageSize }),
    summary: {
      collectedTodayMinor: collectedToday._sum.amountMinor ?? 0,
      refundedTotalMinor: refundedTotal._sum.refundedMinor ?? 0,
      pendingCount,
    },
  };
}

export async function listGuestPaymentMethods(tenantId: string, guestId: string) {
  const guest = await prisma.guest.findFirst({ where: { id: guestId, tenantId } });
  if (!guest) throw new AppError(404, 'Guest not found', 'NOT_FOUND');
  return prisma.guestPaymentMethod.findMany({
    where: { tenantId, guestId, isActive: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });
}

export async function deactivatePaymentMethod(tenantId: string, methodId: string) {
  const method = await prisma.guestPaymentMethod.findFirst({ where: { id: methodId, tenantId } });
  if (!method) throw new AppError(404, 'Saved card not found', 'NOT_FOUND');
  return prisma.guestPaymentMethod.update({
    where: { id: methodId },
    data: { isActive: false },
  });
}

/* ─── F9-01: the tender chokepoint ───
 * Every non-gateway tender (cash/card/bank_transfer/check/voucher) and desk
 * refund posts to the folio EXACTLY here: a Payment row plus the single
 * posting path (postPaymentToFolio). No caller writes folio payment items
 * directly anymore. amountMinor is integer minor units end to end; the only
 * major-unit values live in the Decimal ledger columns. */
export const DESK_TENDERS = ['cash', 'card', 'bank_transfer', 'check', 'voucher', 'refund'] as const;
export type DeskTender = (typeof DESK_TENDERS)[number];

export async function postTenderToFolio(
  tenantId: string,
  opts: {
    folioId: string;
    tender: DeskTender;
    amountMinor: number;
    description: string;
    reference?: string;
    reservationId?: string | null;
    // Compose into a caller's transaction (payment-proof verify, vouchers).
    client?: Prisma.TransactionClient;
  }
): Promise<{ paymentId: string }> {
  if (!Number.isInteger(opts.amountMinor) || opts.amountMinor <= 0) {
    throw new AppError(400, 'amountMinor must be a positive integer', 'VALIDATION_ERROR');
  }
  const run = async (tx: Prisma.TransactionClient): Promise<string> => {
    const folio = await tx.folio.findFirst({ where: { id: opts.folioId, tenantId } });
    if (!folio) throw new AppError(404, 'Folio not found', 'NOT_FOUND');
    if (folio.status !== 'open') {
      throw new AppError(409, 'Cannot post payments to a closed folio', 'CONFLICT');
    }

    // The Payment.reference is OUR internal unique; a payer reference (EFT
    // ref, voucher code) is metadata — payer strings are not globally unique.
    const reference = `TND-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const payment = await tx.payment.create({
      data: {
        tenantId,
        folioId: folio.id,
        reservationId: opts.reservationId ?? folio.reservationId,
        reference,
        amountMinor: opts.amountMinor,
        currency: 'ZAR',
        type: opts.tender,
        status: 'success',
        postedToFolio: false,
        metadata: {
          source: 'desk_tender',
          description: opts.description,
          ...(opts.reference ? { payerReference: opts.reference } : {}),
        },
      } as never,
    });

    if (opts.tender === 'refund') {
      // Mirror postRefundToFolio's sign convention: negative item, balance up.
      const amountMajor = new Prisma.Decimal(minorToMajor(opts.amountMinor));
      await tx.folioItem.create({
        data: {
          consumedAt: new Date(),
          folioId: folio.id,
          type: 'refund',
          description: opts.description,
          amount: amountMajor.negated(),
          quantity: 1,
        },
      });
      await tx.folio.update({
        where: { id: folio.id },
        data: {
          totalPayments: { decrement: amountMajor },
          balance: { increment: amountMajor },
        },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: { postedToFolio: true, postedAt: new Date() },
      });
    } else {
      await postPaymentToFolio(payment.id, tx);
    }
    return payment.id;
  };
  if (opts.client) return { paymentId: await run(opts.client) };
  return { paymentId: await prisma.$transaction(run) };
}
