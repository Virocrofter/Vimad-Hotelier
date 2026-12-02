/* P75 — Batch-1 P0: tenant-safe payment idempotency.
 * Payment.idempotencyKey is scoped by tenant with a canonical request
 * fingerprint: same key + same payload replays the original result; same key
 * + different payload is a 409 IDEMPOTENCY_CONFLICT; the same key in another
 * tenant is fully independent; legacy rows with a NULL fingerprint replay as
 * same-payload (pre-migration behavior preserved).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { initializePayment } from '../../src/modules/payments/payments.service.js';

vi.mock('../../src/common/paystack.js', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    initializeTransaction: vi.fn(async () => ({
      authorization_url: 'https://checkout.mock/p75',
    })),
  };
});

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36).toUpperCase();
const KEY = 'p75-key-' + runId;
let app: any;
let tenantA = '';
let tenantB = '';

const baseInput = (amountMinor: number) => ({
  email: `p75-${runId.toLowerCase()}@example.com`,
  amountMinor,
  type: 'balance_charge' as const,
  idempotencyKey: KEY,
});

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const a1 = await mod.registerTestAgent(app);
  const a2 = await mod.registerTestAgent(app);
  tenantA = a1.tenantId;
  tenantB = a2.tenantId;
  console.log('P75 seeded');
}, 90000);

describe('P75 tenant-safe idempotency', () => {
  it('S1: same key + same payload replays the original result, one row', async () => {
    const first = await initializePayment(tenantA, 'user-p75', baseInput(50000));
    const second = await initializePayment(tenantA, 'user-p75', baseInput(50000));
    expect(second.reference).toBe(first.reference);
    expect(second.authorizationUrl).toBe(first.authorizationUrl);
    const count = await prisma.payment.count({
      where: { tenantId: tenantA, idempotencyKey: KEY },
    });
    expect(count).toBe(1);
    console.log('P75 S1 OK — replay returned original, single row');
  }, 60000);

  it('S2: same key + different payload is a 409 conflict', async () => {
    let err: any = null;
    try {
      await initializePayment(tenantA, 'user-p75', baseInput(60000));
    } catch (e) {
      err = e;
    }
    expect(err, 'expected IDEMPOTENCY_CONFLICT').toBeTruthy();
    expect(err.statusCode ?? err.status).toBe(409);
    expect(err.code).toBe('IDEMPOTENCY_CONFLICT');
    const count = await prisma.payment.count({
      where: { tenantId: tenantA, idempotencyKey: KEY },
    });
    expect(count).toBe(1);
    console.log('P75 S2 OK — payload conflict refused');
  }, 60000);

  it('S3: the same key in another tenant is fully independent', async () => {
    const other = await initializePayment(tenantB, 'user-p75', baseInput(50000));
    const mine = await initializePayment(tenantA, 'user-p75', baseInput(50000));
    expect(other.reference).not.toBe(mine.reference);
    const countA = await prisma.payment.count({
      where: { tenantId: tenantA, idempotencyKey: KEY },
    });
    const countB = await prisma.payment.count({
      where: { tenantId: tenantB, idempotencyKey: KEY },
    });
    expect(countA).toBe(1);
    expect(countB).toBe(1);
    console.log('P75 S3 OK — cross-tenant independence');
  }, 60000);

  it('S4: legacy NULL-fingerprint row replays as same-payload (no conflict)', async () => {
    const legacyKey = 'p75-legacy-' + runId;
    const existing = await prisma.payment.create({
      data: {
        tenantId: tenantA,
        reference: 'P75-LEGACY-' + runId,
        amountMinor: 11100,
        currency: 'ZAR',
        type: 'balance_charge',
        status: 'pending',
        idempotencyKey: legacyKey,
      },
    });
    const replay = await initializePayment(tenantA, 'user-p75', {
      ...baseInput(99900),
      idempotencyKey: legacyKey,
    });
    expect(replay.reference).toBe(existing.reference);
    console.log('P75 S4 OK — legacy row replayed without conflict');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
