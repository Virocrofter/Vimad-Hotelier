/* P82 — Batch-3 §9.3: server-driven resumable check-in steps.
 * The canonical step is derived from the durable GuestCheckinSession, so a
 * returning guest (refresh, second device) resumes exactly where they left
 * off. deposit step exposes the durable reference for idempotent re-link.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma: any = new PrismaClient();
const SECRET = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

function token(reservationId: string) {
  return jwt.sign(
    { tenantId: ctx.tenantId, guestId: ctx.guest.id, reservationId, scope: 'guest-portal' },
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
      name: 'RS',
      code: ('RS' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'RS', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'RS' + runId.toUpperCase().slice(-6),
      status: 'confirmed',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 1500,
      balance: 1500,
    },
  });
  console.log('P82 seeded');
}, 90000);

async function seedSession(tag: string, overrides: Record<string, any>) {
  return prisma.guestCheckinSession.create({
    data: {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      reservationId: ctx.res.id,
      guestId: ctx.guest.id,
      status: 'started',
      ...overrides,
      depositReference: 'DEP-P82-' + tag.toUpperCase() + '-' + runId.toUpperCase(),
    },
  });
}

describe('P82 check-in resume', () => {
  it('S1: documents step when ID details are missing; signature when pending', async () => {
    const docs = await seedSession('s1a', {});
    const r1 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${docs.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.res.id) });
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.data.step).toBe('documents');

    const sig = await seedSession('s1b', { idDocType: 'passport', idDocNumber: 'X123' });
    const r2 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${sig.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.res.id) });
    expect(r2.body.data.step).toBe('signature');
    console.log('P82 S1 OK — documents/signature derivation');
  }, 60000);

  it('S2: deposit step exposes the durable reference; signed session reviews', async () => {
    const dep = await seedSession('s2a', {
      idDocType: 'passport',
      idDocNumber: 'X123',
      status: 'deposit_pending',
      depositRequired: true,
    });
    const r1 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${dep.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.res.id) });
    expect(r1.body.data.step).toBe('deposit');
    expect(r1.body.data.deposit.required).toBe(true);
    expect(r1.body.data.deposit.reference).toBe(dep.depositReference);

    const signed = await seedSession('s2b', {
      idDocType: 'passport',
      idDocNumber: 'X123',
      status: 'signed',
      depositRequired: false,
    });
    const r2 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${signed.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.res.id) });
    expect(r2.body.data.step).toBe('review');
    console.log('P82 S2 OK — deposit/review derivation');
  }, 60000);

  it('S3: completed sessions report done; sessions are tenant-scoped', async () => {
    const done = await seedSession('s3', {
      idDocType: 'passport',
      idDocNumber: 'X123',
      status: 'completed',
    });
    const r = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${done.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.res.id) });
    expect(r.body.data.step).toBe('done');

    const other = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${done.id}/status`)
      .set({ Authorization: 'Bearer ' + token('someone-else') });
    expect(other.status).toBe(403);
    console.log('P82 S3 OK — done + tenant scoping');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
