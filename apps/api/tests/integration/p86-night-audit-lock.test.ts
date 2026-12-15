/* P86 — D10 regression: two concurrent night-audit starts for the same
 * property+date must produce exactly one run; the loser gets a 409 and no
 * second audit row is ever created.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { runNightAudit } from '../../src/modules/night-audit/night-audit.service.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();

describe.runIf(dbAvailable)('P86 night-audit start serialization (D10)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    ctx.app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(ctx.app);
    ctx.tenantId = agent.tenantId;
    ctx.userId = agent.userId;
    const prop = await prisma.property.create({
      data: { tenantId: ctx.tenantId, name: 'P86 Hotel', code: 'P86' + runId.toUpperCase() },
    });
    ctx.propertyId = prop.id;
    ctx.auditDate = new Date('2030-01-01T00:00:00.000Z');
  }, 90000);

  it('S1: concurrent starts — exactly one runs, the other 409s', async () => {
    const input = {
      propertyId: ctx.propertyId,
      auditDate: ctx.auditDate,
      autoPostRoomCharges: false,
      verifyBalances: false,
      generateReports: false,
      closeDay: false,
      processNoShows: false,
      updateRoomStatuses: false,
      loadRatesForNewDate: false,
    };
    const [a, b] = await Promise.allSettled([
      runNightAudit(ctx.tenantId, ctx.userId, input),
      runNightAudit(ctx.tenantId, ctx.userId, input),
    ]);
    const settled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');
    if (rejected.length > 0) {
      console.log(
        'P86 rejection reasons:',
        rejected.map((r) => String((r as PromiseRejectedResult).reason))
      );
    }
    expect(settled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason: any = (rejected[0] as PromiseRejectedResult).reason;
    expect(reason.statusCode).toBe(409);
    const audits = await prisma.nightAudit.count({
      where: { tenantId: ctx.tenantId, propertyId: ctx.propertyId, auditDate: ctx.auditDate },
    });
    expect(audits).toBe(1);
  }, 60000);
});
