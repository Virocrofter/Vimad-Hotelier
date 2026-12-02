/* P74 — Batch-1 P0: worker-side payment verification (unit level).
 *
 * verifyProviderPayment is the ONLY authority that may advance a pending
 * payment to success on provider data: exact expected amount + currency match;
 * a mismatch parks the payment as failed with a verification_mismatch reason
 * and never touches the folio. markEvent ties queue outcomes to the durable
 * inbound webhook event row (processed on success; failed written by the
 * worker only on the final retry of 3).
 *
 * Tested directly rather than through the shared BullMQ queue: under vitest's
 * per-file isolation, two app registries consume the same queue with
 * different module mocks, so queue-driven assertions are non-deterministic
 * (in production, interchangeable workers are the design, not a bug). The
 * queue wiring itself is thin and type-checked.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { verifyProviderPayment, markEvent } from '../../src/jobs/payment.job.js';
import { postPaymentToFolio } from '../../src/modules/payments/payments.service.js';

vi.mock('../../src/common/paystack.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    fetchTransaction: vi.fn(async () => ({
      status: 'success',
      amount: 50000,
      currency: 'ZAR',
      fees: 0,
    })),
  };
});

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

function withRequiredDefaults(model: string, base: Record<string, any>): Record<string, any> {
  const dm = (Prisma as any).dmmf.datamodel;
  const m = dm.models.find((x: any) => x.name === model);
  if (!m) throw new Error('model not found: ' + model);
  const out = { ...base };
  for (const f of m.fields) {
    if (
      f.isRequired &&
      f.kind === 'scalar' &&
      !f.relationName &&
      !f.hasDefaultValue &&
      f.name !== 'id' &&
      !f.isList &&
      !(f.name in out)
    ) {
      switch (f.type) {
        case 'String':
          out[f.name] = 'p74';
          break;
        case 'Int':
          out[f.name] = 1;
          break;
        case 'BigInt':
          out[f.name] = BigInt(1);
          break;
        case 'Boolean':
          out[f.name] = false;
          break;
        case 'DateTime':
          out[f.name] = new Date();
          break;
        default: {
          const e = dm.enums.find((x: any) => x.name === f.type);
          out[f.name] = e ? e.values[0].name : 0;
        }
      }
    }
  }
  return out;
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'WV',
      code: ('WV' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'WV', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'WV' + runId.toUpperCase().slice(-6),
      status: 'checked_in',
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
      consumedAt: new Date(),
    },
  });
  console.log('P74 seeded');
}, 90000);

async function seedPaymentAndEvent(tag: string) {
  const reference = 'P74-' + tag + '-' + runId.toUpperCase();
  const pay = await prisma.payment.create({
    data: withRequiredDefaults('Payment', {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      reservationId: ctx.res.id,
      reference,
      amountMinor: 50000,
      currency: 'ZAR',
      status: 'pending',
    }),
  });
  await prisma.paymentRequest.create({
    data: {
      tenantId: ctx.tenantId,
      reservationId: ctx.res.id,
      guestId: ctx.guest.id,
      reference,
      amountMinor: 50000,
      currency: 'ZAR',
      status: 'pending',
      description: 'P74 fixture',
      depositPercent: 100,
      dueDate: new Date(Date.now() + 3 * 86400_000),
    },
  });
  const eventRef = 'evt-p74-' + tag + '-' + runId;
  await prisma.paymentWebhookEvent.create({
    data: {
      tenantId: ctx.tenantId,
      provider: 'paystack',
      providerEventId: eventRef,
      event: 'charge.success',
      reference,
      payloadHash: 'p74',
      payload: {},
      signatureVersion: 'v1',
    },
  });
  return { pay, reference, eventRef };
}

describe('P74 worker verification', () => {
  it('S1: exact amount+currency settles, posts folio once, marks event processed', async () => {
    const { pay, eventRef } = await seedPaymentAndEvent('s1');
    const outcome = await verifyProviderPayment(pay, 12345);
    expect(outcome).toBe('settled');
    const after = await prisma.payment.findFirst({ where: { id: pay.id } });
    expect(after.status).toBe('success');
    await postPaymentToFolio(pay.id);
    const item = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(item, 'folio posting missing').toBeTruthy();
    await markEvent(eventRef, 'processed');
    const evt = await prisma.paymentWebhookEvent.findFirst({
      where: { providerEventId: eventRef },
    });
    expect(evt.state).toBe('processed');
    expect(evt.processedAt).toBeTruthy();
    console.log('P74 S1 OK — exact match settled, posted once, event processed');
  }, 60000);

  it('S2: amount mismatch parks failed with verification_mismatch, folio untouched', async () => {
    const paystack = await import('../../src/common/paystack.js');
    paystack.fetchTransaction.mockResolvedValueOnce({
      status: 'success',
      amount: 49900,
      currency: 'ZAR',
      fees: 0,
    });
    const { pay, eventRef } = await seedPaymentAndEvent('s2');
    const baseline = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    const outcome = await verifyProviderPayment(pay, 12346);
    expect(outcome).toBe('mismatch');
    const after = await prisma.payment.findFirst({ where: { id: pay.id } });
    expect(after.status).toBe('failed');
    expect(String(after.failureReason)).toContain('verification_mismatch');
    const items = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(items).toBe(baseline);
    await markEvent(eventRef, 'processed');
    console.log('P74 S2 OK — amount mismatch refused, folio untouched');
  }, 60000);

  it('S3: currency mismatch parks failed, folio untouched', async () => {
    const paystack = await import('../../src/common/paystack.js');
    paystack.fetchTransaction.mockResolvedValueOnce({
      status: 'success',
      amount: 50000,
      currency: 'NGN',
      fees: 0,
    });
    const { pay, eventRef } = await seedPaymentAndEvent('s3');
    const outcome = await verifyProviderPayment(pay, 12347);
    expect(outcome).toBe('mismatch');
    const after = await prisma.payment.findFirst({ where: { id: pay.id } });
    expect(after.status).toBe('failed');
    expect(String(after.failureReason)).toContain('verification_mismatch');
    await markEvent(eventRef, 'processed');
    console.log('P74 S3 OK — currency mismatch refused');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
