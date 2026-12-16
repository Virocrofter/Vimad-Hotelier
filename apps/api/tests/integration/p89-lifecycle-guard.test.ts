/* P89 — D9 regression: dates/room/rate changes are rejected on non-active
 * reservations (stay rows are the occupancy record; rewriting history
 * corrupts reporting). Metadata edits stay allowed on any status.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { prisma as appPrisma } from '../../src/common/prisma.js';
import {
  createReservation,
  updateReservation,
  checkInReservation,
  checkOutReservation,
} from '../../src/modules/reservations/reservations.service.js';
import { canConnectToDatabase } from '../helpers/prisma.js';

const prisma: any = appPrisma;
const runId = Date.now().toString(36);
const ctx: Record<string, any> = {};
const dbAvailable = await canConnectToDatabase();
const ACTOR = { id: 'p89-user', name: 'P89 Tester', role: 'owner' };

function day(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

describe.runIf(dbAvailable)('P89 lifecycle guard (D9)', () => {
  beforeAll(async () => {
    const mod: any = await import('../helpers/server.js');
    ctx.app = mod.buildTestApp?.() ?? mod.app;
    const agent = await mod.registerTestAgent(ctx.app);
    ctx.tenantId = agent.tenantId;
    ctx.userId = agent.userId;
    const prop = await prisma.property.create({
      data: {
        tenantId: ctx.tenantId,
        name: 'P89 Hotel',
        code: 'P89' + runId.toUpperCase(),
        currency: 'ZAR',
      },
    });
    ctx.propertyId = prop.id;
    const rt = await prisma.roomType.create({
      data: { tenantId: ctx.tenantId, propertyId: prop.id, name: 'P89 Standard', code: 'P89S' },
    });
    const room = await prisma.room.create({
      data: {
        tenantId: ctx.tenantId,
        propertyId: prop.id,
        roomTypeId: rt.id,
        number: '101',
        status: 'active',
        serviceStatus: 'active',
        housekeepingStatus: 'ready',
      },
    });
    ctx.roomId = room.id;
    const g = await prisma.guest.create({
      data: {
        tenantId: ctx.tenantId,
        firstName: 'P89',
        lastName: 'Guest',
        email: 'p89-' + runId + '@example.com',
      },
    });
    ctx.guestId = g.id;
  }, 90000);

  async function makeReservation(nights = 2, offset = 1) {
    return createReservation(ctx.tenantId, {
      propertyId: ctx.propertyId,
      guestId: ctx.guestId,
      arrivalDate: day(offset),
      departureDate: day(offset + nights),
      nights,
      adults: 1,
      roomId: ctx.roomId,
      rate: 1000,
    });
  }

  it('S1: date changes still work on a confirmed reservation', async () => {
    const res = await makeReservation();
    const updated = await updateReservation(ctx.tenantId, res.id, {
      arrivalDate: day(2),
      departureDate: day(4),
    });
    expect(updated.nights).toBe(2);
    expect(updated.arrivalDate.toISOString().slice(0, 10)).toBe(day(2).toISOString().slice(0, 10));
  }, 60000);

  it('S2: date changes are rejected on a checked-out reservation (409)', async () => {
    const res = await makeReservation(2, 10);
    await checkInReservation(ctx.tenantId, res.id, ACTOR);
    await checkOutReservation(ctx.tenantId, res.id, ACTOR);
    await expect(
      updateReservation(ctx.tenantId, res.id, { arrivalDate: day(5), departureDate: day(7) })
    ).rejects.toMatchObject({ statusCode: 409 });
    // stays untouched — history preserved
    const stays = await prisma.reservationStay.count({ where: { reservationId: res.id } });
    expect(stays).toBe(2);
  }, 60000);

  it('S3: room/rate rejected on checked-out; metadata still allowed', async () => {
    const res = await makeReservation(2, 20);
    await checkInReservation(ctx.tenantId, res.id, ACTOR);
    await checkOutReservation(ctx.tenantId, res.id, ACTOR);
    await expect(updateReservation(ctx.tenantId, res.id, { rate: 5000 })).rejects.toMatchObject({
      statusCode: 409,
    });
    const withNote = await updateReservation(ctx.tenantId, res.id, { notes: 'late checkout, VIP' });
    expect(withNote.notes).toBe('late checkout, VIP');
  }, 60000);
});
