import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { signToken } from '../../src/modules/auth/auth.service.js';
import { PrismaClient } from '@prisma/client';

const API = { reservations: '/v1/reservations', login: '/auth/login' };
const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
const prisma = new PrismaClient();

type Ctx = {
  app: any;
  token: string;
  tenantId: string;
  propertyId: string;
  roomTypeId: string;
  roomId: string;
  guestId: string;
  userId: string;
  reservationId: string;
  runId: string;
};

const ctx = {} as Ctx;
let committedQuoteId = '';
const day = (offset: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

const pickId = (b: any): string | undefined =>
  b?.id ?? b?.data?.id ?? b?.reservation?.id ?? b?.data?.reservation?.id;

function authed(req: any) {
  return req.set('Authorization', `Bearer ${ctx.token}`);
}

async function buildApp(): Promise<any> {
  const helpers = await import('../helpers/server');
  const fn = Object.values(helpers).find((v) => typeof v === 'function');
  if (!fn) throw new Error('tests/helpers/server.ts exports no function');
  const out: any = await (fn as any)();
  return out?.app ?? out?.server ?? out;
}

async function getToken(app: any): Promise<string> {
  const res = await request(app)
    .post(API.login)
    .send({ email: 'owner@demo.com', password: 'owner123' });
  const tok = res.body?.token ?? res.body?.data?.token ?? res.body?.accessToken;
  if (res.status === 200 && tok) return tok;
  void JWT_SECRET;
  return signToken({
    userId: ctx.userId,
    tenantId: ctx.tenantId,
    role: 'Owner',
    email: 'admin@demo.com',
  });
}

beforeAll(async () => {
  ctx.runId = `f602-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  ctx.app = await buildApp();

  const tenant = await prisma.tenant.create({
    data: { name: 'F6-02 Tenant', slug: `${ctx.runId}-t` },
  });
  ctx.tenantId = tenant.id;
  const property = await prisma.property.create({
    data: {
      tenantId: tenant.id,
      name: 'F6-02 Property',
      code: `${ctx.runId.slice(-8)}P`.toUpperCase(),
      timezone: 'UTC',
      currency: 'ZAR',
    },
  });
  ctx.propertyId = property.id;
  const roomType = await prisma.roomType.create({
    data: {
      tenantId: tenant.id,
      propertyId: property.id,
      name: 'Quote Room Type',
      code: 'QT',
      baseOccupancy: 2,
      maxOccupancy: 2,
    },
  });
  ctx.roomTypeId = roomType.id;
  const room = await prisma.room.create({
    data: { tenantId: tenant.id, propertyId: property.id, roomTypeId: roomType.id, number: 'Q101' },
  });
  ctx.roomId = room.id;
  const user = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `${ctx.runId}@test.local`,
      firstName: 'F602',
      lastName: 'Owner',
      role: 'owner',
    },
  });
  ctx.userId = user.id;
  const ownerRole = await prisma.role.findFirst({ where: { name: 'Owner', tenantId: null } });
  if (ownerRole)
    await prisma.roleAssignment.create({ data: { userId: user.id, roleId: ownerRole.id } });
  const guest = await prisma.guest.create({
    data: { tenantId: tenant.id, firstName: 'Quote', lastName: 'Guest' },
  });
  ctx.guestId = guest.id;
  ctx.token = await getToken(ctx.app);

  const created = await authed(request(ctx.app).post(API.reservations)).send({
    guestId: ctx.guestId,
    propertyId: ctx.propertyId,
    roomId: ctx.roomId,
    arrivalDate: day(10),
    departureDate: day(13),
    nights: 3,
    adults: 1,
    rate: 100,
    source: 'direct',
  });
  expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
  ctx.reservationId = pickId(created.body)!;
}, 120_000);

afterAll(async () => {
  if (ctx.tenantId) {
    await prisma.tenant.delete({ where: { id: ctx.tenantId } }).catch((e) => {
      console.warn('f6-02 cleanup skipped:', (e as Error).message);
    });
  }
  await prisma.$disconnect();
});

async function quote(departure: string) {
  return authed(
    request(ctx.app).post(`${API.reservations}/${ctx.reservationId}/date-change/quote`)
  ).send({
    arrivalDate: day(10),
    departureDate: departure,
  });
}

describe('F6-02 date-change quote contract', () => {
  it('creates a server-persisted quote with version, expiry, availability and minor-unit money', async () => {
    const res = await quote(day(14));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const q = res.body.data;
    expect(q.quoteId).toBeTruthy();
    expect(q.version).toBe(1);
    expect(Date.parse(q.expiresAt)).toBeGreaterThan(Date.now());
    expect(q.arrivalDate).toBe(day(10));
    expect(q.departureDate).toBe(day(14));
    expect(q.currency).toBe('ZAR');
    expect(Array.isArray(q.nightly)).toBe(true);
    expect(q.nightly).toHaveLength(4);
    for (const night of q.nightly) expect(Number.isInteger(night.rateCents)).toBe(true);
    expect(Number.isInteger(q.subtotalCents)).toBe(true);
    expect(Number.isInteger(q.taxCents)).toBe(true);
    expect(Number.isInteger(q.totalCents)).toBe(true);
    expect(Number.isInteger(q.folioImpactCents)).toBe(true);
    expect(q.totalCents).toBe(q.subtotalCents + q.taxCents);
    expect(q.folioImpactCents).toBe(10000);
    expect(q.availability).toBeTruthy();
    expect(Array.isArray(q.availability.conflicts)).toBe(true);
  }, 60_000);

  it('commits the open quote and updates the reservation atomically', async () => {
    const fresh = await quote(day(14));
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    const q = fresh.body.data;
    const res = await authed(
      request(ctx.app).post(`${API.reservations}/${ctx.reservationId}/date-change/commit`)
    ).send({
      quoteId: q.quoteId,
      version: q.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.reservation.id).toBe(ctx.reservationId);
    expect(res.body.data.reservation.departureDate.slice(0, 10)).toBe(day(14));
    expect(res.body.data.quoteId).toBe(q.quoteId);
    committedQuoteId = q.quoteId;
  }, 60_000);

  it('returns QUOTE_STALE with a fresh quote when the committed quote is reused', async () => {
    const stale = await authed(
      request(ctx.app).post(`${API.reservations}/${ctx.reservationId}/date-change/commit`)
    ).send({
      quoteId: committedQuoteId,
      version: 1,
    });
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(stale.body.error?.code).toBe('QUOTE_STALE');
    expect(stale.body.error?.details?.freshQuote?.quoteId).toBeTruthy();
  }, 60_000);

  it('returns CONFLICT and leaves stays unchanged when another reservation blocks the requested night', async () => {
    const other = await authed(request(ctx.app).post(API.reservations)).send({
      guestId: ctx.guestId,
      propertyId: ctx.propertyId,
      roomId: ctx.roomId,
      arrivalDate: day(15),
      departureDate: day(17),
      nights: 2,
      adults: 1,
      source: 'direct',
    });
    expect(other.status, JSON.stringify(other.body)).toBeLessThan(300);

    const blocked = await quote(day(16)); // include the other reservation’s day(15) night
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(409);
    expect(blocked.body.error?.code).toBe('CONFLICT');
    const stays = await prisma.reservationStay.findMany({
      where: { reservationId: ctx.reservationId },
    });
    expect(stays.map((s) => s.date.toISOString().slice(0, 10)).sort()).toEqual(
      [day(10), day(11), day(12), day(13)].sort()
    );
  }, 60_000);
});
