/* P90 — D2/D3 regression: socket token contract and reservation-room join
 * guard. D2: HS256 pin + typ/aud (M02 parity) on the socket verifier.
 * D3: token claims never grant room membership — the DB verifies tenant +
 * guest before the join.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { verifySocketToken } from '../../src/common/socket-auth.js';
import { canJoinReservationRoom } from '../../src/common/socket.js';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { env } from '../../src/common/env.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
const dbAvailable = await canConnectToDatabase();

describe('P90 socket token contract (D2)', () => {
  it('S1: alg:none forgery is rejected', () => {
    const forged = jwt.sign(
      { userId: 'u1', tenantId: 't1', role: 'owner', typ: 'access', aud: 'api' },
      '',
      { algorithm: 'none' }
    );
    expect(() => verifySocketToken(forged)).toThrow();
  });

  it('S2: HS256 token without typ/aud is rejected', () => {
    const legacy = jwt.sign({ userId: 'u1', tenantId: 't1', role: 'owner' }, env.JWT_SECRET, {
      algorithm: 'HS256',
    });
    expect(() => verifySocketToken(legacy)).toThrow();
  });

  it('S3: staff token with typ/aud verifies to identity', () => {
    const token = jwt.sign(
      { userId: 'u1', tenantId: 't1', email: 'a@b.c', role: 'owner', typ: 'access', aud: 'api' },
      env.JWT_SECRET,
      { algorithm: 'HS256' }
    );
    const id = verifySocketToken(token);
    expect(id.userId).toBe('u1');
    expect(id.role).toBe('owner');
  });

  it('S4: guest-portal token verifies; identity rides guestId', () => {
    const token = jwt.sign(
      {
        scope: 'guest-portal',
        reservationId: 'res1',
        guestId: 'g1',
        tenantId: 't1',
        typ: 'access',
        aud: 'api',
      },
      env.JWT_SECRET,
      { algorithm: 'HS256' }
    );
    const id = verifySocketToken(token);
    expect((id as any).guestReservationId).toBe('res1');
    expect(id.role).toBe('guest');
    expect(id.userId).toBe('g1');
  });
});

describe.runIf(dbAvailable)('P90 reservation room join guard (D3)', () => {
  const ctx: Record<string, any> = {};
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    const app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(app);
    ctx.tenantId = agent.tenantId;
    const agent2 = await mod.registerTestAgent(app);
    ctx.otherTenantId = agent2.tenantId;
    const prop = await prisma.property.create({
      data: { tenantId: ctx.tenantId, name: 'P90 Hotel', code: 'P90' + runId.toUpperCase() },
    });
    ctx.guest = await prisma.guest.create({
      data: {
        tenantId: ctx.tenantId,
        firstName: 'P90',
        lastName: 'Guest',
        email: 'p90-' + runId + '@example.com',
      },
    });
    ctx.res = await prisma.reservation.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: prop.id,
        guestId: ctx.guest.id,
        confirmationNumber: 'P90-RES-' + runId.toUpperCase(),
        status: 'confirmed',
        arrivalDate: new Date(),
        departureDate: new Date(Date.now() + 86400000),
        nights: 1,
        totalAmount: 1000,
        balance: 1000,
      },
    });
  }, 90000);

  it('S5: real reservation joins; wrong guest, missing, cross-tenant do not', async () => {
    expect(await canJoinReservationRoom(ctx.tenantId, ctx.guest.id, ctx.res.id)).toBe(true);
    expect(await canJoinReservationRoom(ctx.tenantId, 'someone-else', ctx.res.id)).toBe(false);
    expect(await canJoinReservationRoom(ctx.tenantId, ctx.guest.id, 'does-not-exist')).toBe(false);
    expect(await canJoinReservationRoom(ctx.otherTenantId, ctx.guest.id, ctx.res.id)).toBe(false);
  }, 60000);
});
