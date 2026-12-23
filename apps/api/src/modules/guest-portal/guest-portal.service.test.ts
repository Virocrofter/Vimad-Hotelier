/* apps/api/src/modules/guest-portal/guest-portal.service.test.ts */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';

const JWT_SECRET = vi.hoisted(() => 'test-secret-test-secret-test-secret-32');

vi.mock('../../common/env.js', () => ({
  env: { JWT_SECRET },
}));

vi.mock('../../common/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../common/prisma.js', () => ({
  prisma: {
    $transaction: vi.fn(),
    reservation: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    property: { findFirst: vi.fn() },
    reservationRoom: { findFirst: vi.fn() },
    room: { findFirst: vi.fn() },
    folio: { findFirst: vi.fn() },
    guestDocument: { create: vi.fn() },
    guestPreference: { upsert: vi.fn() },
    housekeepingTask: { create: vi.fn() },
    conciergeItem: { create: vi.fn() },
    guestAccessChallenge: {
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
  },
}));

import { prisma } from '../../common/prisma.js';
import {
  createAccessChallenge,
  lookupReservation,
  verifyIdentity,
  getStayDetails,
  submitCheckIn,
  getDigitalKey,
  requestService,
  updatePreferences,
} from './guest-portal.service.js';

const mockReservation = prisma.reservation as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockProperty = prisma.property as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockFolio = prisma.folio as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockReservationRoom = prisma.reservationRoom as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;
const mockPreference = prisma.guestPreference as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;
const mockTask = prisma.housekeepingTask as unknown as Record<string, ReturnType<typeof vi.fn>>;
const mockConciergeItem = prisma.conciergeItem as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;
const mockTransaction = prisma.$transaction as unknown as ReturnType<typeof vi.fn>;

function portalToken(overrides: Record<string, unknown> = {}) {
  return jwt.sign(
    {
      scope: 'guest-portal',
      reservationId: 'r1',
      guestId: 'g1',
      tenantId: 't1',
      typ: 'access',
      aud: 'api',
      ...overrides,
    },
    JWT_SECRET,
    { expiresIn: 3600 }
  );
}

function reservationRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    guestId: 'g1',
    tenantId: 't1',
    propertyId: 'p1',
    confirmationNumber: 'RSV-1001',
    status: 'confirmed',
    notes: '',
    arrivalDate: new Date('2026-09-10T00:00:00Z'),
    departureDate: new Date('2026-09-12T00:00:00Z'),
    guest: {
      firstName: 'Ada',
      lastName: 'Lovelace',
      passportNumber: 'P123456',
      documents: [{ number: 'D999' }],
    },
    property: { id: 'p1', name: 'Grand Hotel' },
    stays: [{ room: { id: 'rm1', number: '204' }, date: new Date('2026-09-10') }],
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

// F7-01: getStayDetails reads the property business date/timezone via a
// dedicated property row; default stubs keep the phase machine deterministic.
function stubPhaseInputs() {
  mockProperty.findFirst.mockResolvedValue({
    currentBusinessDate: new Date('2026-09-11T00:00:00Z'),
    timezone: 'Africa/Johannesburg',
    checkInTime: '14:00',
    checkOutTime: '10:00',
  });
  mockFolio.findFirst.mockResolvedValue({ balance: 0 });
  mockReservationRoom.findFirst.mockResolvedValue(null);
}

describe('lookupReservation', () => {
  it('returns found:false with an empty payload for unknown confirmation numbers', async () => {
    mockReservation.findUnique.mockResolvedValue(null);

    const result = await lookupReservation('NOPE', 'Lovelace');

    expect(result).toEqual({
      found: false,
      confirmationNumber: 'NOPE',
      guestName: '',
      arrivalDate: '',
      departureDate: '',
    });
  });

  it('returns the same constant shape when the last name does not match', async () => {
    mockReservation.findUnique.mockResolvedValue(reservationRecord());

    const result = await lookupReservation('RSV-1001', 'WrongName');

    expect(result.found).toBe(false);
    expect(result.guestName).toBe('');
  });

  it('returns stay dates for a matching confirmation number and last name', async () => {
    mockReservation.findUnique.mockResolvedValue(reservationRecord());

    const result = await lookupReservation('RSV-1001', '  lovelace ');

    expect(result).toEqual({
      found: true,
      confirmationNumber: 'RSV-1001',
      guestName: 'Lovelace, Ada',
      arrivalDate: '2026-09-10',
      departureDate: '2026-09-12',
    });
  });
});

function challengeRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'chal1',
    tenantId: 't1',
    reservationId: 'r1',
    // sha256('r1:123456') - the correct code for every happy-path test
    codeHash: createHash('sha256').update('r1:123456').digest('hex'),
    attempts: 0,
    consumedAt: null,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    ...overrides,
  };
}

