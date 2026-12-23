/* apps/api/src/modules/payment-proofs/payment-proofs.service.ts — P44 EFT
 * proof-of-payment: guests EFT and WhatsApp/e-mail proof; staff verify and the
 * payment posts to the folio through the folios chokepoint in the same action. */
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';

// F9-01: minor units cross the API boundary — proofs expose amountMinor.
const toPublic = (p: {
  id: string;
  reservationId: string;
  amount: unknown;
  currency: string;
  reference: string | null;
  note: string | null;
  status: string;
  verifiedAt: Date | null;
  verifiedFolioId: string | null;
  rejectionReason: string | null;
  createdAt: Date;
}) => ({
  id: p.id,
  reservationId: p.reservationId,
  amountMinor: Math.round(Number(p.amount) * 100),
  currency: p.currency,
  reference: p.reference,
  note: p.note,
  status: p.status,
  verifiedAt: p.verifiedAt,
  verifiedFolioId: p.verifiedFolioId,
  rejectionReason: p.rejectionReason,
  createdAt: p.createdAt,
});

export async function create(
  tenantId: string,
  actorId: string,
  input: {
    reservationId: string;
    amount: number;
    reference?: string;
    note?: string;
    fileId?: string;
  }
) {
  const reservation = await prisma.reservation.findFirst({
    where: { id: input.reservationId, tenantId },
  });
  if (!reservation) throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, 'Amount must be positive', 'VALIDATION_ERROR');
  }
  const proof = await prisma.paymentProof.create({
    data: {
      tenantId,
      reservationId: reservation.id,
      amount,
      reference: input.reference ?? null,
      note: input.note ?? null,
      fileId: input.fileId ?? null,
      createdById: actorId,
      status: 'pending',
    },
  });
  return toPublic(proof);
}

export async function list(tenantId: string, q: { reservationId?: string; status?: string }) {
  const rows = await prisma.paymentProof.findMany({
    where: {
      tenantId,
      ...(q.reservationId ? { reservationId: q.reservationId } : {}),
      ...(q.status ? { status: q.status } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map(toPublic);
}

/* Verify: mark the proof verified AND post the payment to the folio through
 * the existing chokepoint — F7-03 G2: both writes happen in ONE transaction
 * (a crash mid-way can no longer double-charge or lose the proof). The
 * status flip uses an atomic predicate, so a concurrent double-submit can
 * verify at most once. */
export async function verify(tenantId: string, actorId: string, id: string, folioId: string) {
  const proof = await prisma.paymentProof.findFirst({ where: { id, tenantId } });
  if (!proof) throw new AppError(404, 'Payment proof not found', 'NOT_FOUND');
  if (proof.status === 'verified') {
    throw new AppError(409, 'Proof already verified', 'ALREADY_VERIFIED');
  }
  if (proof.status === 'rejected') {
    throw new AppError(409, 'Proof was rejected — create a new one', 'REJECTED');
  }
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.paymentProof.updateMany({
      where: { id, tenantId, status: 'pending' },
      data: {
        status: 'verified',
        verifiedById: actorId,
        verifiedAt: new Date(),
        verifiedFolioId: folioId,
      },
    });
    if (claimed.count === 0) {
      throw new AppError(409, 'Proof already verified', 'ALREADY_VERIFIED');
    }
    // F9-01: the approval posts through the Payment chokepoint (EFT is a
    // bank-transfer tender), still inside G2's single transaction.
    const { postTenderToFolio } = await import('../payments/payments.service.js');
    await postTenderToFolio(
      tenantId,
      {
        folioId,
        tender: 'bank_transfer',
        amountMinor: Math.round(Number(proof.amount) * 100),
        description: `EFT payment${proof.reference ? ` — ref ${proof.reference}` : ''} (POP verified)`,
        reference: proof.reference ?? undefined,
        client: tx,
      }
    );
    return toPublic(await tx.paymentProof.findUniqueOrThrow({ where: { id } }));
  });
}

export async function reject(tenantId: string, actorId: string, id: string, reason: string) {
  const proof = await prisma.paymentProof.findFirst({ where: { id, tenantId } });
  if (!proof) throw new AppError(404, 'Payment proof not found', 'NOT_FOUND');
  if (proof.status !== 'pending') {
    throw new AppError(409, `Cannot reject a ${proof.status} proof`, 'CONFLICT');
  }
  const updated = await prisma.paymentProof.update({
    where: { id },
    data: { status: 'rejected', verifiedById: actorId, rejectionReason: reason },
  });
  return toPublic(updated);
}
