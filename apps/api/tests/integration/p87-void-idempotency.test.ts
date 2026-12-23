/* P87 — D6 regression: charge reversal is exactly-once.
 * S1: single reverse restores balance, writes one linked adjustment.
 * S2: reversing the same charge again 409s, totals unchanged.
 * S3: two concurrent reversals — exactly one wins, one adjustment row.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { postCharge, reverseCharge } from '../../src/modules/folios/folios.service.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();

describe.runIf(dbAvailable)('P87 void idempotency (D6)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    ctx.app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(ctx.app);
    ctx.tenantId = agent.tenantId;
    ctx.userId = agent.userId;
    const prop = await prisma.property.create({
      data: { tenantId: ctx.tenantId, name: 'P87 Hotel', code: 'P87' + runId.toUpperCase() },
    });
    const g = await prisma.guest.create({
      data: {
        tenantId: ctx.tenantId,
        firstName: 'P87',
        lastName: 'Guest',
        email: 'p87-' + runId + '@example.com',
      },
    });
    const res = await prisma.reservation.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: prop.id,
        guestId: g.id,
        confirmationNumber: 'P87-RES-' + runId.toUpperCase(),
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

  it('S1: one reversal restores balance and links the adjustment', async () => {
    const charge = await postCharge(ctx.tenantId, ctx.folioId, {
      type: 'incidental',
      description: 'P87 minibar',
      amount: 10000, // F9-01: integer minor units
      quantity: 1,
    });
    const reversal = await reverseCharge(ctx.tenantId, ctx.folioId, charge.id, 'guest dispute');
    expect(Number(reversal.amount)).toBe(-100);
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folioId } });
    expect(Number(folio.balance)).toBe(5000);
    expect(Number(folio.totalCharges)).toBe(5000);
    const linked = await prisma.folioItem.findMany({
      where: { folioId: ctx.folioId, rebateOfId: charge.id },
    });
    expect(linked).toHaveLength(1);
  }, 60000);

  it('S2: reversing the same charge twice 409s and totals stay put', async () => {
    const charge = await postCharge(ctx.tenantId, ctx.folioId, {
      type: 'incidental',
      description: 'P87 late fee',
      amount: 50,
      quantity: 1,
    });
    await reverseCharge(ctx.tenantId, ctx.folioId, charge.id, 'staff error');
    await expect(
      reverseCharge(ctx.tenantId, ctx.folioId, charge.id, 'double attempt')
    ).rejects.toMatchObject({ statusCode: 409 });
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folioId } });
    expect(Number(folio.balance)).toBe(5000);
    const linked = await prisma.folioItem.findMany({
      where: { folioId: ctx.folioId, rebateOfId: charge.id },
    });
    expect(linked).toHaveLength(1);
  }, 60000);

  it('S3: concurrent double-reverse — exactly one wins', async () => {
    const charge = await postCharge(ctx.tenantId, ctx.folioId, {
      type: 'incidental',
      description: 'P87 valet',
      amount: 80,
      quantity: 1,
    });
    const [a, b] = await Promise.allSettled([
      reverseCharge(ctx.tenantId, ctx.folioId, charge.id, 'race A'),
      reverseCharge(ctx.tenantId, ctx.folioId, charge.id, 'race B'),
    ]);
    const settled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');
    expect(settled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    await expect(
      Promise.reject((rejected[0] as PromiseRejectedResult).reason)
    ).rejects.toMatchObject({ statusCode: 409 });
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folioId } });
    expect(Number(folio.balance)).toBe(5000);
    const linked = await prisma.folioItem.findMany({
      where: { folioId: ctx.folioId, rebateOfId: charge.id },
    });
    expect(linked).toHaveLength(1);
  }, 60000);
});
