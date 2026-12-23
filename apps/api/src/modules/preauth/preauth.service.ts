/* apps/api/src/modules/preauth/preauth.service.ts — preauthorization holds.
 * Paystack's honest preauth pattern: the hold charge authorizes the card
 * (reusable authorization_code), capture charges that authorization later
 * (possibly a different amount), void refunds the authorization charge.
 * Claim-style settles are idempotent — the suite drives them without the
 * network; live gateway legs are key-gated like the rest of payments. */
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import {
  newReference,
  chargeAuthorization,
  createRefund,
  initializeTransaction,
  verifyTransaction,
} from '../../common/paystack.js';
import { env } from '../../common/env.js';

const toMajor = (minor: number) => Math.round(minor) / 100;

async function auditPreauth(
  tenantId: string,
  propertyId: string,
  action: 'preauth_capture' | 'preauth_void',
  holdId: string,
  metadata: Record<string, unknown>
) {
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: null,
      action,
      entity: 'preauth',
      entityId: holdId,
      propertyId,
      metadata: metadata as Prisma.InputJsonObject,
      ipAddress: '0.0.0.0',
    },
  });
}

export async function createHold(
  tenantId: string,
  input: {
    propertyId: string;
    reservationId: string;
    email: string;
    amountMinor: number;
    currency?: string;
  }
) {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new AppError(400, 'amountMinor must be a positive integer', 'VALIDATION_ERROR');
  }
  const reservation = await prisma.reservation.findFirst({
    where: { id: input.reservationId, tenantId },
    select: { id: true, propertyId: true },
  });
  if (!reservation) throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
  // F7-03 G3 (SECURITY/MONEY): the caller's propertyId must BE the
  // reservation's property — never trust a caller-supplied property scope.
  if (reservation.propertyId !== input.propertyId) {
    throw new AppError(403, 'propertyId does not match the reservation property', 'PROPERTY_MISMATCH');
  }

  return prisma.preauth.create({
    data: {
      tenantId,
      propertyId: input.propertyId,
      reservationId: reservation.id,
      email: input.email,
      amountMinor: input.amountMinor,
      currency: input.currency ?? 'ZAR',
      status: 'open',
      reference: newReference('PAH'),
    },
  });
}

/* Begin the hold charge on Paystack's hosted page (live leg — the guest
 * authorizes the card once; the reusable authorization_code comes back in
 * the verification and attaches via attachAuthorization). */

/* Public verify for the hosted hold charge's return (the guest's browser
 * hits this after Paystack redirects). Idempotent — a repeated verify
 * returns the already-attached hold. */
export async function verifyHoldByReference(reference: string) {
  const hold = await prisma.preauth.findFirst({ where: { reference } });
  if (!hold) throw new AppError(404, 'Preauth not found', 'NOT_FOUND');
  if (hold.authorizationCode) return hold;
  const txData = await verifyTransaction(reference);
  if (txData.status === 'success' && txData.amount === hold.amountMinor) {
    const code = txData.authorization?.authorization_code;
    if (!code) {
      throw new AppError(409, 'Gateway returned no reusable authorization', 'NO_AUTHORIZATION');
    }
    return attachAuthorization(hold.id, code, txData.id);
  }
  throw new AppError(
    409,
    txData.gateway_response ?? 'Hold charge not successful',
    'HOLD_NOT_SUCCESSFUL'
  );
}
export async function beginHold(preauthId: string) {
  const hold = await prisma.preauth.findUnique({ where: { id: preauthId } });
  if (!hold) throw new AppError(404, 'Preauth not found', 'NOT_FOUND');
  if (hold.status !== 'open' || hold.authorizationCode) {
    throw new AppError(409, `Hold is ${hold.status}`, 'CONFLICT');
  }
  const checkout = await initializeTransaction({
    email: hold.email,
    amountMinor: hold.amountMinor,
    currency: hold.currency,
    reference: hold.reference,
    callbackUrl: `${env.WEB_URL.replace(/\/$/, '')}/preauth/confirmed`,
    metadata: { tenantId: hold.tenantId, preauthId: hold.id, kind: 'preauth' },
  });
  return { reference: hold.reference, authorizationUrl: checkout.authorization_url };
}

/* Called from the hold-charge verification (live wiring) once the gateway
 * confirms the authorization. */
export async function attachAuthorization(
  preauthId: string,
  authorizationCode: string,
  authorizationTransactionId: number
) {
  return prisma.preauth.update({
    where: { id: preauthId },
    data: { authorizationCode, authorizationTransactionId: BigInt(authorizationTransactionId) },
  });
}

async function getHold(tenantId: string, id: string) {
  const hold = await prisma.preauth.findFirst({ where: { id, tenantId } });
  if (!hold) throw new AppError(404, 'Preauth not found', 'NOT_FOUND');
  return hold;
}

async function recomputeFolio(folioId: string) {
  const agg = await prisma.folioItem.aggregate({ where: { folioId }, _sum: { amount: true } });
  await prisma.folio.update({
    where: { id: folioId },
    data: { totalCharges: agg._sum.amount ?? 0 },
  });
}

/* The single capture settle: claim once, post the folio capture, recompute.
 * Idempotent — repeated calls return the captured hold unchanged. */
