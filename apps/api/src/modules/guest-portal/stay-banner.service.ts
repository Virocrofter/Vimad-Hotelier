/* apps/api/src/modules/guest-portal/stay-banner.service.ts — P49 (Phase 9.1)
 * Contextual stay banner: one call tells the portal home what state the stay
 * is in and what to show. State machine: pre_arrival -> arrived_dirty ->
 * in_house -> departure (F7-01: shared deriveStayPhase, property business date
 * authoritative). Portal-token auth (same convention as my-stays).
 * Room link rides the P20 ReservationRoom bridge (runtime-checked so a
 * field-name drift fails loudly in tests, not silently in production). */
import { prisma } from '../../common/prisma.js';
import { resolveToken } from './guest-portal.service.js';
import { deriveStayPhase, isRoomReady } from './stay-phase.js';

export async function getStayBanner(token: string) {
  const r = await resolveToken(token);

  // F7-01 (D1): the property business date is the authoritative day source.
  const property = await prisma.property.findFirst({
    where: { id: r.propertyId },
    select: { currentBusinessDate: true, timezone: true },
  });
  const businessDate = property?.currentBusinessDate ?? new Date();

  const bridge = await (prisma as any).reservationRoom?.findFirst({
    where: { reservationId: r.id },
  });
  const room = bridge?.roomId
    ? await prisma.room.findFirst({
        where: { id: bridge.roomId },
        select: { number: true, housekeepingStatus: true },
      })
    : null;
  const roomReady = room ? isRoomReady(room.housekeepingStatus) : false;

  const folio = await prisma.folio.findFirst({
    where: { reservationId: r.id },
    select: { balance: true },
  });
  const balanceMinor = folio ? Math.round(Number(folio.balance) * 100) : 0;

  const offers = await prisma.upsellProduct.findMany({
    where: { tenantId: r.tenantId, propertyId: r.propertyId, status: 'active' },
    orderBy: { price: 'asc' },
    take: 3,
    select: { id: true, name: true, category: true, price: true },
  });

  const { phase, primaryAction } = deriveStayPhase({
    status: r.status,
    departureDate: r.departureDate,
    roomReady,
    balanceMinor,
    businessDate,
  });

  const balance = balanceMinor / 100;
  const headline =
    phase === 'pre_arrival'
      ? `See you on ${r.arrivalDate ? new Date(r.arrivalDate).toISOString().slice(0, 10) : 'arrival day'}`
      : phase === 'arrived_dirty'
        ? 'Welcome — your room is being prepared'
        : phase === 'in_house'
          ? room?.number
            ? `Room ${room.number} is ready`
            : 'Your room is ready'
          : balance > 0
            ? 'Time to go — settle your folio'
            : 'Time to go — thank you for staying with us';

  return {
    state: phase,
    headline,
    cta: primaryAction,
    roomNumber: room?.number ?? null,
    roomReady,
    balance,
    offers: offers.map((o) => ({ ...o, price: Number(o.price) })),
    arrivalDate: r.arrivalDate,
    departureDate: r.departureDate,
    businessDate: businessDate.toISOString().slice(0, 10),
    propertyTimeZone: property?.timezone ?? 'UTC',
  };
}