const mockChallenge = prisma.guestAccessChallenge as unknown as Record<
  string,
  ReturnType<typeof vi.fn>
>;

describe('createAccessChallenge', () => {
  it('rejects portal access for cancelled or no-show reservations', async () => {
    mockReservation.findUnique.mockResolvedValue(reservationRecord({ status: 'cancelled' }));

    await expect(
      createAccessChallenge({ confirmationNumber: 'RSV-1001', lastName: 'Lovelace' })
    ).rejects.toMatchObject({ statusCode: 403, code: 'RESERVATION_INACTIVE' });
  });

  it('issues an expiring challenge bound to the reservation', async () => {
    mockReservation.findUnique.mockResolvedValue(reservationRecord());
    mockChallenge.updateMany.mockResolvedValue({ count: 0 });
    mockChallenge.create.mockResolvedValue(challengeRecord({ id: 'chal-new' }));

    const result = await createAccessChallenge({
      confirmationNumber: 'RSV-1001',
      lastName: 'Lovelace',
    });

    expect(result.challengeId).toBe('chal-new');
    expect(result.delivery).toBe('none');
    expect(result.devCode).toMatch(/^\d{6}$/);
    expect(mockChallenge.create.mock.calls[0][0].data.reservationId).toBe('r1');
  });
});

describe('verifyIdentity', () => {
  it('rejects when the challenge does not exist', async () => {
    mockChallenge.findFirst.mockResolvedValue(null);

    await expect(verifyIdentity({ challengeId: 'nope', code: '123456' })).rejects.toMatchObject({
      statusCode: 401,
      code: 'VERIFY_FAILED',
    });
  });

  it('rejects an already-consumed challenge', async () => {
    mockChallenge.findFirst.mockResolvedValue(challengeRecord({ consumedAt: new Date() }));

    await expect(verifyIdentity({ challengeId: 'chal1', code: '123456' })).rejects.toMatchObject({
      statusCode: 401,
      code: 'VERIFY_FAILED',
    });
  });

  it('rejects an expired challenge', async () => {
    mockChallenge.findFirst.mockResolvedValue(
      challengeRecord({ expiresAt: new Date(Date.now() - 1000) })
    );

    await expect(verifyIdentity({ challengeId: 'chal1', code: '123456' })).rejects.toMatchObject({
      statusCode: 401,
      code: 'CHALLENGE_EXPIRED',
    });
  });

  it('rejects after five failed attempts', async () => {
    mockChallenge.findFirst.mockResolvedValue(challengeRecord({ attempts: 5 }));

    await expect(verifyIdentity({ challengeId: 'chal1', code: '123456' })).rejects.toMatchObject({
      statusCode: 429,
      code: 'CHALLENGE_LOCKED',
    });
  });

  it('increments attempts and rejects a wrong code', async () => {
    mockChallenge.findFirst.mockResolvedValue(challengeRecord());
    mockChallenge.update.mockResolvedValue({});

    await expect(verifyIdentity({ challengeId: 'chal1', code: '000000' })).rejects.toMatchObject({
      statusCode: 401,
      code: 'VERIFY_FAILED',
    });
    expect(mockChallenge.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { attempts: { increment: 1 } } })
    );
  });

  it('consumes the challenge and issues a portal token on the right code', async () => {
    mockChallenge.findFirst.mockResolvedValue(challengeRecord());
    mockChallenge.updateMany.mockResolvedValue({ count: 1 });
    mockReservation.findFirst.mockResolvedValue(reservationRecord());

    const result = await verifyIdentity({ challengeId: 'chal1', code: '123456' });

    expect(result.verified).toBe(true);
    expect(result.guestName).toBe('Lovelace, Ada');
    expect(mockChallenge.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { consumedAt: expect.any(Date) } })
    );

    const payload = jwt.verify(result.token, JWT_SECRET) as Record<string, unknown>;
    expect(payload).toMatchObject({
      scope: 'guest-portal',
      reservationId: 'r1',
      guestId: 'g1',
      tenantId: 't1',
    });
  });
});

