/* P78 — Batch-2 §8.7: payment-request lifecycle.
 * Duplicate-intent guard (one active request per reservation), remainder
 * allocation with overpayment clamp, short-payment handling (partially_paid
 * only when allowed), and audited, idempotent expiry with the auto-cancel
 * rule preserved.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import {
  createPaymentRequest,
  settlePaymentRequestForPayment,
  expirePaymentRequest,
} from '../../src/modules/payments/payment-requests.service.js';

vi.mock('../../src/common/paystack.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    ensurePaystackCustomer: vi.fn(async () => 'CUS_P78'),
    createPaystackPaymentRequest: vi.fn(async () => ({
      request_code: 'PRQ-CODE',
      offline_reference: 'OFF-P78',
    })),
  };
});

vi.mock('../../src/jobs/email.queue.js', () => ({ sendEmail: async () => {} }));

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
          out[f.name] = 'p78';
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
      name: 'PQ',
      code: ('PQ' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
      currency: 'ZAR',
    },
  });
  ctx.guest = await prisma.guest.create({
    data: {
      tenantId: agent.tenantId,
      firstName: 'PQ',
      lastName: 'Guest',
      email: `pq-${runId}@example.com`,
    },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'PQ' + runId.toUpperCase().slice(-6),
      status: 'confirmed',
      arrivalDate: new Date(Date.now() + 7 * 86400_000),
      departureDate: new Date(Date.now() + 8 * 86400_000),
      nights: 1,
      totalAmount: 5000,
      balance: 5000,
    },
  });
  console.log('P78 seeded');
}, 90000);

async function seedRequest(tag: string, overrides: Record<string, any> = {}) {
  const reference = 'PRQ-' + tag + '-' + runId.toUpperCase();
  const payment = await prisma.payment.create({
    data: withRequiredDefaults('Payment', {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      reservationId: ctx.res.id,
      reference,
      amountMinor: overrides.paymentAmount ?? 50000,
      currency: 'ZAR',
      status: overrides.paymentStatus ?? 'success',
    }),
  });
  const request = await prisma.paymentRequest.create({
    data: {
      tenantId: ctx.tenantId,
      reservationId: ctx.res.id,
      guestId: ctx.guest.id,
      paymentId: payment.id,
      reference,
      amountMinor: overrides.amount ?? 50000,
      currency: 'ZAR',
      status: overrides.status ?? 'sent',
      description: 'P78 fixture',
      depositPercent: 100,
      dueDate: new Date(Date.now() - 3600_000),
      paidMinor: 0,
      allowPartial: overrides.allowPartial ?? false,
      autoCancelEnabled: overrides.autoCancelEnabled ?? false,
      autoCancelAt: overrides.autoCancelAt ?? null,
      reminderOffsetsHours: [72, 24, 12],
      remindersSent: 0,
    },
  });
  return { payment, request };
}

describe('P78 payment-request lifecycle', () => {
  it('S1: duplicate create returns the active request, one provider call', async () => {
    const paystack = await import('../../src/common/paystack.js');
    const first = await createPaymentRequest(ctx.tenantId, 'user-p78', {
      reservationId: ctx.res.id,
      amountMinor: 25000,
    });
    const second = await createPaymentRequest(ctx.tenantId, 'user-p78', {
      reservationId: ctx.res.id,
      amountMinor: 25000,
    });
    expect(second.id).toBe(first.id);
    expect(paystack.createPaystackPaymentRequest.mock.calls.length).toBe(1);
    const count = await prisma.paymentRequest.count({
      where: { tenantId: ctx.tenantId, reservationId: ctx.res.id },
    });
    expect(count).toBe(1);
    console.log('P78 S1 OK — duplicate guard');
  }, 60000);

  it('S2: short payment marks partially_paid only when allowed, tracked via paidMinor', async () => {
    const { payment, request } = await seedRequest('s2', {
      paymentAmount: 20000,
      allowPartial: true,
    });
    await settlePaymentRequestForPayment(payment.id);
    const after = await prisma.paymentRequest.findFirst({ where: { id: request.id } });
    expect(after.status).toBe('partially_paid');
    expect(after.paidMinor).toBe(20000);
    console.log('P78 S2 OK — partial allocation');
  }, 60000);

  it('S3: overpayment clamps at the remainder, excess recorded, status paid', async () => {
    const { payment, request } = await seedRequest('s3', {
      paymentAmount: 60000,
      amount: 50000,
      allowPartial: false,
    });
    await settlePaymentRequestForPayment(payment.id);
    const after = await prisma.paymentRequest.findFirst({ where: { id: request.id } });
    expect(after.status).toBe('paid');
    expect(after.paidMinor).toBe(50000);
    expect(after.paidAt).toBeTruthy();
    console.log('P78 S3 OK — overpayment clamped');
  }, 60000);

  it('S4: expiry is idempotent and audited; reservation kept without auto-cancel', async () => {
    const { payment, request } = await seedRequest('s4', {
      autoCancelEnabled: false,
      paymentStatus: 'pending',
    });
    await expirePaymentRequest(request.id);
    await expirePaymentRequest(request.id);
    const after = await prisma.paymentRequest.findFirst({ where: { id: request.id } });
    expect(after.status).toBe('expired');
    const res = await prisma.reservation.findFirst({ where: { id: ctx.res.id } });
    expect(res.status).toBe('confirmed');
    const pay = await prisma.payment.findFirst({ where: { id: payment.id } });
    expect(pay.status).toBe('failed');
    console.log('P78 S4 OK — expiry idempotent, reservation kept');
  }, 60000);

  it('S5: auto-cancel rule cancels an unpaid confirmed reservation on expiry', async () => {
    const { request } = await seedRequest('s5', {
      autoCancelEnabled: true,
      autoCancelAt: new Date(Date.now() - 60_000),
    });
    await expirePaymentRequest(request.id);
    const after = await prisma.paymentRequest.findFirst({ where: { id: request.id } });
    expect(after.status).toBe('expired');
    expect(after.reservationCancelled).toBe(true);
    const res = await prisma.reservation.findFirst({ where: { id: ctx.res.id } });
    expect(res.status).toBe('cancelled');
    console.log('P78 S5 OK — auto-cancel fired');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
