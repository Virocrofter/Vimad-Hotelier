/* P77 — Batch-2 §8.9: durable refund state machine.
 * Durable PaymentRefund row first (merchant reference anchors provider
 * idempotency), paystackFetch passes through HTTP status, duplicate merchant
 * reference (409) converges via fetch-refund, refundedMinor moves through a
 * compare-and-set guard, and the folio reversal happens only after the
 * durable claim (folioPostedAt set on success).
 *
 * No module mocks: global fetch is stubbed per scenario so the real
 * paystackFetch -> createRefund boundary runs (including the 409 converge).
 */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { refundPayment } from '../../src/modules/payments/payments.service.js';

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
          out[f.name] = 'p77';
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

function fakeFetch(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => {
      const out = handler(String(url), init ?? {});
      return {
        ok: out.ok,
        status: out.status,
        json: async () => out.body,
      };
    })
  );
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  // paystackFetch throws 503 before any fetch stub runs when no key is set —
  // provide one (the stubbed global.fetch intercepts every real call)
  process.env.PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || 'sk-test-p77';
  const { env } = await import('../../src/common/env.js');
  (env as any).PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'RF',
      code: ('RF' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'RF', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'RF' + runId.toUpperCase().slice(-6),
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
      totalPayments: 500,
      balance: 0,
    },
  });
  await prisma.folioItem.create({
    data: {
      folioId: ctx.folio.id,
      type: 'payment',
      description: 'Card payment',
      amount: 500,
      consumedAt: new Date(),
    },
  });
  console.log('P77 seeded');
}, 90000);

afterEach(() => {
  vi.unstubAllGlobals();
});

async function seedPayingPayment(tag: string) {
  const reference = 'P77-' + tag + '-' + runId.toUpperCase();
  const pay = await prisma.payment.create({
    data: withRequiredDefaults('Payment', {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      reservationId: ctx.res.id,
      folioId: ctx.folio.id,
      reference,
      amountMinor: 50000,
      currency: 'ZAR',
      status: 'success',
      refundedMinor: 0,
      paystackId: BigInt(777),
    }),
  });
  return pay;
}

describe('P77 durable refunds', () => {
  it('S1: partial refund processes, claims refundedMinor once, reverses folio once', async () => {
    fakeFetch((url, init) => {
      if (url.includes('/refund') && init.method === 'POST') {
        return {
          ok: true,
          status: 200,
          body: {
            status: true,
            data: { id: 9001, status: 'processed', amount: 30000, currency: 'ZAR' },
          },
        };
      }
      return { ok: false, status: 404, body: { status: false, message: 'unexpected' } };
    });
    const pay = await seedPayingPayment('s1');
    const refund = await refundPayment(ctx.tenantId, 'user-p77', pay.id, {
      amountMinor: 30000,
      reason: 'goodwill',
    });
    expect(refund.status).toBe('processed');
    expect(refund.providerRefundId).toBe(9001);
    expect(refund.folioPostedAt).toBeTruthy();

    const after = await prisma.payment.findFirst({ where: { id: pay.id } });
    expect(Number(after.refundedMinor)).toBe(30000);
    expect(after.status).toBe('partially_refunded');

    const folio = await prisma.folio.findFirst({ where: { id: ctx.folio.id } });
    expect(Number(folio.totalPayments)).toBe(200);
    const reversal = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'refund' },
    });
    expect(reversal).toBeTruthy();
    expect(Number(reversal.amount)).toBe(-300);
    console.log('P77 S1 OK — processed, claimed once, folio reversed once');
  }, 60000);

  it('S2: over-refund refused before any provider call, no refund row', async () => {
    let called = 0;
    fakeFetch(() => {
      called++;
      return {
        ok: true,
        status: 200,
        body: { status: true, data: { id: 1, status: 'processed' } },
      };
    });
    const pay = await seedPayingPayment('s2');
    let err: any = null;
    try {
      await refundPayment(ctx.tenantId, 'user-p77', pay.id, { amountMinor: 99900 });
    } catch (e) {
      err = e;
    }
    expect(err, 'expected over-refund rejection').toBeTruthy();
    expect(err.statusCode ?? err.status).toBe(400);
    expect(called).toBe(0);
    expect(
      await prisma.paymentRefund.count({ where: { tenantId: ctx.tenantId, paymentId: pay.id } })
    ).toBe(0);
    console.log('P77 S2 OK — over-refund refused pre-provider');
  }, 60000);

  it('S3: idempotent retry returns the existing refund without a second call', async () => {
    let calls = 0;
    fakeFetch(() => {
      calls++;
      return {
        ok: true,
        status: 200,
        body: {
          status: true,
          data: { id: 9003, status: 'processed', amount: 10000, currency: 'ZAR' },
        },
      };
    });
    const pay = await seedPayingPayment('s3');
    const key = 'p77-refund-' + runId;
    const first = await refundPayment(ctx.tenantId, 'user-p77', pay.id, {
      amountMinor: 10000,
      idempotencyKey: key,
    });
    const second = await refundPayment(ctx.tenantId, 'user-p77', pay.id, {
      amountMinor: 10000,
      idempotencyKey: key,
    });
    expect(second.id).toBe(first.id);
    expect(calls).toBe(1);
    expect(
      await prisma.paymentRefund.count({ where: { tenantId: ctx.tenantId, paymentId: pay.id } })
    ).toBe(1);
    console.log('P77 S3 OK — retry replayed, single provider call');
  }, 60000);

  it('S4: duplicate merchant reference (409) converges via fetch-refund', async () => {
    let postCalls = 0;
    let getCalls = 0;
    fakeFetch((url, init) => {
      if (url.includes('/refund') && (init.method ?? 'GET') === 'POST') {
        postCalls++;
        return {
          ok: false,
          status: 409,
          body: { status: false, message: 'duplicate merchant reference' },
        };
      }
      if (url.includes('/refund/')) {
        getCalls++;
        return {
          ok: true,
          status: 200,
          body: {
            status: true,
            data: { id: 9004, status: 'processed', amount: 20000, currency: 'ZAR' },
          },
        };
      }
      return { ok: false, status: 404, body: { status: false, message: 'unexpected' } };
    });
    const pay = await seedPayingPayment('s4');
    const refund = await refundPayment(ctx.tenantId, 'user-p77', pay.id, { amountMinor: 20000 });
    expect(postCalls).toBe(1);
    expect(getCalls).toBe(1);
    expect(refund.status).toBe('processed');
    expect(refund.providerRefundId).toBe(9004);
    const after = await prisma.payment.findFirst({ where: { id: pay.id } });
    expect(Number(after.refundedMinor)).toBe(20000);
    console.log('P77 S4 OK — 409 converged on the existing refund');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
