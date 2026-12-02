/* P73 — Batch-1 P0: durable webhook ingestion.
 * The HTTP 200 acknowledgement must imply a durable PaymentWebhookEvent row.
 * Resends dedupe on (provider, providerEventId); v1 (x-paystack-signature)
 * and v2 (Paystack-Signature t/v1) are both accepted; stale v2 timestamps
 * and bad signatures are refused with no row written.
 *
 * Event ids are run-unique: rows persist across runs (no suite cleanup), so
 * hardcoded ids would collide with earlier runs' rows.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { encryptSecret } from '../../src/common/secrets.js';

const prisma: any = new PrismaClient();
const SECRET = 'whsec_p73_test_secret';
const runId = Date.now().toString(36);
const E1 = 'evt73-s1-' + runId;
const E2 = 'evt73-s2-' + runId;
const E3 = 'evt73-s3-' + runId;
const E4 = 'evt73-stale-' + runId;
const E5 = 'evt73-s4-' + runId;
let app: any;
let tenantId: string;

function hmacV1(raw: string): string {
  return crypto.createHmac('sha512', SECRET).update(raw).digest('hex');
}

function signV2(raw: string, t = Math.floor(Date.now() / 1000)): string {
  const v1 = crypto.createHmac('sha512', SECRET).update(`${t}.`).update(raw).digest('hex');
  return `t=${t},v1=${v1}`;
}

function chargeSuccess(eventId: string, reference: string) {
  return {
    event: 'charge.success',
    data: {
      id: eventId,
      reference,
      status: 'success',
      amount: 50000,
      currency: 'ZAR',
      metadata: { tenantId },
    },
  };
}

beforeAll(async () => {
  process.env.PAYSTACK_WEBHOOK_SECRET = SECRET;
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  tenantId = agent.tenantId;
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { paystackSecretEnc: encryptSecret(SECRET) },
  });
  console.log('P73 seeded with tenant-scoped webhook secret');
}, 90000);

describe('P73 webhook durability', () => {
  it('S1: 200 implies a durable event row (persisted before ack)', async () => {
    const reference = 'P73-S1-' + runId.toUpperCase();
    const raw = JSON.stringify(chargeSuccess(E1, reference));
    const r = await request(app)
      .post('/v1/payments/webhook')
      .set('x-paystack-signature', hmacV1(raw))
      .set('Content-Type', 'application/json')
      .send(raw);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const evt = await prisma.paymentWebhookEvent.findFirst({
      where: { provider: 'paystack', providerEventId: E1 },
    });
    expect(evt).toBeTruthy();
    expect(evt.reference).toBe(reference);
    expect(['received', 'processed']).toContain(evt.state);
    expect(evt.signatureVersion).toBe('v1');
    console.log('P73 S1 OK — durable event row exists after 200');
  }, 60000);

  it('S2: resend of the same event id dedupes to one row', async () => {
    const reference = 'P73-S2-' + runId.toUpperCase();
    const raw = JSON.stringify(chargeSuccess(E2, reference));
    for (let i = 0; i < 2; i++) {
      const r = await request(app)
        .post('/v1/payments/webhook')
        .set('x-paystack-signature', hmacV1(raw))
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const count = await prisma.paymentWebhookEvent.count({
      where: { provider: 'paystack', providerEventId: E2 },
    });
    expect(count).toBe(1);
    console.log('P73 S2 OK — resend deduped');
  }, 60000);

  it('S3: v2 signature accepted; stale v2 timestamp refused with no row', async () => {
    const reference = 'P73-S3-' + runId.toUpperCase();
    const raw = JSON.stringify(chargeSuccess(E3, reference));
    const ok = await request(app)
      .post('/v1/payments/webhook')
      .set('paystack-signature', signV2(raw))
      .set('Content-Type', 'application/json')
      .send(raw);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const evt = await prisma.paymentWebhookEvent.findFirst({
      where: { provider: 'paystack', providerEventId: E3 },
    });
    expect(evt).toBeTruthy();
    expect(evt.signatureVersion).toBe('v2');

    const staleRaw = JSON.stringify(chargeSuccess(E4, reference));
    const stale = await request(app)
      .post('/v1/payments/webhook')
      .set('paystack-signature', signV2(staleRaw, Math.floor(Date.now() / 1000) - 400))
      .set('Content-Type', 'application/json')
      .send(staleRaw);
    expect(stale.status, JSON.stringify(stale.body)).toBe(401);
    expect(
      await prisma.paymentWebhookEvent.findFirst({
        where: { provider: 'paystack', providerEventId: E4 },
      })
    ).toBeNull();
    console.log('P73 S3 OK — v2 accepted, stale refused');
  }, 60000);

  it('S4: bad signature refused, nothing persisted', async () => {
    const raw = JSON.stringify(chargeSuccess(E5, 'P73-S4-' + runId.toUpperCase()));
    const r = await request(app)
      .post('/v1/payments/webhook')
      .set('x-paystack-signature', 'deadbeef'.repeat(16))
      .set('Content-Type', 'application/json')
      .send(raw);
    expect(r.status, JSON.stringify(r.body)).toBe(401);
    expect(
      await prisma.paymentWebhookEvent.findFirst({
        where: { provider: 'paystack', providerEventId: E5 },
      })
    ).toBeNull();
    console.log('P73 S4 OK — unsigned payload rejected, no row');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
