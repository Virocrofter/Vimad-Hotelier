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

  return paginate(items, total, pagination);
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
  return folio;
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
  input: z.infer<typeof chargeSchema>
) {
  const folio = await getFolio(tenantId, folioId);

  if (folio.status !== 'open') {
    throw new AppError(409, 'Cannot post charges to a closed folio', 'CONFLICT');
  }

  const amount = input.amount * input.quantity;

  // P43 TOMSA: 1% levy auto-appended to accommodation charges when the
  // property opts in (a levy, not a tax - no VAT interaction).
  let levyAmount = 0;
  if (input.type === 'room_charge' && folio.reservationId) {
    const stayProp = await prisma.reservation.findFirst({
      where: { id: folio.reservationId },
      select: { propertyId: true },
    });
    const prop = stayProp
      ? await prisma.property.findFirst({
          where: { id: stayProp.propertyId },
          select: { tomsaLevyEnabled: true, tomsaLevyPct: true },
        })
      : null;
    const pct = prop?.tomsaLevyPct ? Number(prop.tomsaLevyPct) : 1;
    if (prop?.tomsaLevyEnabled) levyAmount = Math.round(amount * (pct / 100) * 100) / 100;
  }

  const ops = [
    prisma.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId,
        type: input.type,
        description: input.description,
        amount,
        quantity: input.quantity,
        postedAt: input.postedAt ?? new Date(),
      },
    }),
    prisma.folio.update({
      where: { id: folioId },
      data: {
        totalCharges: { increment: amount },
        balance: { increment: amount },
      },
    }),
  ];
  if (levyAmount > 0) {
    ops.push(
      prisma.folioItem.create({
        data: {
          consumedAt: new Date(),
          folioId,
          type: 'tomsa_levy',
          description: 'TOMSA 1% Tourism Levy',
          amount: levyAmount,
          quantity: 1,
          postedAt: input.postedAt ?? new Date(),
        },
      }),
      prisma.folio.update({
        where: { id: folioId },
        data: {
          totalCharges: { increment: levyAmount },
          balance: { increment: levyAmount },
        },
      })
    );
  }
  const results = await prisma.$transaction(ops);
  const item = results[0] as {
    id: string;
    type: string;
    amount: unknown;
    description: string;
  };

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
  return item;
}

export async function reverseCharge(
  tenantId: string,
  folioId: string,
  chargeId: string,
  reason: string
) {
  const folio = await getFolio(tenantId, folioId);
  const charge = folio.items.find((i) => i.id === chargeId);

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
        amount: -charge.amount,
        quantity: 1,
        postedAt: new Date(),
        rebateOfId: chargeId, // P33: corrections are rebates, linked to the immutable original
      },
    });
    await tx.folio.update({
      where: { id: folioId },
      data: {
        totalCharges: { decrement: charge.amount },
        balance: { decrement: charge.amount },
      },
    });
    return reversal;
  });
}

export async function postPayment(
  tenantId: string,
  folioId: string,
  input: z.infer<typeof paymentSchema>,
  // F7-03 G2: an optional tx client lets callers (payment-proof verify)
  // compose the folio posting into a wider transaction. Default unchanged.
  client: Prisma.TransactionClient | PrismaClient = prisma
) {
  const folio = await getFolio(tenantId, folioId, client);

  if (folio.status !== 'open') {
    throw new AppError(409, 'Cannot post payments to a closed folio', 'CONFLICT');
  }

  const amount = Math.abs(input.amount);
  const run = async (c: Prisma.TransactionClient | PrismaClient) => {
    const item = await c.folioItem.create({
      data: {
        consumedAt: new Date(), // P33: consumed_at stamped at posting
        folioId,
        type: input.type === 'refund' ? 'refund' : 'payment',
        description: input.description ?? `${input.type} payment`,
        amount: input.type === 'refund' ? amount : -amount,
        quantity: 1,
        postedAt: input.processedAt ?? new Date(),
      },
    });
    await c.folio.update({
      where: { id: folioId },
      data: {
        totalPayments: input.type === 'refund' ? { decrement: amount } : { increment: amount },
        balance: input.type === 'refund' ? { increment: amount } : { decrement: amount },
      },
    });
    return item;
  };

  // Interactive-transaction clients have no nested $transaction — when the
  // caller hands us a tx, the two writes are already atomic with it.
  if (client !== prisma) return run(client);
  return prisma.$transaction(async (tx) => run(tx));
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
