/* F7-03 — check-in / key / billing / split composition (red-first).
 * G1 guest payment-proof upload (new portal route) · G2 transactional verify ·
 * G3 preauth hardening (property proof, bounded partial capture, explicit
 * folio, reasons + audit, guest holds projection) · G4 key registry
 * (reservation tenancy, audit, expiry/void) · G5 scoped document signature +
 * file tenancy proof · G6 split correctness (explicit folio, decline reason,
 * true second-folio split, staff inbox) · cross-property denial + double-submit
 * replay safety. Money stays on the existing folio ledger units (F9-01 debt
 * untouched — G2 only makes the two writes atomic).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const GP = '/v1/guest-portal';
const PP = '/v1/payment-proofs';

let app: any;
let agent: any; // T1 owner
let agent2: any; // T2 owner (cross-property)
const ctx: Record<string, any> = {};

const ARRIVE = '2027-05-10';
const DEPART = '2027-05-13';

const H = (t: string) => ({ Authorization: `Bearer ${t}` });
const B64 = Buffer.from('f7-03 proof of payment bytes').toString('base64');

async function portalToken(reservationId: string, tenantId: string): Promise<string> {
  const jwt = (await import('jsonwebtoken')).default;
  // The app verifies with env.JWT_SECRET — in test that is .env.test's secret
  // (already in process.env), NOT apps/api/.env's.
  let secret = process.env.JWT_SECRET;
  if (!secret) {
    const fs = await import('fs');
    secret = fs.readFileSync('.env', 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1]?.trim();
  }
  if (!secret) throw new Error('JWT_SECRET missing');
  return jwt.sign(
    { reservationId, tenantId, scope: 'guest-portal', typ: 'access', aud: 'api' },
    secret
  );
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  agent2 = await mod.registerTestAgent(app);
  const t = agent.tenantId;
  const run = `f703-${Date.now().toString(36)}`;

  const prop = await prisma.property.create({
    data: { tenantId: t, name: 'F7-03 Hotel', code: `${run}P`.toUpperCase().slice(-12) },
  });
  const prop2 = await prisma.property.create({
    data: { tenantId: t, name: 'F7-03 Other', code: `${run}Q`.toUpperCase().slice(-12) },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t, propertyId: prop.id, name: 'F703 RT', code: `${run}RT`.toUpperCase().slice(-10) },
  });
  const room = await prisma.room.create({
    data: { tenantId: t, propertyId: prop.id, roomTypeId: rt.id, number: 'F701' },
  });
  const plan = await prisma.ratePlan.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      roomTypeId: rt.id,
      name: 'F703 BAR',
      code: `${run}BAR`.toUpperCase().slice(-10),
      baseRate: 1000,
      status: 'active',
    },
  });
  const guest = await prisma.guest.create({ data: { tenantId: t, firstName: 'F7', lastName: 'Three' } });
  const res = await prisma.reservation.create({
    data: {
      tenantId: t,
      propertyId: prop.id,
      guestId: guest.id,
      confirmationNumber: `${run.toUpperCase()}-R1`,
      status: 'checked_in',
      arrivalDate: new Date(ARRIVE),
      departureDate: new Date(DEPART),
      nights: 3,
      totalAmount: 3000,
      balance: 3000,
    },
  });
  const folio = await prisma.folio.create({
    data: { tenantId: t, reservationId: res.id, status: 'open', balance: 3000 },
  });
  ctx.t = t;
  ctx.prop = prop;
  ctx.prop2 = prop2;
  ctx.rt = rt;
  ctx.room = room;
  ctx.plan = plan;
  ctx.guest = guest;
  ctx.res = res;
  ctx.folio = folio;
  ctx.token = await portalToken(res.id, t);
}, 120_000);

afterAll(async () => {
  for (const tenantId of [agent?.tenantId, agent2?.tenantId]) {
    if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('G1 — guest proof-of-payment upload (token-is-capability)', () => {
  it('1. guest uploads a proof; it lands in the staff inbox', async () => {
    const r = await request(app)
      .post(`${GP}/stay/${ctx.token}/payment-proofs`)
      .send({ contentBase64: B64, fileName: 'pop.pdf', amount: 150, reference: 'F703-POP-1' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.status).toBe('pending');
    expect(r.body.data.amount).toBe(150);
    ctx.proofId = r.body.data.id;

    const list = await request(app).get(PP).set(H(agent.token));
    expect(list.status).toBe(200);
    const hit = (list.body.data ?? []).find((p: any) => p.id === ctx.proofId);
    expect(hit).toBeTruthy();
    expect(hit.reference).toBe('F703-POP-1');
  }, 60_000);

  it('2. upload replay under one idempotency key stays a single proof', async () => {
    const key = `f703-pop-${Date.now()}`;
    const body = { contentBase64: B64, fileName: 'pop.pdf', amount: 200, reference: 'F703-POP-2' };
    const first = await request(app)
      .post(`${GP}/stay/${ctx.token}/payment-proofs`)
      .set('Idempotency-Key', key)
      .send(body);
    const replay = await request(app)
      .post(`${GP}/stay/${ctx.token}/payment-proofs`)
      .set('Idempotency-Key', key)
      .send(body);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
  }, 60_000);

  it('3. cross-tenant staff cannot see or verify the proof', async () => {
    const list = await request(app).get(`${PP}?reservationId=${ctx.res.id}`).set(H(agent2.token));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(0);
    const verify = await request(app)
      .post(`${PP}/${ctx.proofId}/verify`)
      .set(H(agent2.token))
      .send({ folioId: ctx.folio.id });
    expect(verify.status).toBe(404);
  }, 60_000);
});

describe('G2 — transactional verify', () => {
  it('4. verify posts to the folio once; replay is 409 and never double-posts', async () => {
    const before = Number(ctx.folio.balance);
    const v = await request(app)
      .post(`${PP}/${ctx.proofId}/verify`)
      .set(H(agent.token))
      .send({ folioId: ctx.folio.id });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.data.status).toBe('verified');

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio?.balance)).toBe(before - 150);
    const payments = await prisma.folioItem.count({
      where: { folioId: ctx.folio.id, type: 'payment' },
    });
    expect(payments).toBe(1);

    const again = await request(app)
      .post(`${PP}/${ctx.proofId}/verify`)
      .set(H(agent.token))
      .send({ folioId: ctx.folio.id });
    expect(again.status).toBe(409);
    const folio2 = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(folio2?.balance)).toBe(before - 150);
  }, 60_000);

  it('5. verify against a bogus folio leaves the proof pending and posts nothing', async () => {
    const p = await request(app)
      .post(PP)
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, amount: 50, reference: 'F703-POP-3' });
    const bad = await request(app)
      .post(`${PP}/${p.body.data.id}/verify`)
      .set(H(agent.token))
      .send({ folioId: 'nope' });
    expect(bad.status).toBe(404);
    const after = await prisma.paymentProof.findUnique({ where: { id: p.body.data.id } });
    expect(after?.status).toBe('pending');
  }, 60_000);

  it('6. reject persists the reason', async () => {
    const p = await request(app)
      .post(PP)
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, amount: 75, reference: 'F703-POP-4' });
    const r = await request(app)
      .post(`${PP}/${p.body.data.id}/reject`)
      .set(H(agent.token))
      .send({ reason: 'Reference mismatch' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('rejected');
    expect(r.body.data.rejectionReason).toBe('Reference mismatch');
  }, 60_000);
});

describe('G3 — preauth hardening', () => {
  it('7. createHold proves caller propertyId === reservation.propertyId', async () => {
    const bad = await request(app)
      .post('/v1/preauth/')
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop2.id,
        reservationId: ctx.res.id,
        email: 'f7@ev.test',
        amountMinor: 50000,
      });
    expect(bad.status).toBe(403);
    expect(bad.body?.error?.code).toBe('PROPERTY_MISMATCH');

    const good = await request(app)
      .post('/v1/preauth/')
      .set(H(agent.token))
      .send({
        propertyId: ctx.prop.id,
        reservationId: ctx.res.id,
        email: 'f7@ev.test',
        amountMinor: 50000,
      });
    expect(good.status, JSON.stringify(good.body)).toBe(201);
    ctx.holdId = good.body?.data?.id ?? good.body?.data?.hold?.id;
    expect(ctx.holdId).toBeTruthy();
  }, 60_000);

  it('8. bounded partial capture to an explicit folio writes audit and moves the folio once', async () => {
    const { claimCaptured } = await import('../../src/modules/preauth/preauth.service.js');
    const settled = await claimCaptured(ctx.holdId, undefined, {
      amountMinor: 20000,
      folioId: ctx.folio.id,
      reason: 'minibar + parking',
    });
    expect(settled).toBeTruthy();
    expect(Number((settled as any).capturedMinor)).toBe(20000);

    const folio = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    const item = await prisma.folioItem.findFirst({
      where: { folioId: ctx.folio.id, type: 'preauth_capture' },
    });
    expect(item).toBeTruthy();
    expect(Number(item?.amount)).toBe(200);
    expect(item?.description).toContain('minibar + parking');
    void folio;

    const auditRow = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'preauth_capture' },
    });
    expect(auditRow).toBeTruthy();

    // Overshoot beyond the hold is rejected.
    const { AppError } = await import('../../src/common/errors.js');
    await expect(
      claimCaptured(ctx.holdId, undefined, { amountMinor: 40000 })
    ).rejects.toBeInstanceOf(AppError);
  }, 60_000);

  it('9. guest-token projection lists the stay holds; void takes a reason + audit', async () => {
    const holds = await request(app).get(`${GP}/stay/${ctx.token}/holds`);
    expect(holds.status, JSON.stringify(holds.body)).toBe(200);
    const mine = (holds.body.data ?? []).find((h: any) => h.id === ctx.holdId);
    expect(mine).toBeTruthy();
    expect(mine.amountMinor).toBe(50000);
    expect(mine.capturedMinor).toBe(20000);

    const { claimVoided } = await import('../../src/modules/preauth/preauth.service.js');
    const voided = await claimVoided(ctx.holdId, 'guest checked out, release remainder');
    expect((voided as any)?.status).toBe('voided');
    const auditRow = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'preauth_void' },
    });
    expect(auditRow).toBeTruthy();
  }, 60_000);
});

describe('G4 — key registry', () => {
  it('10. issue tenant-validates the reservation; audit rows on issue/return/void', async () => {
    // A T2 reservation id must not be accepted by T1's key issue.
    const g2 = await prisma.guest.create({
      data: { tenantId: agent2.tenantId, firstName: 'X', lastName: 'Y' },
    });
    const p2 = await prisma.property.create({
      data: { tenantId: agent2.tenantId, name: 'F7-03 X', code: `F703X${Date.now().toString(36)}`.toUpperCase().slice(-12) },
    });
    const rt2 = await prisma.roomType.create({
      data: { tenantId: agent2.tenantId, propertyId: p2.id, name: 'XRT', code: `XRT${Date.now().toString(36)}`.toUpperCase().slice(-10) },
    });
    const r2room = await prisma.room.create({
      data: { tenantId: agent2.tenantId, propertyId: p2.id, roomTypeId: rt2.id, number: 'X1' },
    });
    const res2 = await prisma.reservation.create({
      data: {
        tenantId: agent2.tenantId,
        propertyId: p2.id,
        guestId: g2.id,
        confirmationNumber: `F703X-${Date.now().toString(36)}`.toUpperCase(),
        status: 'confirmed',
        arrivalDate: new Date(ARRIVE),
        departureDate: new Date(DEPART),
        nights: 3,
        totalAmount: 100,
        balance: 100,
      },
    });
    const foreign = await request(app)
      .post('/v1/keys/issue')
      .set(H(agent.token))
      .send({ roomId: ctx.room.id, reservationId: res2.id, guestName: 'X Y' });
    expect(foreign.status).toBe(404);

    const issue = await request(app)
      .post('/v1/keys/issue')
      .set(H(agent.token))
      .send({ roomId: ctx.room.id, reservationId: ctx.res.id, guestName: 'F7 Three' });
    expect(issue.status, JSON.stringify(issue.body)).toBe(201);
    ctx.keyId = issue.body.data.id;

    const auditIssue = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'key_issued' },
    });
    expect(auditIssue).toBeTruthy();

    const ret = await request(app)
      .post(`/v1/keys/${ctx.keyId}/return`)
      .set(H(agent.token))
      .send({});
    expect(ret.status).toBe(200);
    const auditReturn = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'key_returned' },
    });
    expect(auditReturn).toBeTruthy();

    // issue again and void with audit
    const issue2 = await request(app)
      .post('/v1/keys/issue')
      .set(H(agent.token))
      .send({ roomId: ctx.room.id, reservationId: ctx.res.id });
    expect(issue2.status).toBe(201);
    const voided = await request(app)
      .post(`/v1/keys/${issue2.body.data.id}/void`)
      .set(H(agent.token))
      .send({ reason: 'card damaged' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body.data.status).toBe('voided');
    const auditVoid = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'key_voided' },
    });
    expect(auditVoid).toBeTruthy();
  }, 90_000);
});

describe('G5 — document signature', () => {
  it('11. file-document creation proves tenancy; guest signs a specific document', async () => {
    // Foreign reservation id must be rejected.
    const foreign = await request(app)
      .post('/v1/files/documents')
      .set(H(agent.token))
      .send({ reservationId: 'not-a-real-id', name: 'x.pdf', contentBase64: B64 });
    expect(foreign.status).toBe(404);

    const doc = await request(app)
      .post('/v1/files/documents')
      .set(H(agent.token))
      .send({ reservationId: ctx.res.id, name: 'registration-card.pdf', contentBase64: B64 });
    expect(doc.status, JSON.stringify(doc.body)).toBe(200);
    ctx.docId = doc.body.data.id;

    // Cross-reservation sign attempt is denied.
    const other = await prisma.reservation.create({
      data: {
        tenantId: ctx.t,
        propertyId: ctx.prop.id,
        guestId: ctx.guest.id,
        confirmationNumber: `F703D-${Date.now().toString(36)}`.toUpperCase(),
        status: 'confirmed',
        arrivalDate: new Date('2027-06-01'),
        departureDate: new Date('2027-06-03'),
        nights: 2,
        totalAmount: 200,
        balance: 200,
      },
    });
    const otherToken = await portalToken(other.id, ctx.t);
    const denied = await request(app)
      .post(`${GP}/stay/${otherToken}/documents/${ctx.docId}/sign`)
      .send({ contentBase64: B64 });
    expect(denied.status).toBe(404);

    const sign = await request(app)
      .post(`${GP}/stay/${ctx.token}/documents/${ctx.docId}/sign`)
      .send({ contentBase64: B64 });
    expect(sign.status, JSON.stringify(sign.body)).toBe(200);

    const after = await prisma.reservationDocument.findUnique({ where: { id: ctx.docId } });
    expect(after?.signatureStatus).toBe('signed');
    expect(after?.signedAt).toBeTruthy();
    expect(after?.signedKey).toBeTruthy();

    const auditRow = await prisma.auditLog.findFirst({
      where: { tenantId: ctx.t, action: 'document_signed' },
    });
    expect(auditRow).toBeTruthy();
  }, 90_000);
});

describe('G6 — split correctness', () => {
  it('12. split targets an explicit folio; decline persists the reason', async () => {
    const created = await request(app)
      .post(`${GP}/pay/${ctx.token}/split`)
      .send({
        toName: 'Second Guest',
        toEmail: 'second@ev.test',
        amount: 100,
        folioId: ctx.folio.id,
      });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    ctx.splitId = created.body.data.id;
    const row = await prisma.folioSplitRequest.findUnique({ where: { id: ctx.splitId } });
    expect(row?.folioId).toBe(ctx.folio.id);

    const declined = await request(app)
      .post(`${GP}/pay/${ctx.token}/split/${ctx.splitId}/respond`)
      .send({ action: 'decline', note: 'changed my mind' });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    const after = await prisma.folioSplitRequest.findUnique({ where: { id: ctx.splitId } });
    expect(after?.status).toBe('declined');
    expect(after?.declineReason).toBe('changed my mind');
  }, 60_000);

  it('13. accept settles a TRUE second-folio split (source credited, split folio charged)', async () => {
    const created = await request(app)
      .post(`${GP}/pay/${ctx.token}/split`)
      .send({ toName: 'Second Guest', toEmail: 'second@ev.test', amount: 120, folioId: ctx.folio.id });
    expect(created.status).toBe(200);
    const splitId = created.body.data.id;

    const before = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    const accept = await request(app)
      .post(`${GP}/pay/${ctx.token}/split/${splitId}/respond`)
      .send({ action: 'accept' });
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);

    const split = await prisma.folioSplitRequest.findUnique({ where: { id: splitId } });
    expect(split?.status).toBe('accepted');
    expect(split?.appliedAt).toBeTruthy();
    expect(split?.targetFolioId).toBeTruthy();

    const folios = await prisma.folio.findMany({ where: { reservationId: ctx.res.id } });
    expect(folios).toHaveLength(2);
    const target = folios.find((f) => f.id === split?.targetFolioId);
    expect(target?.status).toBe('open');
    expect(Number(target?.balance)).toBe(120);

    const source = await prisma.folio.findUnique({ where: { id: ctx.folio.id } });
    expect(Number(source?.balance)).toBe(Number(before?.balance) - 120);

    // Replay is a 409 and moves nothing further.
    const replay = await request(app)
      .post(`${GP}/pay/${ctx.token}/split/${splitId}/respond`)
      .send({ action: 'accept' });
    expect(replay.status).toBe(409);
  }, 90_000);

  it('14. staff review inbox lists split requests; cross-tenant sees none', async () => {
    const inbox = await request(app)
      .get('/v1/folios/split-requests')
      .set(H(agent.token));
    expect(inbox.status, JSON.stringify(inbox.body)).toBe(200);
    const ids = (inbox.body.data ?? []).map((s: any) => s.id);
    expect(ids).toContain(ctx.splitId);

    const foreign = await request(app)
      .get('/v1/folios/split-requests')
      .set(H(agent2.token));
    expect(foreign.status).toBe(200);
    expect(foreign.body.data).toHaveLength(0);
  }, 60_000);
});
