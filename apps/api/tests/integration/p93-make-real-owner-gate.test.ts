/* P93 — A9: POST /v1/onboarding-progress/make-real is owner-only and
 * audited. Authentication alone must not carry the demo→real transition.
 * S1: staff role → 403, denial audited with the actor.
 * S2: owner → 200, isDemo cleared, transition audited with the actor.
 * S3: repeat call → 400 and exactly one success-audit row.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();

describe.runIf(dbAvailable)('P93 make-real owner gate (A9)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(app);
    ctx.tenantId = agent.tenantId;
    ctx.ownerToken = agent.token;
    ctx.ownerId = agent.userId;
    // the route gates on user.role directly — pin the caller to owner
    await prisma.user.updateMany({
      where: { id: agent.userId },
      data: { role: 'owner' },
    });
    await prisma.tenant.update({ where: { id: agent.tenantId }, data: { isDemo: true } });

    const staffEmail = `p93-staff-${runId}@example.com`;
    const password = 'p93-' + runId.slice(-8);
    await request(app)
      .post('/v1/users')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ email: staffEmail, firstName: 'P93', lastName: 'Staff', password, role: 'staff' });
    const tenantRow = await prisma.tenant.findFirst({ where: { id: agent.tenantId } });
    const lg = await request(app)
      .post('/auth/login')
      .send({ tenantSlug: tenantRow?.slug ?? 'test', email: staffEmail, password });
    ctx.staffToken = (lg.body?.data ?? lg.body)?.token;
    const staff = await prisma.user.findFirst({ where: { email: staffEmail } });
    ctx.staffId = staff?.id;
  }, 90000);

  it('S1: staff role is refused (403) and the denial is audited', async () => {
    const r = await request(app)
      .post('/v1/onboarding-progress/make-real')
      .set({ Authorization: 'Bearer ' + ctx.staffToken });
    expect(r.status).toBe(403);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.tenantId, action: 'tenant_make_real_denied' },
    });
    expect(audit).toBeTruthy();
    // actor recorded regardless of the audit schema's exact field names
    expect(JSON.stringify(audit)).toContain(ctx.staffId);
  }, 60000);

  it('S2: owner flips demo→real and the transition is audited', async () => {
    const r = await request(app)
      .post('/v1/onboarding-progress/make-real')
      .set({ Authorization: 'Bearer ' + ctx.ownerToken });
    expect(r.status).toBe(200);
    expect(r.body.data.madeReal).toBe(true);
    const tenant = await prisma.tenant.findFirst({ where: { id: ctx.tenantId } });
    expect(tenant.isDemo).toBe(false);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.tenantId, action: 'tenant_make_real' },
    });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).toContain(ctx.ownerId);
  }, 60000);

  it('S3: repeat call is a clean 400 with exactly one success-audit row', async () => {
    const r = await request(app)
      .post('/v1/onboarding-progress/make-real')
      .set({ Authorization: 'Bearer ' + ctx.ownerToken });
    expect(r.status).toBe(400);
    expect(
      await prisma.auditLog.count({
        where: { tenantId: ctx.tenantId, action: 'tenant_make_real' },
      })
    ).toBe(1);
  }, 60000);
});
