/* P80 — Batch-2 D7/§8.12: gift voucher liability.
 * Issuance requires a VERIFIED successful payment with an exact amount match
 * (replays by paymentRef return the existing voucher — no double liability);
 * redemption claims the status BEFORE crediting the folio (concurrent
 * redeems can never both post, posting failure compensates back to sold);
 * refund leaves the liability only from verified sales; the report balances.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { sell, redeem, refund, liability } from '../../src/modules/vouchers/vouchers.service.js';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
const ctx: Record<string, any> = {};

function withRequiredDefaults(model: string, base: Record<string, any>): Record<string, any> {
  const dm = (Prisma as any).dmmf.datamodel;
  const m = dm.models.find((x: any) => x.name === model);
  if (!m) throw new Error('model not found: ' + model);
  const out = { ...base };
  for (const f of m.fields) {
    if (
      f.isRequired &&
      f.kind === 'scalar' &&
      !f.relationName &&
      !f.hasDefaultValue &&
      f.name !== 'id' &&
      !f.isList &&
      !(f.name in out)
    ) {
      switch (f.type) {
        case 'String':
          out[f.name] = 'p80';
          break;
        case 'Int':
          out[f.name] = 1;
          break;
        case 'BigInt':
          out[f.name] = BigInt(1);
          break;
        case 'Boolean':
          out[f.name] = false;
          break;
        case 'DateTime':
          out[f.name] = new Date();
          break;
        default: {
          const e = dm.enums.find((x: any) => x.name === f.type);
          out[f.name] = e ? e.values[0].name : 0;
        }
      }
    }
  }
  return out;
}

async function seedPaidPayment(tag: string, amountMinor: number) {
  const reference = 'P80-' + tag + '-' + runId.toUpperCase();
  await prisma.payment.create({
    data: withRequiredDefaults('Payment', {
      tenantId: ctx.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      reservationId: ctx.res.id,
      reference,
      amountMinor,
      currency: 'ZAR',
      status: 'success',
    }),
  });
  return reference;
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  const agent = await mod.registerTestAgent(app);
  ctx.tenantId = agent.tenantId;
  ctx.prop = await prisma.property.create({
    data: {
      tenantId: agent.tenantId,
      name: 'GV',
      code: ('GV' + runId)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(-12),
    },
  });
  ctx.guest = await prisma.guest.create({
    data: { tenantId: agent.tenantId, firstName: 'GV', lastName: 'Guest' },
  });
  ctx.res = await prisma.reservation.create({
    data: {
      tenantId: agent.tenantId,
      propertyId: ctx.prop.id,
      guestId: ctx.guest.id,
      confirmationNumber: 'GV' + runId.toUpperCase().slice(-6),
      status: 'checked_in',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 86400_000),
      nights: 1,
      totalAmount: 1500,
      balance: 1500,
    },
  });
  ctx.folio = await prisma.folio.create({
    data: {
      tenantId: agent.tenantId,
      reservationId: ctx.res.id,
      totalCharges: 1500,
      totalPayments: 0,
      balance: 1500,
    },
  });
  await prisma.folioItem.create({
    data: {
      folioId: ctx.folio.id,
      type: 'room_charge',
      description: 'Stay',
      amount: 1500,
      consumedAt: new Date(),
    },
  });
  console.log('P80 seeded');
}, 90000);

describe('P80 voucher liability', () => {
  it('S1: verified sell issues liability; unverified and mismatched sells refused', async () => {
    const goodRef = await seedPaidPayment('s1', 15000);
    const voucher = await sell(ctx.tenantId, 'user-p80', {
      amount: 150,
      purchaserName: 'Patron',
      purchaserEmail: 'patron@example.com',
      paymentRef: goodRef,
    });
    expect(voucher.status).toBe('sold');
    expect(voucher.code).toMatch(/^VIM-/);

    let err: any = null;
    try {
      await sell(ctx.tenantId, 'user-p80', {
        amount: 150,
        purchaserName: 'Patron',
        purchaserEmail: 'patron@example.com',
        paymentRef: 'FAKE-REF-1',
      });
    } catch (e) {
      err = e;
    }
    expect(err, 'expected UNVERIFIED_PAYMENT').toBeTruthy();
    expect(err.code).toBe('UNVERIFIED_PAYMENT');

    const otherRef = await seedPaidPayment('s1b', 20000);
    err = null;
    try {
      await sell(ctx.tenantId, 'user-p80', {
        amount: 150,
        purchaserName: 'Patron',
        purchaserEmail: 'patron@example.com',
        paymentRef: otherRef,
      });
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('AMOUNT_MISMATCH');
    console.log('P80 S1 OK — verified issuance enforced');
  }, 60000);

  it('S2: replay by paymentRef returns the same voucher, no double liability', async () => {
    const ref = await seedPaidPayment('s2', 9900);
    const first = await sell(ctx.tenantId, 'user-p80', {
      amount: 99,
      purchaserName: 'Patron',
      purchaserEmail: 'patron@example.com',
      paymentRef: ref,
    });
    const second = await sell(ctx.tenantId, 'user-p80', {
      amount: 99,
      purchaserName: 'Patron',
      purchaserEmail: 'patron@example.com',
      paymentRef: ref,
    });
    expect(second.id).toBe(first.id);
    const count = await prisma.giftVoucher.count({
      where: { tenantId: ctx.tenantId, paymentRef: ref },
    });
    expect(count).toBe(1);
    console.log('P80 S2 OK — replay-safe issuance');
  }, 60000);

  it('S3: redeem claims first, credits folio once, double redeem refused', async () => {
    const ref = await seedPaidPayment('s3', 12500);
    const voucher = await sell(ctx.tenantId, 'user-p80', {
      amount: 125,
      purchaserName: 'Patron',
      purchaserEmail: 'patron@example.com',
      paymentRef: ref,
    });
    const redeemed = await redeem(ctx.tenantId, voucher.code, ctx.folio.id);
    expect(redeemed.status).toBe('redeemed');
    expect(redeemed.redeemedFolioId).toBe(ctx.folio.id);

    const folio = await prisma.folio.findFirst({ where: { id: ctx.folio.id } });
    expect(Number(folio.totalPayments)).toBe(125);
    const item = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(item).toBeTruthy();

    let err: any = null;
    try {
      await redeem(ctx.tenantId, voucher.code, ctx.folio.id);
    } catch (e) {
      err = e;
    }
    expect(err && err.code).toBe('ALREADY_REDEEMED');
    console.log('P80 S3 OK — claim-first redemption');
  }, 60000);

  it('S4: refund leaves liability only from verified sales; report balances', async () => {
    const ref = await seedPaidPayment('s4', 5000);
    const voucher = await sell(ctx.tenantId, 'user-p80', {
      amount: 50,
      purchaserName: 'Patron',
      purchaserEmail: 'patron@example.com',
      paymentRef: ref,
    });
    const refunded = await refund(ctx.tenantId, voucher.id, 'purchaser requested');
    expect(refunded.status).toBe('refunded');

    const rep = await liability(ctx.tenantId);
    expect(rep.check).toBeCloseTo(rep.soldAmount - rep.redeemedAmount - rep.refundedAmount, 6);
    expect(rep.refundedAmount).toBeGreaterThanOrEqual(50);
    console.log('P80 S4 OK — liability balances, refund audited');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});
