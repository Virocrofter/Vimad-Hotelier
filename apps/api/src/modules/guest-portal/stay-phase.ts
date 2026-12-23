/* apps/api/src/modules/guest-portal/stay-phase.ts — F7-01
 * Shared stay-phase derivation: single source of truth consumed by
 * getStayBanner (P49) and getStayDetails (F7-01).
 * Locked rules (P49 + Amendment 2 backend-map F7-01):
 * - Property.currentBusinessDate is the ONLY day source — never the
 *   server-local clock (backend-map SECURITY/MONEY note).
 * - Ordered phases: pre_arrival -> arrived_dirty -> in_house -> departure.
 * - cancelled/no_show surface via the raw reservation status, not the phase
 *   enum (manifest decision D2).
 * - Money only labels the departure CTA; this module never writes ledgers. */
export type StayPhase = 'pre_arrival' | 'arrived_dirty' | 'in_house' | 'departure';

export interface StayPhaseInput {
  status: string;
  departureDate: Date;
  roomReady: boolean;
  balanceMinor: number;
  businessDate: Date;
}

export interface StayPhaseResult {
  phase: StayPhase;
  primaryAction: { label: string; action: string };
}

import { formatMoney } from '@unified-pms/shared';

const READY_STATES = ['ready', 'inspected', 'clean'];

export function isRoomReady(housekeepingStatus: unknown): boolean {
  return READY_STATES.includes(String(housekeepingStatus ?? '').toLowerCase());
}

/** Calendar-day compare on UTC components — immune to server timezone. */
function dayOnOrBefore(a: Date, b: Date): boolean {
  const da = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const db = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return da <= db;
}

export function deriveStayPhase(input: StayPhaseInput): StayPhaseResult {
  const { status, departureDate, roomReady, balanceMinor, businessDate } = input;
  const departureReached = dayOnOrBefore(departureDate, businessDate);

  let phase: StayPhase;
  if (status === 'checked_out' || (status === 'checked_in' && departureReached)) {
    phase = 'departure';
  } else if (status === 'checked_in') {
    phase = roomReady ? 'in_house' : 'arrived_dirty';
  } else {
    phase = 'pre_arrival';
  }

  const primaryAction =
    phase === 'pre_arrival'
      ? { label: 'Complete check-in', action: 'start_checkin' }
      : phase === 'arrived_dirty'
        ? { label: 'Your room is being prepared', action: 'wait' }
        : phase === 'in_house'
          ? { label: 'Your key is ready', action: 'digital_key' }
          : balanceMinor > 0
            ? // F9-01: the label formats from balanceMinor (shared money
              // formatter) — no toFixed on a major-unit balance.
              { label: `Pay ${formatMoney(balanceMinor)} & check out`, action: 'express_checkout' }
            : { label: 'Check out', action: 'express_checkout' };

  return { phase, primaryAction };
}
