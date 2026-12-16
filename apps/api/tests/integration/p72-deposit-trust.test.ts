/* P72 — Batch-1 P0: online-check-in deposit trust. Settlement authority is
 * server-side provider verification: success + exact amount/currency match,
 * compare-and-set paid claim, single folio posting via the shared writer.
 * Paystack is stubbed at the boundary; the verify logic is real.
 *
 * Seed contract (verified against schema + payments.service.ts):
 *  - Folio requires `status` (resolveFolio passes it explicitly)
 *  - FolioItem requires `quantity` (postPaymentToFolio always passes it)
 *  - guestCheckinSession.reservationId is unique -> one session per reservation
 *  - postPaymentToFolio posts only when payment.status === 'success' and
 *    increments totalPayments / decrements balance (totalCharges untouched)
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

vi.mock('../../src/common/paystack.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    initializeTransaction: async (input: any) => ({
      authorization_url: 'https://checkout.paystack.com/mock-deposit',
      reference: input.reference,
    }),
    verifyTransaction: vi.fn(async () => ({ status: 'success', amount: 50000, currency: 'ZAR' })),
  };
});

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;

  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'DT',
      code: ('DT' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: {
      tenantId: agent.tenantId,
      firstName: 'DT',
      lastName: 'Guest',
      email: `dt-${runId}@example.com`,
    },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'DT' + runId.toUpperCase().slice(-6),
      status: 'confirmed',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 1500,
      balance: 1500,
    },
  });
  ctx.folio = await prisma.folio.create({
    data: {
      tenantId: agent.tenantId,
      reservationId: ctx.res.id,
      status: 'open',
      totalCharges: 1500,
      totalPayments: 0,
      balance: 1500,
    },
  });
  await prisma.folioItem.create({
    data: {
      folioId: ctx.folio.id,
      type: 'room_charge',
      description: 'Stay',
      amount: 1500,
      quantity: 1,
      consumedAt: new Date(),
    },
  });
  ctx.session = await prisma.guestCheckinSession.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      reservationId: ctx.res.id,
      guestId: ctx.guest.id,
      status: 'signed',
      depositRequired: true,
      depositAmount: 500,
      depositReference: 'DEP-' + runId.toUpperCase(),
    },
  });
  ctx.pr = await prisma.paymentRequest.create({
    data: {
      tenantId: agent.tenantId,
      reservationId: ctx.res.id,
      guestId: ctx.guest.id,
      reference: ctx.session.depositReference,
      amountMinor: 50000,
      currency: 'ZAR',
      status: 'pending',
      description: 'Online check-in deposit',
      depositPercent: 100,
      dueDate: new Date(Date.now() + 3 * 86400_000),
    },
  });
  const SECRET = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
  ctx.token = jwt.sign(
    {
      tenantId: ctx.tenantId,
      guestId: ctx.guest.id,
      reservationId: ctx.res.id,
      scope: 'guest-portal',
      typ: 'access',
      aud: 'api',
    },
    SECRET
  );
  ctx.guestH = () => ({ Authorization: 'Bearer ' + ctx.token });
  ctx.mount = '/v1/guest-portal/checkin';
  console.log('P72 seeded; mount =', ctx.mount);
}, 90000);

describe('P72 deposit trust (Batch-1 P0)', () => {
  it('S1: verified success marks paid, posts the folio once, clears the deposit gate', async () => {
    const r = await request(app)
      .post(`${ctx.mount}/deposit/confirm`)
      .set(ctx.guestH())
      .send({ reference: ctx.session.depositReference });
    expect(r.status).toBe(200);
    expect(r.body.data.confirmed).toBe(true);

    const pr = await prisma.paymentRequest.findFirst({ where: { id: ctx.pr.id } });
    expect(pr.status).toBe('paid');

    const folio = await prisma.folio.findFirst({ where: { id: ctx.folio.id } });
    expect(Number(folio.totalCharges)).toBe(1500);
    expect(Number(folio.totalPayments)).toBe(500);
    expect(Number(folio.balance)).toBe(1000);
    const depositItem = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(depositItem).toBeTruthy();
    expect(Number(depositItem.amount)).toBe(500);

    const session = await prisma.guestCheckinSession.findFirst({ where: { id: ctx.session.id } });
    expect(session.depositRequired).toBe(false);
    expect(session.status).toBe('signed');

    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.tenantId, reference: ctx.session.depositReference },
    });
    expect(payment.status).toBe('success');

    const again = await request(app)
      .post(`${ctx.mount}/deposit/confirm`)
      .set(ctx.guestH())
      .send({ reference: ctx.session.depositReference });
    expect(again.body.data.already).toBe(true);
    const items = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(items).toBe(1);
    console.log('P72 S1 OK — verified settle, single posting, idempotent');
  }, 60000);

  it('S2: amount mismatch is refused; nothing settles', async () => {
    const ref2 = 'DEP2' + runId.toUpperCase();
    await prisma.paymentRequest.create({
      data: {
        tenantId: ctx.tenantId,
        reservationId: ctx.res.id,
        guestId: ctx.guest.id,
        reference: ref2,
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'pending',
        description: 'Online check-in deposit',
        depositPercent: 100,
        dueDate: new Date(Date.now() + 3 * 86400_000),
      },
    });
    const paystack = await import('../../src/common/paystack.js');
    paystack.verifyTransaction.mockResolvedValueOnce({
      status: 'success',
      amount: 49900,
      currency: 'ZAR',
    });

    const r = await request(app)
      .post(`${ctx.mount}/deposit/confirm`)
      .set(ctx.guestH())
      .send({ reference: ref2 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NOT_VERIFIED');

    const pr = await prisma.paymentRequest.findFirst({ where: { reference: ref2 } });
    expect(pr.status).toBe('pending');
    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.tenantId, reference: ref2 },
    });
    expect(payment).toBeNull();
    console.log('P72 S2 OK — mismatch refused');
  }, 60000);

  it('S3: failed provider status never settles; the folio stays untouched', async () => {
    const ref3 = 'DEP3' + runId.toUpperCase();
    await prisma.paymentRequest.create({
      data: {
        tenantId: ctx.tenantId,
        reservationId: ctx.res.id,
        guestId: ctx.guest.id,
        reference: ref3,
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'pending',
        description: 'Online check-in deposit',
        depositPercent: 100,
        dueDate: new Date(Date.now() + 3 * 86400_000),
      },
    });
    const paystack = await import('../../src/common/paystack.js');
    paystack.verifyTransaction.mockResolvedValueOnce({
      status: 'failed',
      amount: 50000,
      currency: 'ZAR',
    });

    const r = await request(app)
      .post(`${ctx.mount}/deposit/confirm`)
      .set(ctx.guestH())
      .send({ reference: ref3 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NOT_VERIFIED');
    expect((await prisma.paymentRequest.findFirst({ where: { reference: ref3 } }))!.status).toBe(
      'pending'
    );
    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.tenantId, reference: ref3 },
    });
    expect(payment).toBeNull();
    console.log('P72 S3 OK — failed status refused');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
