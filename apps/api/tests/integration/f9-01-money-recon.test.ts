/* F9-01 — money reconciliation (red-first).
 * Chokepoint consolidation: every tender (cash/card/bank_transfer/check/
 * voucher/refund) + the EFT-proof approval post through the Payment
 * chokepoint (a Payment row + the single folio posting path).
 * Minor-unit normalisation: folio/tender/proof API responses expose
 * amountMinor; major Decimals never cross the boundary; postCharge and the
 * TOMSA levy honour the p88 integer-minor contract; the stay-phase "Pay R"
 * label formats from balanceMinor.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const FOLIOS = '/v1/folios';
const PROOFS = '/v1/payment-proofs';

let app: any;
let agent: any;
const ctx: Record<string, any> = {};

const H = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f901-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: {
      tenantId: t,
      name: 'F9-01 Hotel',
      code: `${run}P`.toUpperCase().slice(-12),
      tomsaLevyEnabled: true,
      tomsaLevyPct: 1,
    },
  });
  const guest = await prisma.guest.create({ data: { tenantId: t, firstName: 'F9', lastName: 'One' } });
  const res = await prisma.reservation.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      guestId: guest.id,
      confirmationNumber: `${run.toUpperCase()}-R1`,
      status: 'checked_in',
      arrivalDate: new Date('2027-08-01'),
      departureDate: new Date('2027-08-03'),
      nights: 2,
      totalAmount: 300,
      balance: 300,
    },
  });
  const folio = await prisma.folio.create({
    data: { tenantId: t, reservationId: res.id, status: 'open', balance: 300, totalCharges: 300 },
  });
  ctx.t = t;
  ctx.prop = prop;
  ctx.res = res;
  ctx.folio = folio;
}, 120_000);

afterAll(async () => {
  if (agent?.tenantId) await prisma.tenant.delete({ where: { id: agent.tenantId } }).catch(() => {});
  await prisma.$disconnect();
});

describe('chokepoint consolidation — every tender posts a Payment row', () => {
  it('1. cash tender (integer minor) moves the folio by exactly R150 once', async () => {
    const key = `f901-cash-${Date.now()}`;
    const r = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/payments`)
      .set(H(agent.token))
      .set('Idempotency-Key', key)
      .send({ type: 'cash', amount: 15000, description: 'F9-01 cash settle' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(150); // exactly R150.00, not R15 000
    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.t, folioId: ctx.folio.id, amountMinor: 15000 },
    });
    expect(payment).toBeTruthy();
    expect(payment?.status).toBe('success');
    expect(payment?.postedToFolio).toBe(true);

    const replay = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/payments`)
      .set(H(agent.token))
      .set('Idempotency-Key', key)
      .send({ type: 'cash', amount: 15000, description: 'F9-01 cash settle' });
    expect(replay.status).toBe(201);
    const folio2 = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio2?.balance)).toBe(150);
    const payments = await prisma.payment.count({
      where: { tenantId: ctx.t, folioId: ctx.folio.id, amountMinor: 15000 },
    });
    expect(payments).toBe(1);
  }, 60_000);

  it('2. card / bank_transfer / check tenders each post through the chokepoint', async () => {
    for (const type of ['card', 'bank_transfer', 'check']) {
      const r = await request(app)
        .post(`${FOLIOS}/${ctx.folio.id}/payments`)
        .set(H(agent.token))
        .send({ type, amount: 1000, reference: `F9-${type}` });
      expect(r.status, `${type}: ${JSON.stringify(r.body)}`).toBe(201);
    }
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(120); // 150 - 3×R10.00
    const rows = await prisma.payment.count({
      where: { tenantId: ctx.t, folioId: ctx.folio.id },
    });
    expect(rows).toBe(4); // cash + 3 tenders, no folio bypass
  }, 60_000);

  it('3. refund tender credits the folio back (negative posting)', async () => {
    const r = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/payments`)
      .set(H(agent.token))
      .send({ type: 'refund', amount: 5000, description: 'F9-01 refund' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(170); // 120 + R50.00
    const item = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'refund' },
    });
    expect(item).toBeTruthy();
    expect(Number(item?.amount)).toBe(-50); // refunds store a negative major leg
  }, 60_000);

  it('4. voucher redemption posts through the chokepoint', async () => {
    // Selling requires a verified payment reference — seed the gateway row.
    const paymentRef = `F901-VPAY-${Date.now()}`;
    await prisma.payment.create({
      data: {
        tenantId: ctx.t,
        reference: paymentRef,
        amountMinor: 2500,
        currency: 'ZAR',
        type: 'card',
        status: 'success',
      },
    });
    const sell = await request(app)
      .post('/v1/vouchers/sell')
      .set(H(agent.token))
      .send({
        amount: 25,
        currency: 'ZAR',
        purchaserName: 'F9 One',
        purchaserEmail: 'f901@ev.test',
        paymentRef,
      });
    expect(sell.status, JSON.stringify(sell.body)).toBe(201);
    const code = sell.body?.data?.code;

    const redeem = await request(app)
      .post('/v1/vouchers/redeem')
      .set(H(agent.token))
      .send({ code, folioId: ctx.folio.id });
    expect(redeem.status, JSON.stringify(redeem.body)).toBe(200);

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(145); // 170 - R25.00
    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.t, folioId: ctx.folio.id, amountMinor: 2500 },
    });
    expect(payment).toBeTruthy();
  }, 60_000);

  it('5. EFT-proof approval posts through the chokepoint (F7-03 G2 composition)', async () => {
    const proof = await request(app)
      .post(PROOFS)
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, amount: 30, reference: 'F901-POP' });
    expect(proof.status, JSON.stringify(proof.body)).toBe(201);

    const verify = await request(app)
      .post(`${PROOFS}/${proof.body.data.id}/verify`)
      .set(H(agent.token))
      .send({ folioId: ctx.folio.id });
    expect(verify.status, JSON.stringify(verify.body)).toBe(200);

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(115); // 145 - R30.00
    const payment = await prisma.payment.findFirst({
      where: { tenantId: ctx.t, folioId: ctx.folio.id, amountMinor: 3000 },
    });
    expect(payment).toBeTruthy();
    const replay = await request(app)
      .post(`${PROOFS}/${proof.body.data.id}/verify`)
      .set(H(agent.token))
      .send({ folioId: ctx.folio.id });
    expect(replay.status).toBe(409);
  }, 60_000);
});

describe('minor-unit normalisation at the API boundary', () => {
  it('6. postCharge honours the integer-minor contract; TOMSA levies in minor', async () => {
    const charge = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/charges`)
      .set(H(agent.token))
      .send({ type: 'incidental', description: 'F9 spa', amount: 5500 });
    expect(charge.status, JSON.stringify(charge.body)).toBe(201);
    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(170); // 115 + R55.00 — minor treated as minor

    // TOMSA: room_charge 10000 minor on a levy-enabled property → R1.00 levy.
    const room = await request(app)
      .post(`${FOLIOS}/${ctx.folio.id}/charges`)
      .set(H(agent.token))
      .send({ type: 'room_charge', description: 'F9 night', amount: 10000 });
    expect(room.status, JSON.stringify(room.body)).toBe(201);
    const levy = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'tomsa_levy' },
    });
    expect(levy).toBeTruthy();
    expect(Number(levy?.amount)).toBe(1);
  }, 60_000);

  it('7. charge-to-room: amountMinor passes straight; legacy amount converts', async () => {
    const modern = await request(app)
      .post(`${FOLIOS}/charge-to-room`)
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, description: 'F9 minor charge', amountMinor: 4400, currency: 'ZAR' });
    expect(modern.status, JSON.stringify(modern.body)).toBe(200);
    expect(modern.body?.data?.amountMinor).toBe(4400);

    const legacy = await request(app)
      .post(`${FOLIOS}/charge-to-room`)
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, description: 'F9 legacy charge', amount: 7, currency: 'ZAR' });
    expect(legacy.status, JSON.stringify(legacy.body)).toBe(200);
    expect(legacy.body?.data?.amountMinor).toBe(700); // legacy major converted once
  }, 60_000);

  it('8. folio responses expose amountMinor and never major Decimals', async () => {
    const detail = await request(app).get(`${FOLIOS}/${ctx.folio.id}`).set(H(agent.token));
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    const f = detail.body.data;
    expect(f.balanceMinor).toBe(32200); // 322.00 after the full tender/charge journey
    expect(f.totalChargesMinor).toBe(30000 + 5500 + 10000 + 100 + 4400 + 700);
    expect(f.balance).toBeUndefined();
    expect(f.totalCharges).toBeUndefined();
    expect(f.totalPayments).toBeUndefined();
    const anyItem = (f.items ?? []).find((i: any) => i.amountMinor != null);
    expect(anyItem).toBeTruthy();
    expect(anyItem.amount).toBeUndefined();
  }, 60_000);

  it('8b. tenders on a closed folio are rejected with 409', async () => {
    const closed = await prisma.folio.create({
      data: { tenantId: ctx.t, reservationId: ctx.res.id, status: 'closed', balance: 0 },
    });
    const r = await request(app)
      .post(`${FOLIOS}/${closed.id}/payments`)
      .set(H(agent.token))
      .send({ type: 'cash', amount: 1000 });
    expect(r.status).toBe(409);
  }, 60000);

  it('9. payment-proofs responses expose amountMinor, not amount', async () => {
    const list = await request(app).get(PROOFS).set(H(agent.token));
    expect(list.status).toBe(200);
    const proof = (list.body.data ?? []).find((p: any) => p.reference === 'F901-POP');
    expect(proof).toBeTruthy();
    expect(proof.amountMinor).toBe(3000);
    expect(proof.amount).toBeUndefined();
  }, 60_000);

  it('10. stay-phase Pay label formats from balanceMinor (no toFixed debt)', async () => {
    const { deriveStayPhase } = await import('../../src/modules/guest-portal/stay-phase.js');
    const r = deriveStayPhase({
      status: 'checked_in',
      departureDate: new Date('2027-08-02'),
      roomReady: true,
      balanceMinor: 15000,
      businessDate: new Date('2027-08-02'),
    });
    expect(r.phase).toBe('departure');
    expect(r.primaryAction.label.replace(/\s/g, ' ')).toBe('Pay R 150,00 & check out');
  }, 60_000);
});
