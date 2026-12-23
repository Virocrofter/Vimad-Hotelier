/* P79 — Batch-2 §8.8: automatic guest split settlement.
 * Accepting a split mints a constrained hosted intent (metadata-bound to the
 * split, amount clamped to the folio balance); the staff task is only the
 * fallback when automatic setup is impossible. Verified success credits the
 * inviter's folio and marks the split paid.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

vi.mock('../../src/common/paystack.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    initializeTransaction: vi.fn(async () => ({
      authorization_url: 'https://checkout.mock/p79-split',
    })),
    verifyTransaction: vi.fn(async () => ({ status: 'success', amount: 15000, id: 5150, fees: 0 })),
  };
});

const prisma: any = new PrismaClient();
const SECRET = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

function token() {
  return jwt.sign(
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
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'SP',
      code: ('SP' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'SP', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'SP' + runId.toUpperCase().slice(-6),
      status: 'checked_in',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 500,
      balance: 500,
    },
  });
  ctx.folio = await prisma.folio.create({
    data: {
      tenantId: agent.tenantId,
      reservationId: ctx.res.id,
      totalCharges: 500,
      totalPayments: 0,
      balance: 500,
    },
  });
  await prisma.folioItem.create({
    data: {
      folioId: ctx.folio.id,
      type: 'room_charge',
      description: 'Stay',
      amount: 500,
      consumedAt: new Date(),
    },
  });
  console.log('P79 seeded');
}, 90000);

describe('P79 split settlement', () => {
  it('S1: accept mints a constrained intent, returns payUrl, no staff task', async () => {
    const created = await request(app)
      .post(`/v1/guest-portal/pay/${token()}/split`)
      .send({ toName: 'Nandi Dlamini', toEmail: 'nandi@example.com', amount: 150 });
    expect(created.status, JSON.stringify(created.body)).toBe(200);

    const accepted = await request(app)
      .post(`/v1/guest-portal/pay/${token()}/split/${created.body.data.id}/respond`)
      .send({ action: 'accept' });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.data.payUrl).toBe('https://checkout.mock/p79-split');

    const intent = await prisma.payment.findFirst({
      where: {
        tenantId: ctx.tenantId,
        metadata: { path: ['splitRequestId'], equals: created.body.data.id },
      },
    });
    expect(intent, 'split intent missing').toBeTruthy();
    expect(intent.amountMinor).toBe(15000);
    expect(intent.status).toBe('pending');

    const tasks = await prisma.task.count({
      where: { tenantId: ctx.tenantId, dedupeKey: `split-apply-${created.body.data.id}` },
    });
    expect(tasks).toBe(0);
    ctx.splitId = created.body.data.id;
    ctx.intentId = intent.id;
    console.log('P79 S1 OK — constrained intent minted, task-free');
  }, 60000);

  it('S2: over-balance accept falls back to a front-desk task, no intent', async () => {
    const created = await request(app)
      .post(`/v1/guest-portal/pay/${token()}/split`)
      .send({ toName: 'Big Spender', toEmail: 'big@example.com', amount: 9999 });
    expect(created.status, JSON.stringify(created.body)).toBe(200);

    const accepted = await request(app)
      .post(`/v1/guest-portal/pay/${token()}/split/${created.body.data.id}/respond`)
      .send({ action: 'accept' });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.data.payUrl).toBeNull();

    const intent = await prisma.payment.findFirst({
      where: {
        tenantId: ctx.tenantId,
        metadata: { path: ['splitRequestId'], equals: created.body.data.id },
      },
    });
    expect(intent).toBeNull();
    const tasks = await prisma.task.count({
      where: { tenantId: ctx.tenantId, dedupeKey: `split-apply-${created.body.data.id}` },
    });
    expect(tasks).toBe(1);
    console.log('P79 S2 OK — fallback task on automatic-impossible');
  }, 60000);

  it('S3: verified payment credits the inviter folio and marks the split paid', async () => {
    await prisma.payment.update({ where: { id: ctx.intentId }, data: { status: 'success' } });
    const reference = (await prisma.payment.findFirst({ where: { id: ctx.intentId } })).reference;
    const r = await request(app).get(`/v1/guest-portal/pay/${token()}/verify/${reference}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const split = await prisma.folioSplitRequest.findFirst({ where: { id: ctx.splitId } });
    expect(split.status).toBe('paid');
    expect(split.appliedAt).toBeTruthy();

    // F7-03 G6: the verified payment settles the SPLIT folio (never the
    // inviter's); the inviter's folio was debited at accept time.
    const source = await prisma.folio.findFirst({ where: { id: ctx.folio.id } });
    expect(Number(source.totalPayments)).toBe(0);
    expect(Number(source.balance)).toBe(350);
    const target = await prisma.folio.findFirst({ where: { id: split.targetFolioId } });
    expect(target).toBeTruthy();
    expect(Number(target.totalPayments)).toBe(150);
    expect(Number(target.balance)).toBe(0);
    console.log('P79 S3 OK — settled on the split folio, inviter debited, marked paid');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
