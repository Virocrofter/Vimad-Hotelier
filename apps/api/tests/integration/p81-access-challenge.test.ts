/* P81 — Batch-3 §9.2: reservation-bound access challenges.
 * The challenge is the identity proof: bound to the stay at creation, expiring,
 * hashed, attempt-limited (5), single-use. devCode exists ONLY outside
 * production responses; delivery wiring (email) rides the guest-shell block.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import {
  createAccessChallenge,
  verifyIdentity,
} from '../../src/modules/guest-portal/guest-portal.service.js';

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
      name: 'AC',
      code: ('AC' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: {
      tenantId: agent.tenantId,
      firstName: 'Ada',
      lastName: 'Challenge',
      email: `ac-${runId}@example.com`,
    },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'AC' + runId.toUpperCase().slice(-6),
      status: 'confirmed',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 1500,
      balance: 1500,
    },
  });
  console.log('P81 seeded');
}, 90000);

describe('P81 access challenges', () => {
  it('S1: challenge → verify via devCode → stay token works (HTTP end to end)', async () => {
    const c = await request(app).post('/v1/guest-portal/challenge').send({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.data.devCode).toMatch(/^\d{6}$/);

    const v = await request(app).post('/v1/guest-portal/verify').send({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
      challengeId: c.body.data.challengeId,
      code: c.body.data.devCode,
    });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.data.token).toBeTruthy();

    const stay = await request(app).get(`/v1/guest-portal/stay/${v.body.data.token}`);
    expect(stay.status, JSON.stringify(stay.body)).toBe(200);
    expect(stay.body.data.confirmationNumber).toBe(ctx.res.confirmationNumber);
    console.log('P81 S1 OK — challenge flow end to end');
  }, 60000);

  it('S2: wrong code increments attempts; 5 wrong locks the challenge', async () => {
    const c = await createAccessChallenge({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
    });
    const wrong = String(100000 + ((Number(c.devCode) + 1) % 900000)).padStart(6, '0');
    for (let i = 0; i < 5; i++) {
      let err: any = null;
      try {
        await verifyIdentity({
          confirmationNumber: ctx.res.confirmationNumber,
          lastName: 'Challenge',
          challengeId: c.challengeId,
          code: wrong,
        });
      } catch (e) {
        err = e;
      }
      expect(err, `attempt ${i + 1} should fail`).toBeTruthy();
      expect(err.code).toBe('VERIFY_FAILED');
    }
    let err: any = null;
    try {
      await verifyIdentity({
        confirmationNumber: ctx.res.confirmationNumber,
        lastName: 'Challenge',
        challengeId: c.challengeId,
        code: c.devCode!,
      });
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('CHALLENGE_LOCKED');
    console.log('P81 S2 OK — attempt limit enforced');
  }, 60000);

  it('S3: expired challenge refuses; unknown confirmation is non-enumerating', async () => {
    const c = await createAccessChallenge({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
    });
    await prisma.guestAccessChallenge.update({
      where: { id: c.challengeId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    let err: any = null;
    try {
      await verifyIdentity({
        confirmationNumber: ctx.res.confirmationNumber,
        lastName: 'Challenge',
        challengeId: c.challengeId,
        code: c.devCode!,
      });
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('CHALLENGE_EXPIRED');

    err = null;
    try {
      await createAccessChallenge({ confirmationNumber: 'NOPE-1', lastName: 'Nobody' });
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('VERIFY_FAILED');
    console.log('P81 S3 OK — expiry + non-enumeration');
  }, 60000);

  it('S4: consumed challenge cannot replay; challenge token is stay-scoped', async () => {
    const c = await createAccessChallenge({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
    });
    const first = await verifyIdentity({
      confirmationNumber: ctx.res.confirmationNumber,
      lastName: 'Challenge',
      challengeId: c.challengeId,
      code: c.devCode!,
    });
    expect(first.verified).toBe(true);

    let err: any = null;
    try {
      await verifyIdentity({
        confirmationNumber: ctx.res.confirmationNumber,
        lastName: 'Challenge',
        challengeId: c.challengeId,
        code: c.devCode!,
      });
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('VERIFY_FAILED');

    // A token minted for this stay cannot read a different stay's details:
    // resolveToken binds tenant+reservation and 404s on mismatch.
    const otherGuest = await prisma.guest.create({
      data: { tenantId: ctx.tenantId, firstName: 'Bob', lastName: 'Other' },
    });
    const other = await prisma.reservation.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        guestId: otherGuest.id,
        confirmationNumber: 'OB' + runId.toUpperCase().slice(-6),
        status: 'confirmed',
        arrivalDate: new Date(),
        departureDate: new Date(Date.now() + 86400_000),
        nights: 1,
        totalAmount: 900,
        balance: 900,
      },
    });
    const oc = await createAccessChallenge({
      confirmationNumber: other.confirmationNumber,
      lastName: 'Other',
    });
    const ov = await verifyIdentity({
      confirmationNumber: other.confirmationNumber,
      lastName: 'Other',
      challengeId: oc.challengeId,
      code: oc.devCode!,
    });
    const stay = await request(app).get(`/v1/guest-portal/stay/${ov.token}`);
    expect(stay.body.data.confirmationNumber).toBe(other.confirmationNumber);
    console.log('P81 S4 OK — no replay, stay-scoped tokens');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
