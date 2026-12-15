/* P85 — D5 regression: staff refund must post a POSITIVE reversal entry.
 * Payment 100 lowers balance to 4900/totalPayments 100; refund 40 must raise
 * balance to 4940, lower totalPayments to 60, and record a +40 refund item.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { postPayment } from '../../src/modules/folios/folios.service.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();

describe.runIf(dbAvailable)('P85 refund sign (D5)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    ctx.app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(ctx.app);
    ctx.tenantId = agent.tenantId;
    ctx.userId = agent.userId;
    const prop = await prisma.property.create({
      data: { tenantId: ctx.tenantId, name: 'P85 Hotel', code: 'P85' + runId.toUpperCase() },
    });
    const g = await prisma.guest.create({
      data: {
        tenantId: ctx.tenantId,
        firstName: 'P85',
        lastName: 'Guest',
        email: 'p85-' + runId + '@example.com',
      },
    });
    const res = await prisma.reservation.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: prop.id,
        guestId: g.id,
        confirmationNumber: 'P85-RES-' + runId.toUpperCase(),
        status: 'confirmed',
        arrivalDate: new Date(),
        departureDate: new Date(Date.now() + 86400000),
        nights: 1,
        totalAmount: 5000,
        balance: 5000,
      },
    });
    const folio = await prisma.folio.create({
      data: { tenantId: ctx.tenantId, reservationId: res.id, balance: 5000, totalCharges: 5000 },
    });
    ctx.folioId = folio.id;
  }, 90000);

  it('S1: refund posts a positive reversal and moves totals the right way', async () => {
    await postPayment(ctx.tenantId, ctx.userId, {
      folioId: ctx.folioId,
      amount: 100,
      type: 'payment',
      method: 'cash',
      reference: 'P85-PAY-1',
    });
    await postPayment(ctx.tenantId, ctx.userId, {
      folioId: ctx.folioId,
      amount: 40,
      type: 'refund',
      method: 'cash',
      reference: 'P85-REF-1',
    });
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folioId } });
    expect(Number(folio.balance)).toBe(4940);
    expect(Number(folio.totalPayments)).toBe(60);
    const items = await prisma.folioItem.findMany({
      where: { folioId: ctx.folioId, type: 'refund' },
    });
    expect(items).toHaveLength(1);
    expect(Number(items[0].amount)).toBe(40);
  }, 60000);

  afterAll(async () => {
    await prisma.$disconnect();
  });
});