describe('getStayDetails', () => {
  it('rejects an invalid or expired token', async () => {
    await expect(getStayDetails('not-a-token')).rejects.toMatchObject({
      statusCode: 401,
      code: 'PORTAL_TOKEN_INVALID',
    });
  });

  it('rejects a token with a different scope', async () => {
    const token = jwt.sign(
      { scope: 'something-else', reservationId: 'r1', guestId: 'g1', tenantId: 't1' },
      JWT_SECRET
    );
    await expect(getStayDetails(token)).rejects.toMatchObject({
      statusCode: 401,
      code: 'PORTAL_TOKEN_INVALID',
    });
  });

  it('returns stay details with the assigned room', async () => {
    stubPhaseInputs();
    mockReservation.findFirst.mockResolvedValue(reservationRecord({ status: 'checked_in' }));

    const details = await getStayDetails(portalToken());

    expect(details).toMatchObject({
      guestName: 'Lovelace, Ada',
      roomNumber: '204',
      arrivalDate: '2026-09-10',
      departureDate: '2026-09-12',
      checkedIn: true,
      digitalKeyReady: true,
    });
  });

  it('reports Unassigned and no digital key when no room is assigned', async () => {
    stubPhaseInputs();
    mockReservation.findFirst.mockResolvedValue(
      reservationRecord({ status: 'confirmed', stays: [] })
    );

    const details = await getStayDetails(portalToken());

    expect(details.roomNumber).toBe('Unassigned');
    expect(details.digitalKeyReady).toBe(false);
  });
});

describe('submitCheckIn', () => {
  it('is idempotent for an already checked-in reservation', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord({ status: 'checked_in' }));

    const result = await submitCheckIn({ token: portalToken() });

    expect(result.success).toBe(true);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('rejects check-in for a reservation that is not confirmed', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord({ status: 'checked_out' }));

    await expect(submitCheckIn({ token: portalToken() })).rejects.toMatchObject({
      statusCode: 409,
      code: 'CHECKIN_NOT_ALLOWED',
    });
  });

  it('updates the reservation and stores the ID document in a transaction', async () => {
    const record = reservationRecord({ notes: 'Late arrival' });
    mockReservation.findFirst.mockResolvedValue(record);

    const tx = {
      reservation: { update: vi.fn().mockResolvedValue({}) },
      guestDocument: { create: vi.fn().mockResolvedValue({}) },
    };
    mockTransaction.mockImplementation((cb: any) => cb(tx));

    const result = await submitCheckIn({
      token: portalToken(),
      estimatedArrivalTime: '22:00',
      idDocument: 'ID-777',
    });

    expect(tx.reservation.update.mock.calls[0][0].data.status).toBe('checked_in');
    expect(tx.reservation.update.mock.calls[0][0].data.notes).toBe('Late arrival\nETA: 22:00');
    expect(tx.guestDocument.create.mock.calls[0][0].data).toEqual({
      guestId: 'g1',
      type: 'id_card',
      number: 'ID-777',
    });
    expect(result.checkedIn).toBe(true);
  });
});

