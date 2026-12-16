/* P82 — Batch-3 §9.3: server-driven resumable check-in steps.
 * The canonical step derives from the durable session STATUS only:
 * started → documents, documents_uploaded → signature, signed → review
 * (depositRequired overrides to deposit), completed/approved → done.
 * guestCheckinSession.reservationId is UNIQUE — every seed gets its own
 * reservation. Cross-tenant reads 404 via loadSession's tenant scope.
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

function token(tenantId: string, reservationId: string) {
  return jwt.sign(
    {
      tenantId,
      guestId: ctx.guest.id,
      reservationId,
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
  console.log('P82 seeded');
}, 90000);

async function seedSession(tag: string, overrides: Record<string, any> = {}) {
  const res = await prisma.reservation.create({
    data: {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: ('RS' + tag + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-14),
      status: 'confirmed',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 1500,
      balance: 1500,
    },
  });
  const session = await prisma.guestCheckinSession.create({
    data: {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      reservationId: res.id,
      guestId: ctx.guest.id,
      status: 'started',
      depositReference: 'DEP-P82-' + tag.toUpperCase() + '-' + runId.toUpperCase(),
      ...overrides,
    },
  });
  return { res, session };
}

describe('P82 check-in resume', () => {
  it('S1: started -> documents; documents_uploaded -> signature', async () => {
    const a = await seedSession('s1a');
    const r1 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${a.session.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.tenantId, a.res.id) });
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.data.step).toBe('documents');

    const b = await seedSession('s1b', { status: 'documents_uploaded' });
    const r2 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${b.session.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.tenantId, b.res.id) });
    expect(r2.body.data.step).toBe('signature');
    console.log('P82 S1 OK — documents/signature derivation');
  }, 60000);

  it('S2: depositRequired -> deposit with reference; signed -> review', async () => {
    const a = await seedSession('s2a', { status: 'deposit_pending', depositRequired: true });
    const r1 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${a.session.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.tenantId, a.res.id) });
    expect(r1.body.data.step).toBe('deposit');
    expect(r1.body.data.deposit.required).toBe(true);
    expect(r1.body.data.deposit.reference).toBe(a.session.depositReference);

    const b = await seedSession('s2b', { status: 'signed', depositRequired: false });
    const r2 = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${b.session.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.tenantId, b.res.id) });
    expect(r2.body.data.step).toBe('review');
    console.log('P82 S2 OK — deposit/review derivation');
  }, 60000);

  it('S3: completed -> done; another tenant cannot read the session (404)', async () => {
    const a = await seedSession('s3', { status: 'completed' });
    const r = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${a.session.id}/status`)
      .set({ Authorization: 'Bearer ' + token(ctx.tenantId, a.res.id) });
    expect(r.body.data.step).toBe('done');

    const mod: any = await import('../helpers/server.js');
    const other = await mod.registerTestAgent(app);
    const foreign = await request(app)
      .get(`/v1/guest-portal/checkin/sessions/${a.session.id}/status`)
      .set({
        Authorization:
          'Bearer ' +
          jwt.sign(
            {
              tenantId: other.tenantId,
              guestId: 'x',
              reservationId: 'y',
              scope: 'guest-portal',
              typ: 'access',
              aud: 'api',
            },
            SECRET
          ),
      });
    expect(foreign.status).toBe(404);
    console.log('P82 S3 OK — done + tenant scoping (404)');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
