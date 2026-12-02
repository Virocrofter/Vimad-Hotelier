/* P76 — Batch-1: reconciliation foundations (handoff §8.10).
 * Snapshot buckets over the payment trust spine plus the four safe recovery
 * actions (verify-now, retry-posting, replay-event, resolve). Deliberately no
 * "mark paid": settlement authority stays with provider verification.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { PrismaClient, Prisma } from '@prisma/client';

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
    verifyTransaction: vi.fn(async () => ({
      status: 'success',
      amount: 50000,
      currency: 'ZAR',
      fees: 0,
      id: 12345,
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
          out[f.name] = 'p76';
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

function h() {
  return { Authorization: 'Bearer ' + ctx.token };
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  ctx.token = agent.token;
  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'RC',
      code: ('RC' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'RC', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'RC' + runId.toUpperCase().slice(-6),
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
  console.log('P76 seeded');
}, 90000);

describe('P76 reconciliation foundations', () => {
  it('S1: snapshot buckets reflect seeded exception shapes', async () => {
    const ref = (tag: string) => 'P76-' + tag + '-' + runId.toUpperCase();
    await prisma.payment.create({
      data: withRequiredDefaults('Payment', {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        reservationId: ctx.res.id,
        reference: ref('stale'),
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'pending',
        createdAt: new Date(Date.now() - 60 * 60000),
      }),
    });
    await prisma.payment.create({
      data: withRequiredDefaults('Payment', {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        reservationId: ctx.res.id,
        reference: ref('unposted'),
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'success',
        postedToFolio: false,
      }),
    });
    await prisma.payment.create({
      data: withRequiredDefaults('Payment', {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        reservationId: ctx.res.id,
        reference: ref('mismatch'),
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'failed',
        failureReason: 'verification_mismatch: amount=49900 expected=50000',
      }),
    });
    await prisma.paymentWebhookEvent.create({
      data: {
        tenantId: ctx.tenantId,
        provider: 'paystack',
        providerEventId: 'evt-p76-stuck-' + runId,
        event: 'charge.success',
        reference: ref('stale'),
        payloadHash: 'p76',
        payload: {},
        signatureVersion: 'v1',
        receivedAt: new Date(Date.now() - 30 * 60000),
      },
    });
    await prisma.paymentRequest.create({
      data: {
        tenantId: ctx.tenantId,
        reservationId: ctx.res.id,
        guestId: ctx.guest.id,
        reference: ref('overdue'),
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'pending',
        description: 'P76 overdue request',
        depositPercent: 100,
        dueDate: new Date(Date.now() - 86400_000),
      },
    });
    const r = await request(app).get('/v1/payments/reconciliation').set(h());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const b = r.body.data.buckets;
    expect(b.pendingTooLong).toBeGreaterThanOrEqual(1);
    expect(b.localSuccessUnposted).toBeGreaterThanOrEqual(1);
    expect(b.verificationMismatches).toBeGreaterThanOrEqual(1);
    expect(b.stuckInboundEvents).toBeGreaterThanOrEqual(1);
    expect(b.overdueRequests).toBeGreaterThanOrEqual(1);
    console.log('P76 S1 OK — buckets:', JSON.stringify(b));
  }, 60000);

  it('S2: verify-now settles a pending payment through provider verification', async () => {
    const reference = 'P76-S2-' + runId.toUpperCase();
    await prisma.payment.create({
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
    const r = await request(app)
      .post('/v1/payments/reconciliation/verify-now')
      .set(h())
      .send({ reference });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = await prisma.payment.findFirst({ where: { reference } });
    expect(p.status).toBe('success');
    console.log('P76 S2 OK — verify-now settled');
  }, 60000);

  it('S3: retry-posting routes through the shared writer, single folio item', async () => {
    const reference = 'P76-S3-' + runId.toUpperCase();
    const pay = await prisma.payment.create({
      data: withRequiredDefaults('Payment', {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        reservationId: ctx.res.id,
        reference,
        amountMinor: 50000,
        currency: 'ZAR',
        status: 'success',
        postedToFolio: false,
      }),
    });
    const baseline = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    const r = await request(app)
      .post('/v1/payments/reconciliation/retry-posting')
      .set(h())
      .send({ paymentId: pay.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const items = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(items).toBe(baseline + 1);
    const again = await request(app)
      .post('/v1/payments/reconciliation/retry-posting')
      .set(h())
      .send({ paymentId: pay.id });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(
      await prisma.folioItem.count({ where: { folioId: ctx.folio.id, type: 'payment' } })
    ).toBe(baseline + 1);
    console.log('P76 S3 OK — retried post idempotent');
  }, 60000);

  it('S4: replay-event re-enqueues a durable event; resolve records reason', async () => {
    const reference = 'P76-S4-' + runId.toUpperCase();
    const eventRef = 'evt-p76-s4-' + runId;
    await prisma.paymentWebhookEvent.create({
      data: {
        tenantId: ctx.tenantId,
        provider: 'paystack',
        providerEventId: eventRef,
        event: 'charge.success',
        reference,
        payloadHash: 'p76',
        payload: {},
        signatureVersion: 'v1',
      },
    });
    const r = await request(app)
      .post('/v1/payments/reconciliation/replay-event')
      .set(h())
      .send({ providerEventId: eventRef });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const eventRef2 = 'evt-p76-s4b-' + runId;
    await prisma.paymentWebhookEvent.create({
      data: {
        tenantId: ctx.tenantId,
        provider: 'paystack',
        providerEventId: eventRef2,
        event: 'charge.success',
        reference,
        payloadHash: 'p76',
        payload: {},
        signatureVersion: 'v1',
      },
    });
    const r2 = await request(app)
      .post('/v1/payments/reconciliation/resolve')
      .set(h())
      .send({ providerEventId: eventRef2, reason: 'duplicate of prior event' });
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    const evt = await prisma.paymentWebhookEvent.findFirst({
      where: { providerEventId: eventRef2 },
    });
    expect(evt.state).toBe('processed');
    expect(String(evt.error)).toContain('resolved:');
    console.log('P76 S4 OK — replay + resolve');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