describe('getDigitalKey', () => {
  it('rejects when the guest has not checked in', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord({ status: 'confirmed' }));

    await expect(getDigitalKey(portalToken())).rejects.toMatchObject({
      statusCode: 409,
      code: 'KEY_NOT_READY',
    });
  });

  it('rejects when no room is assigned', async () => {
    mockReservation.findFirst.mockResolvedValue(
      reservationRecord({ status: 'checked_in', stays: [] })
    );

    await expect(getDigitalKey(portalToken())).rejects.toMatchObject({
      statusCode: 409,
      message: 'No room assigned yet — digital key unavailable',
    });
  });

  it('returns a deterministic 8-character key code with stay window', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord({ status: 'checked_in' }));

    const key1 = await getDigitalKey(portalToken());
    const key2 = await getDigitalKey(portalToken());

    expect(key1.keyCode).toMatch(/^[0-9A-F]{8}$/);
    expect(key1.keyCode).toBe(key2.keyCode);

    // Key window: 15:00 on arrival day until 11:00 on departure day (local time)
    const expectedFrom = new Date('2026-09-10T00:00:00Z');
    expectedFrom.setHours(15, 0, 0, 0);
    const expectedUntil = new Date('2026-09-12T00:00:00Z');
    expectedUntil.setHours(11, 0, 0, 0);
    expect(key1.activeFrom).toBe(expectedFrom.toISOString());
    expect(key1.activeUntil).toBe(expectedUntil.toISOString());
  });
});

describe('requestService', () => {
  it('creates a housekeeping task for housekeeping requests with an assigned room', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord());
    mockTask.create.mockResolvedValue({
      id: 'task1',
      createdAt: new Date('2026-09-05T10:00:00Z'),
    });

    const result = await requestService({
      token: portalToken(),
      type: 'housekeeping',
      message: 'Extra towels please',
    });

    expect(mockTask.create.mock.calls[0][0].data).toMatchObject({
      tenantId: 't1',
      propertyId: 'p1',
      roomId: 'rm1',
      type: 'cleaning',
      status: 'pending',
      notes: 'Guest portal request: Extra towels please',
    });
    expect(result).toMatchObject({ id: 'task1', status: 'received' });
    expect(mockReservation.update).not.toHaveBeenCalled();
  });

  it('maps maintenance requests to a maintenance task type', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord());
    mockTask.create.mockResolvedValue({ id: 'task2', createdAt: new Date() });

    await requestService({ token: portalToken(), type: 'maintenance', message: 'AC broken' });

    expect(mockTask.create.mock.calls[0][0].data.type).toBe('maintenance');
  });

  it('persists concierge requests as a ConciergeItem linked to the reservation', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord());
    mockConciergeItem.create.mockResolvedValue({
      id: 'ci1',
      createdAt: new Date('2026-09-05T10:00:00Z'),
    });

    const result = await requestService({
      token: portalToken(),
      type: 'concierge',
      message: 'Book a restaurant',
      requestedAt: '2026-09-10T19:00:00.000Z',
    });

    expect(mockTask.create).not.toHaveBeenCalled();
    expect(mockReservation.update).not.toHaveBeenCalled();
    expect(mockConciergeItem.create.mock.calls[0][0].data).toMatchObject({
      tenantId: 't1',
      propertyId: 'p1',
      type: 'special_request',
      title: 'Book a restaurant',
      description: 'Book a restaurant',
      guestId: 'g1',
      reservationId: 'r1',
      roomId: 'rm1',
      source: 'guest_portal',
    });
    expect((mockConciergeItem.create.mock.calls[0][0].data.scheduledAt as Date).toISOString()).toBe(
      '2026-09-10T19:00:00.000Z'
    );
    expect(result).toMatchObject({ id: 'ci1', status: 'received' });
  });
});

describe('updatePreferences', () => {
  it('upserts each preference under the portal category in a transaction', async () => {
    mockReservation.findFirst.mockResolvedValue(reservationRecord());
    mockPreference.upsert.mockImplementation((args: Record<string, unknown>) =>
      Promise.resolve(args)
    );
    mockTransaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));

    const result = await updatePreferences(portalToken(), {
      pillow: 'firm',
      floor: 'high',
    });

    expect(mockPreference.upsert).toHaveBeenCalledTimes(2);
    expect(mockPreference.upsert.mock.calls[0][0]).toMatchObject({
      where: { id: 'g1-portal-pillow' },
      create: {
        id: 'g1-portal-pillow',
        guestId: 'g1',
        category: 'portal',
        key: 'pillow',
        value: 'firm',
      },
      update: { value: 'firm' },
    });
    expect(result.preferences).toEqual({ pillow: 'firm', floor: 'high' });
  });
});
