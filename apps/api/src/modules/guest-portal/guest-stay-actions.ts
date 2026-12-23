/* apps/api/src/modules/guest-portal/guest-stay-actions.ts — F7-03
 * Token-is-capability guest actions: proof-of-payment upload (G1), the stay's
 * preauth holds projection (G3), and scoped ReservationDocument signing (G5).
 * Every route resolves the portal token first — the token IS the capability
 * (F8-01 pattern); no Bearer auth exists here. */
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { putFile } from '../../common/storage.js';
import { resolveToken } from './guest-portal.service.js';

async function auditStayAction(
  tenantId: string,
  propertyId: string,
  action: string,
  entity: string,
  entityId: string,
  metadata: Record<string, unknown>
) {
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: null,
      action,
      entity,
      entityId,
      propertyId,
      metadata: metadata as Prisma.InputJsonObject,
      ipAddress: '0.0.0.0',
    },
  });
}

/* G1 — guest proof-of-payment upload. The file lands in storage, the row in
 * PaymentProof where the STAFF inbox (GET /v1/payment-proofs) already reads.
 * Double-submit safe via the global Idempotency-Key middleware plus this
 * natural unique guard: one pending proof per (reservation, reference). */
export async function uploadPaymentProof(
  token: string,
  input: { contentBase64: string; fileName?: string; amount: number; reference?: string }
) {
  const reservation = await resolveToken(token);
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, 'Amount must be positive', 'VALIDATION_ERROR');
  }
  const buf = Buffer.from(String(input.contentBase64), 'base64');
  if (!buf.length || buf.length > 5 * 1024 * 1024) {
    throw new AppError(400, 'File must be non-empty and under 5MB', 'VALIDATION_ERROR');
  }
  if (input.reference) {
    const dup = await prisma.paymentProof.findFirst({
      where: { reservationId: reservation.id, reference: input.reference, status: 'pending' },
    });
    if (dup) {
      // Replay of the same logical upload returns the existing proof.
      return {
        id: dup.id,
        reservationId: dup.reservationId,
        amount: Number(dup.amount),
        currency: dup.currency,
        reference: dup.reference,
        status: dup.status,
        createdAt: dup.createdAt,
      };
    }
  }
  const safeName = String(input.fileName ?? 'proof.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = safeName.split('.').pop()?.toLowerCase() ?? 'pdf';
  const key = `payment-proofs/${reservation.id}/${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
  await putFile(key, buf, 'application/octet-stream');
  const proof = await prisma.paymentProof.create({
    data: {
      tenantId: reservation.tenantId,
      reservationId: reservation.id,
      amount,
      reference: input.reference ?? null,
      note: `Guest upload${input.reference ? ` — ${input.reference}` : ''}`,
      fileId: key,
      createdById: null,
      status: 'pending',
    },
  });
  return {
    id: proof.id,
    reservationId: proof.reservationId,
    amount: Number(proof.amount),
    currency: proof.currency,
    reference: proof.reference,
    status: proof.status,
    createdAt: proof.createdAt,
  };
}

/* G3 — guest-token projection of the stay's preauth holds. */
export async function listStayHolds(token: string) {
  const reservation = await resolveToken(token);
  const holds = await prisma.preauth.findMany({
    where: { tenantId: reservation.tenantId, reservationId: reservation.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return holds.map((h) => ({
    id: h.id,
    reference: h.reference,
    amountMinor: h.amountMinor,
    capturedMinor: h.capturedMinor,
    status: h.status,
    currency: h.currency,
    createdAt: h.createdAt,
  }));
}

/* G5 — sign a SPECIFIC ReservationDocument for this stay. The signed copy is
 * stored against the document (signedKey), the status flips, and a document
 * audit event is written. */
export async function signDocument(
  token: string,
  documentId: string,
  input: { contentBase64: string }
) {
  const reservation = await resolveToken(token);
  const doc = await prisma.reservationDocument.findFirst({
    where: { id: documentId, tenantId: reservation.tenantId, reservationId: reservation.id },
  });
  if (!doc) throw new AppError(404, 'Document not found for this stay', 'NOT_FOUND');
  const buf = Buffer.from(String(input.contentBase64), 'base64');
  if (!buf.length || buf.length > 5 * 1024 * 1024) {
    throw new AppError(400, 'File must be non-empty and under 5MB', 'VALIDATION_ERROR');
  }
  const key = `documents/${reservation.id}/signed-${Date.now()}-${randomUUID().slice(0, 8)}.pdf`;
  await putFile(key, buf, 'application/octet-stream');
  const updated = await prisma.reservationDocument.update({
    where: { id: doc.id },
    data: { signatureStatus: 'signed', signedAt: new Date(), signedKey: key },
  });
  await auditStayAction(
    reservation.tenantId,
    reservation.propertyId,
    'document_signed',
    'reservation_document',
    doc.id,
    { reservationId: reservation.id, name: doc.name, signedKey: key }
  );
  return {
    id: updated.id,
    signatureStatus: updated.signatureStatus,
    signedAt: updated.signedAt,
  };
}
