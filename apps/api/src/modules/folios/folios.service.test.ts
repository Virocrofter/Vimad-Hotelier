/* apps/api/src/modules/folios/folios.service.test.ts */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// F9-01: tenders delegate to the Payment chokepoint — mock it and assert
// the delegation contract (minor in, chokepoint called).
const postTenderToFolio = vi.hoisted(() => vi.fn(async () => ({ paymentId: 'pay-f9' })));
vi.mock('../payments/payments.service.js', () => ({ postTenderToFolio }));

vi.mock('../../common/prisma.js', () => ({
  prisma: {
    $transaction: vi.fn(),
    reservation: { findFirst: vi.fn() },
    folio: {
      count: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    folioItem: { create: vi.fn(), findFirst: vi.fn() },
  },
}));

import { prisma } from '../../common/prisma.js';
import {
  createFolio,
  postCharge,
  reverseCharge,
  postPayment,
  transferToCityLedger,
  deleteFolio,
} from './folios.service.js';

const mockFolio = prisma.folio as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockFolioItem = prisma.folioItem as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockReservation = prisma.reservation as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockTransaction = prisma.$transaction as unknown as ReturnType<typeof vi.fn>;

function openFolio(overrides: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    tenantId: 't1',
    reservationId: 'r1',
    status: 'open',
    totalCharges: 300,
    totalPayments: 0,
    balance: 300,
    items: [],
    ...overrides,
  };
}

// Dual-mode $transaction: array style ([p1, p2] → resolve all, used by
// postCharge/postPayment) and callback style (D6: reverseCharge runs its
// exactly-once check inside an advisory-locked tx, reusing the shared mocks).
function mockArrayTransaction() {
  mockTransaction.mockImplementation((input: unknown) => {
    if (Array.isArray(input)) return Promise.all(input);
    const tx = {
      folio: mockFolio,
      folioItem: mockFolioItem,
      $executeRaw: vi.fn().mockResolvedValue(undefined),
    };
    return (input as (t: unknown) => Promise<unknown>)(tx);
  });
}

beforeEach(() => vi.clearAllMocks());

describe('createFolio', () => {
  it('rejects when the reservation is not in this tenant', async () => {
    mockReservation.findFirst.mockResolvedValue(null);
    await expect(createFolio('t1', { reservationId: 'r1', type: 'guest' })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('allows additional folios for the same reservation (master = first-created, P24)', async () => {
    mockReservation.findFirst.mockResolvedValue({ id: 'r1' });
    mockFolio.findFirst.mockResolvedValue({ id: 'f1', createdAt: new Date('2026-01-01') });
    mockFolio.create.mockResolvedValue(openFolio({ id: 'f2', totalCharges: 0, balance: 0 }));

    const folio = await createFolio('t1', { reservationId: 'r1', type: 'guest' });

    expect(mockFolio.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tenantId: 't1', reservationId: 'r1', balance: 0 }),
      })
    );
    expect((folio as { id?: string }).id).toBe('f2');
  });

  it('creates a zeroed folio for a valid reservation', async () => {
    mockReservation.findFirst.mockResolvedValue({ id: 'r1' });
    mockFolio.findUnique.mockResolvedValue(null);
    mockFolio.create.mockResolvedValue(openFolio({ totalCharges: 0, balance: 0 }));

    await createFolio('t1', { reservationId: 'r1', type: 'guest' });
    expect(mockFolio.create.mock.calls[0][0].data).toMatchObject({
      tenantId: 't1',
      reservationId: 'r1',
      totalCharges: 0,
      totalPayments: 0,
      balance: 0,
    });
  });
});

describe('postCharge', () => {
  it('multiplies amount by quantity and increments totals', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio());
    mockFolioItem.create.mockResolvedValue({ id: 'i1' });
    mockFolio.update.mockResolvedValue({});
    mockArrayTransaction();

    await postCharge('t1', 'f1', {
      type: 'service',
      description: 'Airport shuttle',
      amount: 25,
      quantity: 2,
    });

    // F9-01: 25 minor × 2 = 50 minor; the Decimal column stores major (0.5).
    expect(mockFolioItem.create.mock.calls[0][0].data.amount).toBe(0.5);
    expect(mockFolio.update.mock.calls[0][0].data).toEqual({
      totalCharges: { increment: 0.5 },
      balance: { increment: 0.5 },
    });
  });

  it('refuses charges on a closed folio', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ status: 'closed' }));
    await expect(
      postCharge('t1', 'f1', { type: 'service', description: 'x', amount: 10, quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockFolioItem.create).not.toHaveBeenCalled();
  });
});

