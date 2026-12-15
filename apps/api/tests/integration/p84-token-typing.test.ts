/* apps/api/tests/integration/p84-token-typing.test.ts
 * M02 / D1+D17 regression: typed access tokens.
 * S1 valid access token authorizes; S2 same-secret token with a non-access
 * typ is rejected; S3 alg:none forgery is rejected (algorithm pin).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { Express } from 'express';
import { canConnectToDatabase } from '../helpers/prisma.js';
import { env } from '../../src/common/env.js';

const dbAvailable = await canConnectToDatabase();

describe.runIf(dbAvailable)('P84 token typing (D1/D17)', () => {
  let app: Express;
  let agent: { token: string; tenantId: string; userId: string; email: string };

  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    app = mod.buildTestApp?.() ?? mod.app;
    agent = await mod.registerTestAgent(app);
  });

  it('S1: a valid access token authorizes', async () => {
    const res = await request(app)
      .get('/auth/permissions')
      .set('Authorization', 'Bearer ' + agent.token);
    expect(res.status).toBe(200);
  });

  it('S2: same-secret token with typ setup is rejected (401)', async () => {
    const forged = jwt.sign(
      {
        userId: agent.userId,
        tenantId: agent.tenantId,
        email: agent.email,
        role: 'owner',
        typ: 'setup',
      },
      env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '15m' }
    );
    const res = await request(app)
      .get('/auth/permissions')
      .set('Authorization', 'Bearer ' + forged);
    expect(res.status).toBe(401);
  });

  it('S3: alg:none forgery is rejected (D17 algorithm pin)', async () => {
    const forged = jwt.sign(
      {
        userId: agent.userId,
        tenantId: agent.tenantId,
        email: agent.email,
        role: 'owner',
        typ: 'access',
      },
      '',
      { algorithm: 'none' }
    );
    const res = await request(app)
      .get('/auth/permissions')
      .set('Authorization', 'Bearer ' + forged);
    expect(res.status).toBe(401);
  });
});
