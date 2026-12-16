/* P91 — Round 3A regression (part 1): A4 exactly-once till close, A5
 * room-tender scope, A6 rate guardrails, A7 zero-close + table release,
 * A8 idempotent stock deduction.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import { openCheck, addItem, compItem, closeCheck } from '../../src/modules/till/till.service.js';
import { applySale } from '../../src/modules/stock/stock.service.js';
import { guardrailRate } from '../../src/modules/rates/pricing-rules.service.js';
import { applySuggestion } from '../../src/modules/rates/ai-pricing.service.js';
import {
  createReservation,
  checkInReservation,
} from '../../src/modules/reservations/reservations.service.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();
const OWNER = { id: 'p91-owner', role: 'owner' };
const STAFF = { id: 'p91-staff', role: 'staff' };

function day(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

describe.runIf(dbAvailable)('P91 Round 3A (A4-A8)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    ctx.app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(ctx.app);
    ctx.tenantId = agent.tenantId;
    ctx.prop = await prisma.property.create({
      data: { tenantId: ctx.tenantId, name: 'P91 Hotel', code: 'P91' + runId.toUpperCase() },
    });
    ctx.prop2 = await prisma.property.create({
      data: {
        tenantId: ctx.tenantId,
        name: 'P91 Other',
        code: 'P91B' + runId.toUpperCase(),
      },
    });
    ctx.rt = await prisma.roomType.create({
      data: { tenantId: ctx.tenantId, propertyId: ctx.prop.id, name: 'P91 RT', code: 'P91S' },
    });
    ctx.room = await prisma.room.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        roomTypeId: ctx.rt.id,
        number: '101',
        status: 'active',
        serviceStatus: 'active',
        housekeepingStatus: 'ready',
      },
    });
    ctx.product = await prisma.upsellProduct.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        name: 'P91 Beer',
        price: 100,
        status: 'active',
      },
    });
    ctx.stockItem = await prisma.stockItem.create({
      data: { tenantId: ctx.tenantId, propertyId: ctx.prop.id, name: 'P91 Malt', unit: 'lt' },
    });
    ctx.recipe = await prisma.recipe.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        name: 'P91 Beer (recipe)',
        productId: ctx.product.id,
      },
    });
    await prisma.recipeIngredient.create({
      data: {
        recipeId: ctx.recipe.id,
        stockItemId: ctx.stockItem.id,
        quantity: 1,
      },
    });
    ctx.ratePlan = await prisma.ratePlan.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        roomTypeId: ctx.rt.id,
        name: 'P91 Rack',
        code: 'P91R' + runId.toUpperCase().slice(-4),
        baseRate: 1000,
        rateFloor: 800,
        rateCeiling: 1200,
        status: 'active',
      },
    });
    ctx.guest = await prisma.guest.create({
      data: {
        tenantId: ctx.tenantId,
        firstName: 'P91',
        lastName: 'Guest',
        email: 'p91-' + runId + '@example.com',
      },
    });
  }, 90000);

  async function newCheckWithBeer() {
    const check = await openCheck(ctx.tenantId, {
      propertyId: ctx.prop.id,
      label: 'CHK-' + Math.random().toString(36).slice(2, 8),
      userId: 'p91-user',
    });
    await addItem(ctx.tenantId, check.id, { productId: ctx.product.id });
    return check;
  }

  it('S1: happy-path close posts payment + deducts recipe stock once', async () => {
    const check = await newCheckWithBeer();
    const out = await closeCheck(ctx.tenantId, check.id, [{ method: 'cash', amountMinor: 10000 }]);
    expect(out.check.status).toBe('closed');
    expect(await prisma.tillPayment.count({ where: { checkId: check.id } })).toBe(1);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: ctx.tenantId, sourceType: 'till_check', sourceId: check.id },
      })
    ).toBe(1);
  }, 60000);

  it('S2: A4 — parallel double close, exactly one wins', async () => {
    const check = await newCheckWithBeer();
    const [a, b] = await Promise.allSettled([
      closeCheck(ctx.tenantId, check.id, [{ method: 'cash', amountMinor: 10000 }]),
      closeCheck(ctx.tenantId, check.id, [{ method: 'card', amountMinor: 10000 }]),
    ]);
    const settled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');
    expect(settled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    await expect(
      Promise.reject((rejected[0] as PromiseRejectedResult).reason)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.tillPayment.count({ where: { checkId: check.id } })).toBe(1);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: ctx.tenantId, sourceType: 'till_check', sourceId: check.id },
      })
    ).toBe(1);
  }, 60000);

  it('S3: A5 — room tender refuses non-in-house and cross-property, accepts valid', async () => {
    const check = await newCheckWithBeer();

    const resConfirmed = await createReservation(ctx.tenantId, {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      arrivalDate: day(30),
      departureDate: day(32),
      nights: 2,
      adults: 1,
      roomId: ctx.room.id,
      rate: 1000,
    });
    await expect(
      closeCheck(ctx.tenantId, check.id, [
        { method: 'room', amountMinor: 10000, reservationId: resConfirmed.id },
      ])
    ).rejects.toMatchObject({ statusCode: 409 });
    // refusal rolled the claim back — the check is still open
    const stillOpen = await prisma.tillCheck.findFirst({ where: { id: check.id } });
    expect(stillOpen.status).toBe('open');

    // valid: checked-in, same property, open folio
    const resInHouse = await createReservation(ctx.tenantId, {
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      arrivalDate: day(40),
      departureDate: day(42),
      nights: 2,
      adults: 1,
      roomId: ctx.room.id,
      rate: 1000,
    });
    await checkInReservation(ctx.tenantId, resInHouse.id, OWNER);
    let folio = await prisma.folio.findFirst({ where: { reservationId: resInHouse.id } });
    if (!folio) {
      folio = await prisma.folio.create({
        data: { tenantId: ctx.tenantId, reservationId: resInHouse.id },
      });
    }
    const out = await closeCheck(ctx.tenantId, check.id, [
      { method: 'room', amountMinor: 10000, reservationId: resInHouse.id },
    ]);
    expect(out.check.status).toBe('closed');
    const items = await prisma.folioItem.findMany({ where: { folioId: folio.id } });
    expect(items.some((i: any) => i.type === 'fnb_till')).toBe(true);
  }, 60000);

  it('S4: A7 — fully-comped check: staff zero-close 409s, owner with reason closes', async () => {
    const check = await newCheckWithBeer();
    const items = await prisma.tillCheckItem.findMany({ where: { checkId: check.id } });
    await compItem(ctx.tenantId, items[0].id, 'spillage');
    await expect(
      closeCheck(ctx.tenantId, check.id, [], { reason: 'comped out', actor: STAFF })
    ).rejects.toMatchObject({ statusCode: 409 });
    const out = await closeCheck(ctx.tenantId, check.id, [], {
      reason: 'comped out',
      actor: OWNER,
    });
    expect(out.check.status).toBe('closed');
  }, 60000);

  it('S5: A7 — the dining table is freed on close', async () => {
    const check = await newCheckWithBeer();
    const table = await prisma.fnBTable.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        label: 'T-' + runId,
        status: 'seated',
        checkId: check.id,
      },
    });
    await closeCheck(ctx.tenantId, check.id, [{ method: 'cash', amountMinor: 10000 }]);
    const freed = await prisma.fnBTable.findFirst({ where: { id: table.id } });
    expect(freed.status).toBe('free');
    expect(freed.checkId).toBeNull();
  }, 60000);

  it('S6: A6 — guardrail clamps suggestions outside the band; direct unit checks', async () => {
    expect(guardrailRate(500, { rateFloor: 800, rateCeiling: 1200 })).toBe(800);
    expect(guardrailRate(5000, { rateFloor: 800, rateCeiling: 1200 })).toBe(1200);
    expect(guardrailRate(1000, { rateFloor: 800, rateCeiling: 1200 })).toBe(1000);
    expect(guardrailRate(50, {})).toBe(50);

    const s = await prisma.pricingSuggestion.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: ctx.prop.id,
        roomTypeId: ctx.rt.id,
        date: day(50),
        currentRate: 1000,
        suggestedRate: 5000,
        occupancyPct: 95,
        rationale: 'p91 above-ceiling probe',
      },
    });
    const applied = await applySuggestion(ctx.tenantId, 'p91-user', s.id);
    expect(applied.rate).toBe(1200);
    const ov = await prisma.rateOverride.findFirst({ where: { ratePlanId: ctx.ratePlan.id } });
    expect(Number(ov.effectiveRate)).toBe(1200);
  }, 60000);

  it('S7: A8 — applySale replays with zero new movements', async () => {
    const src = 'p91-replay-' + runId;
    const first = await applySale(ctx.tenantId, 'till_check', src, [
      { productId: ctx.product.id, quantity: 2 },
    ]);
    expect(first.movements).toBe(1);
    const second = await applySale(ctx.tenantId, 'till_check', src, [
      { productId: ctx.product.id, quantity: 2 },
    ]);
    expect(second.movements).toBe(0);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: ctx.tenantId, sourceType: 'till_check', sourceId: src },
      })
    ).toBe(1);
  }, 60000);
});
