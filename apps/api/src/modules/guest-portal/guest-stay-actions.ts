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

/* ─── F7-04 C-3: the ONE phase rule for in-stay request/order creation ───
 * Allowed when deriveStayPhase returns in_house, OR pre_arrival for a
 * concierge pickup-type item (kind concierge + type matching
 * pickup|transfer|airport). departure / cancelled / no_show always reject.
 * Blocked creations throw 409 PHASE_BLOCKED carrying {phase, reason}. */
const PICKUP_TYPE = /pickup|transfer|airport/i;

export async function assertStayRequestsOpen(
  reservation: {
    id: string;
    tenantId: string;
    propertyId: string;
    status: string;
    departureDate: Date;
  },
  input: { kind: string; type?: string | null }
): Promise<void> {
  const { deriveStayPhase, isRoomReady } = await import('./stay-phase.js');
  const propertyRow = await prisma.property.findFirst({
    where: { id: reservation.propertyId },
    select: { currentBusinessDate: true, timezone: true },
  });
  const bridge = await prisma.reservationRoom.findFirst({
    where: { reservationId: reservation.id },
  });
  const bridgeRoom = bridge?.roomId
    ? await prisma.room.findFirst({
        where: { id: bridge.roomId },
        select: { housekeepingStatus: true },
      })
    : null;
  // Readiness also follows an assigned stay's room (fixtures and some flows
  // hold stays without a bridge row).
  let stayRoomStatus: string | undefined;
  if (!bridgeRoom) {
    const stay = await prisma.reservationStay.findFirst({
      where: { reservationId: reservation.id },
      orderBy: { date: 'asc' },
    });
    if (stay) {
      const stayRoom = await prisma.room.findFirst({
        where: { id: stay.roomId },
        select: { housekeepingStatus: true },
      });
      stayRoomStatus = stayRoom?.housekeepingStatus ?? undefined;
    }
  }
  const folio = await prisma.folio.findFirst({
    where: { reservationId: reservation.id },
    select: { balance: true },
  });
  const balanceMinor = Math.round(Number(folio?.balance ?? 0) * 100);
  const businessDate = propertyRow?.currentBusinessDate ?? new Date();
  const { phase } = deriveStayPhase({
    status: reservation.status,
    departureDate: reservation.departureDate,
    roomReady: isRoomReady(bridgeRoom?.housekeepingStatus ?? stayRoomStatus),
    balanceMinor,
    businessDate,
  });

  const isPickup = input.kind === 'concierge' && PICKUP_TYPE.test(String(input.type ?? ''));
  if (phase === 'in_house') return;
  if (phase === 'pre_arrival' && isPickup) return;

  const reason =
    phase === 'pre_arrival'
      ? isPickup
        ? 'Requests open at check-in'
        : 'Requests open at check-in — only arrival pickups can be booked before then'
      : phase === 'departure'
        ? 'Your stay is at departure — contact the front desk for help'
        : `This stay is ${reservation.status} — requests are not available`;
  throw new AppError(409, reason, 'PHASE_BLOCKED', { phase, reason });
}
