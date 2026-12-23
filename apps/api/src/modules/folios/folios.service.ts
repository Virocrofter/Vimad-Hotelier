import { z } from 'zod';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { paginate, paginationSchema, skipTake } from '../../common/pagination.js';

export const folioCreateSchema = z.object({
  reservationId: z.string(),
  type: z.enum(['guest', 'master', 'split']).default('guest'),
  name: z.string().optional(),
});

export const chargeSchema = z.object({
  type: z.enum(['room_charge', 'tax', 'service', 'incidental', 'adjustment', 'penalty']),
  description: z.string().min(1),
  amount: z.coerce
    .number()
    .int('amount must be integer minor units')
    .positive('amount must be positive'),
  quantity: z.number().int().min(1).default(1),
  postedAt: z.coerce.date().optional(),
});

export const paymentSchema = z.object({
  type: z.enum(['cash', 'card', 'bank_transfer', 'check', 'voucher', 'refund']),
  description: z.string().optional(),
  amount: z.coerce
    .number()
    .int('amount must be integer minor units')
    .positive('amount must be positive'),
  reference: z.string().optional(),
  processedAt: z.coerce.date().optional(),
});

export type FolioCreateInput = z.infer<typeof folioCreateSchema>;

// F9-01: minor units cross the API boundary; major Decimals stay in the
// ledger. Folio rows and their item lines expose amountMinor fields only.
function toFolioPublic(folio: any) {
  if (!folio) return folio;
  const { balance, totalCharges, totalPayments, items, ...rest } = folio;
  void balance;
  void totalCharges;
  void totalPayments;
  return {
    ...rest,
    balanceMinor: Math.round(Number(folio.balance ?? 0) * 100),
    totalChargesMinor: Math.round(Number(folio.totalCharges ?? 0) * 100),
    totalPaymentsMinor: Math.round(Number(folio.totalPayments ?? 0) * 100),
    items: Array.isArray(items)
      ? items.map((i: any) => {
          const { amount, ...irest } = i;
          void amount;
          return { ...irest, amountMinor: Math.round(Number(i.amount ?? 0) * 100) };
        })
      : items,
  };
}

export async function listFolios(
  tenantId: string,
  query: { page: number; pageSize: number; reservationId?: string; status?: string },
  propertyIds?: string[]
) {
  const pagination = paginationSchema.parse(query);
  const where: Record<string, unknown> = { tenantId };

  if (propertyIds?.length) where.reservation = { is: { propertyId: { in: propertyIds } } };

  if (query.reservationId) where.reservationId = query.reservationId;
  if (query.status) where.status = query.status;

  const [total, items] = await Promise.all([
    prisma.folio.count({ where }),
    prisma.folio.findMany({
      where,
      include: {
        reservation: {
          select: {
            id: true,
            confirmationNumber: true,
            guest: { select: { firstName: true, lastName: true } },
          },
        },
        items: { orderBy: { postedAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
      ...skipTake(pagination),
    }),
  ]);

  return paginate(items.map(toFolioPublic), total, pagination);
}

export async function getFolio(
  tenantId: string,
  id: string,
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const folio = await client.folio.findFirst({
    where: { id, tenantId },
    include: {
      reservation: {
        include: {
          guest: true,
          property: { select: { id: true, name: true } },
          stays: { include: { room: true } },
        },
      },
      items: { orderBy: { postedAt: 'desc' } },
    },
  });
  if (!folio) {
    throw new AppError(404, 'Folio not found', 'NOT_FOUND');
  }
  return toFolioPublic(folio);
}

export async function createFolio(tenantId: string, input: FolioCreateInput) {
  const reservation = await prisma.reservation.findFirst({
    where: { id: input.reservationId, tenantId },
  });
  if (!reservation) {
    throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
  }

  const _existing = await prisma.folio.findFirst({
    where: { reservationId: input.reservationId },
    orderBy: { createdAt: 'asc' },
  });
  void _existing; // master = first-created folio; additional bills allowed since P24.

  return prisma.folio.create({
    data: {
      tenantId,
      reservationId: input.reservationId,
      totalCharges: 0,
      totalPayments: 0,
      balance: 0,
    },
  });
}

export async function postCharge(
  tenantId: string,
  folioId: string,
  input: z.infer<typeof chargeSchema>,
  // 9A: the till guest-card composes the charge into its close transaction
  // (interactive clients have no nested $transaction — ops run on them).
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const folio = await getFolio(tenantId, folioId, client);

  if (folio.status !== 'open') {
    throw new AppError(409, 'Cannot post charges to a closed folio', 'CONFLICT');
  }

  // F9-01: chargeSchema.amount is INTEGER MINOR UNITS (p88). Convert once,
  // here, at the Decimal ledger boundary.
  const amountMinor = input.amount * input.quantity;
  const amount = amountMinor / 100;

  // P43 TOMSA: 1% levy auto-appended to accommodation charges when the
  // property opts in (a levy, not a tax - no VAT interaction).
  let levyMinor = 0;
  if (input.type === 'room_charge' && folio.reservationId) {
    const stayProp = await client.reservation.findFirst({
      where: { id: folio.reservationId },
      select: { propertyId: true },
    });
    const prop = stayProp
      ? await client.property.findFirst({
          where: { id: stayProp.propertyId },
          select: { tomsaLevyEnabled: true, tomsaLevyPct: true },
        })
      : null;
    const pct = prop?.tomsaLevyPct ? Number(prop.tomsaLevyPct) : 1;
    if (prop?.tomsaLevyEnabled) levyMinor = Math.round(amountMinor * (pct / 100));
  }

  const run = async (c: Prisma.TransactionClient | PrismaClient) => {
    const item = await c.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId,
        type: input.type,
        description: input.description,
        amount,
        quantity: input.quantity,
        postedAt: input.postedAt ?? new Date(),
      },
    });
    await c.folio.update({
      where: { id: folioId },
      data: {
        totalCharges: { increment: amount },
        balance: { increment: amount },
      },
    });
    if (levyMinor > 0) {
      const levyMajor = levyMinor / 100;
      await c.folioItem.create({
        data: {
          consumedAt: new Date(),
          folioId,
          type: 'tomsa_levy',
          description: 'TOMSA 1% Tourism Levy',
          amount: levyMajor,
          quantity: 1,
          postedAt: input.postedAt ?? new Date(),
        },
      });
      await c.folio.update({
        where: { id: folioId },
        data: {
          totalCharges: { increment: levyMajor },
          balance: { increment: levyMajor },
        },
      });
    }
    return item;
  };

  let item: { id: string; type: string; amount: unknown; description: string };
  if (client !== prisma) item = await run(client);
  else item = await prisma.$transaction(async (tx) => run(tx));

  void import('../webhooks/webhooks.service.js')
    .then((m) =>
      m.emitWebhookEvent(tenantId, 'folio.charge', {
        folioItemId: item.id,
        folioId,
        type: item.type,
        amount: Number(item.amount),
        description: item.description,
      })
    )
    .catch(() => {});
  // F9-01: minor units cross the API boundary; major stays in the ledger.
  return { ...item, amountMinor, amount: undefined };
}