describe('reverseCharge', () => {
  const charge = { id: 'c1', type: 'service', description: 'Minibar', amount: 18, quantity: 1 };

  it('posts a negative adjustment and decrements totals', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ items: [charge] }));
    mockFolioItem.create.mockResolvedValue({ id: 'adj1' });
    mockFolioItem.findFirst.mockResolvedValue(null);
    mockFolio.update.mockResolvedValue({});
    mockArrayTransaction();

    await reverseCharge('t1', 'f1', 'c1', 'Guest dispute');

    const adj = mockFolioItem.create.mock.calls[0][0].data;
    expect(adj.type).toBe('adjustment');
    expect(adj.amount).toBe(-18);
    expect(adj.description).toContain('Guest dispute');
    expect(mockFolio.update.mock.calls[0][0].data).toEqual({
      totalCharges: { decrement: 18 },
      balance: { decrement: 18 },
    });
  });

  it('409s when the charge was already reversed (D6 exactly-once)', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ items: [charge] }));
    mockFolioItem.findFirst.mockResolvedValue({ id: 'adj-existing' });
    mockArrayTransaction();
    await expect(reverseCharge('t1', 'f1', 'c1', 'second attempt')).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(mockFolioItem.create).not.toHaveBeenCalled();
  });

  it('refuses reversal on a closed folio', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ status: 'closed', items: [charge] }));
    await expect(reverseCharge('t1', 'f1', 'c1', 'too late')).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(mockFolioItem.create).not.toHaveBeenCalled();
  });

  it('cannot reverse an adjustment (no double-reversal loophole)', async () => {
    mockFolio.findFirst.mockResolvedValue(
      openFolio({ items: [{ ...charge, id: 'a1', type: 'adjustment' }] })
    );
    await expect(reverseCharge('t1', 'f1', 'a1', 'why not')).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('404s when the charge is on a different folio', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ items: [] }));
    await expect(reverseCharge('t1', 'f1', 'c999', 'nope')).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe('postPayment', () => {
  beforeEach(() => postTenderToFolio.mockClear());

  it('delegates card tenders to the chokepoint with minor units', async () => {
    const result = await postPayment('t1', 'f1', { type: 'card', amount: 100 });
    expect(postTenderToFolio).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ folioId: 'f1', tender: 'card', amountMinor: 100 })
    );
    expect(result).toEqual({ id: 'pay-f9', type: 'card', amountMinor: 100 });
  });

  it('delegates refunds as the refund tender', async () => {
    await postPayment('t1', 'f1', { type: 'refund', amount: 40 });
    expect(postTenderToFolio).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ tender: 'refund', amountMinor: 40 })
    );
  });

  it('passes an outer transaction through to the chokepoint', async () => {
    const tx = { folio: mockFolio } as never;
    await postPayment('t1', 'f1', { type: 'cash', amount: 10 }, tx);
    expect(postTenderToFolio).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ client: tx })
    );
  });
});

describe('transferToCityLedger / deleteFolio', () => {
  it('transfers an open folio', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio());
    mockFolio.update.mockResolvedValue(openFolio({ status: 'transferred' }));

    const result = await transferToCityLedger('t1', 'f1');
    expect((result as { status?: string }).status).toBe('transferred');
  });

  it('refuses to delete a folio with posted items', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ items: [{ id: 'i1' }] }));
    await expect(deleteFolio('t1', 'f1')).rejects.toMatchObject({ statusCode: 409 });
    expect(mockFolio.delete).not.toHaveBeenCalled();
  });

  it('deletes an empty folio', async () => {
    mockFolio.findFirst.mockResolvedValue(openFolio({ items: [] }));
    mockFolio.delete.mockResolvedValue({});
    await deleteFolio('t1', 'f1');
    expect(mockFolio.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
  });
});