export async function claimCaptured(
  preauthId: string,
  captureTransactionId?: number,
  opts?: { amountMinor?: number; folioId?: string; reason?: string }
) {
  const hold = await prisma.preauth.findUnique({ where: { id: preauthId } });
  if (!hold) throw new AppError(404, 'Preauth not found', 'NOT_FOUND');
  if (hold.status === 'captured') return hold;
  if (hold.status !== 'open') throw new AppError(409, `Hold is ${hold.status}`, 'CONFLICT');

  // Bounded capture: partial amounts up to the remaining hold are allowed.
  const remaining = hold.amountMinor - hold.capturedMinor;
  const amountMinor = opts?.amountMinor ?? remaining;
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError(400, 'amountMinor must be a positive integer', 'VALIDATION_ERROR');
  }
  if (amountMinor > remaining) {
    throw new AppError(409, `Capture ${amountMinor} exceeds the remaining hold (${remaining})`, 'CAPTURE_EXCEEDS_HOLD');
  }

  // Explicit folio (validated tenant + reservation), defaulting to the
  // reservation's first folio for back-compat.
  const folio = opts?.folioId
    ? await prisma.folio.findFirst({
        where: { id: opts.folioId, tenantId: hold.tenantId, reservationId: hold.reservationId },
      })
    : await prisma.folio.findFirst({ where: { reservationId: hold.reservationId } });
  if (!folio) throw new AppError(404, 'Reservation has no folio', 'NOT_FOUND');

  const fullyCaptured = amountMinor === remaining;
  const claim = await prisma.preauth.updateMany({
    where: { id: hold.id, status: 'open' },
    data: {
      capturedMinor: { increment: amountMinor },
      ...(fullyCaptured ? { status: 'captured', capturedAt: new Date() } : {}),
      ...(captureTransactionId ? { captureReference: String(captureTransactionId) } : {}),
    } as never,
  });
  if (claim.count > 0) {
    await prisma.folioItem.create({
      data: {
        folioId: folio.id,
        type: 'preauth_capture',
        description: `Card capture (hold ${hold.reference})${opts?.reason ? ` — ${opts.reason}` : ''}`,
        amount: new Prisma.Decimal(toMajor(amountMinor).toFixed(2)),
        consumedAt: new Date(),
      },
    });
    await recomputeFolio(folio.id);
    await auditPreauth(hold.tenantId, hold.propertyId, 'preauth_capture', hold.id, {
      reference: hold.reference,
      amountMinor,
      reason: opts?.reason ?? null,
      folioId: folio.id,
      fullyCaptured,
    });
  }
  return prisma.preauth.findUnique({ where: { id: hold.id } });
}

/* Full capture: gateway charge of the stored authorization, then claim.
 * Gateway leg is live-key-gated; the suite stubs the module boundary. */
export async function capture(
  tenantId: string,
  id: string,
  opts?: { amountMinor?: number; folioId?: string; reason?: string }
) {
  const hold = await getHold(tenantId, id);
  if (hold.status !== 'open') throw new AppError(409, `Hold is ${hold.status}`, 'CONFLICT');
  if (!hold.authorizationCode) {
    throw new AppError(409, 'Hold has no card authorization yet', 'HOLD_NOT_AUTHORIZED');
  }
  const remaining = hold.amountMinor - hold.capturedMinor;
  const amountMinor = opts?.amountMinor ?? remaining;
  if (amountMinor > remaining) {
    throw new AppError(409, `Capture ${amountMinor} exceeds the remaining hold (${remaining})`, 'CAPTURE_EXCEEDS_HOLD');
  }
  const captureReference = newReference('PAC');
  const tx = await chargeAuthorization({
    authorizationCode: hold.authorizationCode,
    email: hold.email,
    amountMinor,
    currency: hold.currency,
    reference: captureReference,
  });
  if (tx.status !== 'success') {
    throw new AppError(502, tx.gateway_response ?? 'Capture failed', 'CAPTURE_FAILED');
  }
  return claimCaptured(hold.id, tx.id, opts);
}

/* Void: refund the authorization charge, then claim voided. */
export async function claimVoided(preauthId: string, reason?: string) {
  const hold = await prisma.preauth.findUnique({ where: { id: preauthId } });
  if (!hold) throw new AppError(404, 'Preauth not found', 'NOT_FOUND');
  if (hold.status !== 'open') return hold;
  await prisma.preauth.updateMany({
    where: { id: hold.id, status: 'open' },
    data: { status: 'voided', voidedAt: new Date() },
  });
  await auditPreauth(hold.tenantId, hold.propertyId, 'preauth_void', hold.id, {
    reference: hold.reference,
    capturedMinor: hold.capturedMinor,
    reason: reason ?? null,
  });
  return prisma.preauth.findUnique({ where: { id: hold.id } });
}

export async function voidHold(tenantId: string, id: string, reason?: string) {
  const hold = await getHold(tenantId, id);
  if (hold.status !== 'open') throw new AppError(409, `Hold is ${hold.status}`, 'CONFLICT');
  if (!hold.authorizationTransactionId) {
    throw new AppError(409, 'Nothing authorized to refund', 'NOT_VOIDABLE');
  }
  await createRefund({ transactionId: Number(hold.authorizationTransactionId) });
  return claimVoided(hold.id, reason);
}

export async function listHolds(tenantId: string, reservationId?: string) {
  return prisma.preauth.findMany({
    where: { tenantId, ...(reservationId ? { reservationId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}