export async function reverseCharge(
  tenantId: string,
  folioId: string,
  chargeId: string,
  reason: string
) {
  const folio = await getFolio(tenantId, folioId);
  const charge = folio.items.find((i: { id: string }) => i.id === chargeId);

  if (!charge) {
    throw new AppError(404, 'Charge not found', 'NOT_FOUND');
  }
  if (charge.type === 'adjustment') {
    throw new AppError(409, 'Cannot reverse an adjustment', 'CONFLICT');
  }
  if (folio.status !== 'open') {
    throw new AppError(409, 'Cannot reverse charges on a closed folio', 'CONFLICT');
  }

  // D6: serialize reversals per charge — exactly-once. Without the lock, two
  // concurrent reversals both pass the check and each decrement totals
  // (double-void). The waiter rolls back and 409s after the creator commits.
  const lockKey = `folio-reversal:${folioId}:${chargeId}`;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const already = await tx.folioItem.findFirst({
      where: { folioId, rebateOfId: chargeId },
    });
    if (already) {
      throw new AppError(409, 'Charge already reversed', 'CONFLICT');
    }
    const reversal = await tx.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId,
        type: 'adjustment',
        description: `Reversal: ${charge.description} — ${reason}`,
        // getFolio is boundary-normalised (amountMinor); the Decimal column
        // still stores major.
        amount: -(charge.amountMinor / 100),
        quantity: 1,
        postedAt: new Date(),
        rebateOfId: chargeId, // P33: corrections are rebates, linked to the immutable original
      },
    });
    await tx.folio.update({
      where: { id: folioId },
      data: {
        totalCharges: { decrement: charge.amountMinor / 100 },
        balance: { decrement: charge.amountMinor / 100 },
      },
    });
    return reversal;
  });
}

export async function postPayment(
  tenantId: string,
  folioId: string,
  input: z.infer<typeof paymentSchema>,
  // F7-03 G2 composed this into a wider transaction; F9-01 keeps that shape
  // while the posting itself routes through the Payment chokepoint.
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  // paymentSchema.amount is INTEGER MINOR UNITS (p88 contract). The old raw
  // Decimal write parked minor numbers in major columns — the 100× bug.
  const { postTenderToFolio } = await import('../payments/payments.service.js');
  const tender = (input.type === 'refund' ? 'refund' : input.type) as
    | 'cash'
    | 'card'
    | 'bank_transfer'
    | 'check'
    | 'voucher'
    | 'refund';
  const { paymentId } = await postTenderToFolio(tenantId, {
    folioId,
    tender,
    amountMinor: input.amount,
    description: input.description ?? `${input.type} payment`,
    reference: input.reference,
    client: client !== prisma ? client : undefined,
  });
  return { id: paymentId, type: tender, amountMinor: input.amount };
}

export async function transferToCityLedger(tenantId: string, folioId: string) {
  const folio = await getFolio(tenantId, folioId);

  if (folio.status !== 'open') {
    throw new AppError(409, 'Folio must be open to transfer', 'CONFLICT');
  }

  return prisma.folio.update({
    where: { id: folioId },
    data: {
      status: 'transferred',
    },
  });
}

export async function deleteFolio(tenantId: string, id: string) {
  const folio = await getFolio(tenantId, id);

  if (folio.items.length > 0) {
    throw new AppError(409, 'Cannot delete folio with posted items', 'CONFLICT');
  }

  return prisma.folio.delete({ where: { id } });
}
