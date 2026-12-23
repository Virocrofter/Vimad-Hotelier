/** @vitest-environment jsdom */
/* F7-02 — hero on the stay-phase API. Red-first component contract:
 * headline + single CTA per phase (incl. cancelled honesty), CTA wiring,
 * money formatted from balanceMinor (never toFixed), offers preserved. */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;

const navMock = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => navMock,
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StayBanner from './StayBanner';

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function makeStay(overrides = {}) {
  return {
    phase: 'pre_arrival',
    phaseAsOf: '2026-11-27T08:00:00.000Z',
    businessDate: '2026-11-27',
    propertyTimeZone: 'Africa/Johannesburg',
    primaryAction: { label: 'Complete check-in', action: 'start_checkin' },
    digitalKey: { ready: false, roomNumber: null, activeFrom: '2026-11-25', activeUntil: '2026-11-28' },
    guest: { firstName: 'F7', lastName: 'Evidence', name: 'F7 Evidence' },
    property: {
      id: 'p1',
      name: 'Demo',
      phone: null,
      email: null,
      address: null,
      timezone: 'Africa/Johannesburg',
      checkInTime: '14:00',
      checkOutTime: '10:00',
    },
    balanceMinor: 0,
    // legacy block
    token: 'tok',
    guestName: 'Evidence, F7',
    roomNumber: '104',
    arrivalDate: '2026-11-25',
    departureDate: '2026-11-28',
    checkedIn: false,
    digitalKeyReady: false,
    status: 'confirmed',
    confirmationNumber: 'VMD-1',
    propertyName: 'Demo',
    propertyContact: { phone: null, email: null, address: null },
    roomTypeName: 'Standard',
    nights: 3,
    adults: 1,
    children: 0,
    totalAmount: 435,
    balance: 0,
    currency: 'ZAR',
    ...overrides,
  };
}

function renderHero(stay, offers = []) {
  navMock.mockClear();
  return render(
    <QueryClientProvider client={qc}>
      <StayBanner stay={stay} offers={offers} />
    </QueryClientProvider>
  );
}

describe('F7-02 hero on the stay-phase API', () => {
  afterEach(cleanup);

  it('pre_arrival: "See you on {arrival}" + Complete check-in CTA wired to /check-in', () => {
    renderHero(makeStay());
    expect(screen.getByText('See you on 2026-11-25')).toBeTruthy();
    const cta = screen.getByRole('button', { name: 'Complete check-in' });
    fireEvent.click(cta);
    expect(navMock).toHaveBeenCalledWith('/guest-portal/check-in');
  });

  it('arrived_dirty: wait headline and a NON-actionable wait state', () => {
    renderHero(
      makeStay({
        phase: 'arrived_dirty',
        primaryAction: { label: 'Your room is being prepared', action: 'wait' },
      })
    );
    expect(screen.getByText('Welcome — your room is being prepared')).toBeTruthy();
    const waitBtn = screen.getByRole('button', { name: 'Your room is being prepared' });
    expect(waitBtn.disabled).toBe(true);
    expect(navMock).not.toHaveBeenCalled();
  });

  it('in_house: "Room {n} is ready" + key CTA wired to /keys', () => {
    renderHero(
      makeStay({
        phase: 'in_house',
        checkedIn: true,
        digitalKey: { ready: true, roomNumber: '104', activeFrom: '2026-11-25', activeUntil: '2026-11-28' },
        primaryAction: { label: 'Your key is ready', action: 'digital_key' },
      })
    );
    expect(screen.getByText('Room 104 is ready')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Your key is ready' }));
    expect(navMock).toHaveBeenCalledWith('/guest-portal/keys');
  });

  it('departure with balance: settle headline, outstanding balance from balanceMinor, server label as-is', () => {
    renderHero(
      makeStay({
        phase: 'departure',
        status: 'checked_in',
        balanceMinor: 15000,
        balance: 150,
        primaryAction: { label: 'Pay R 150.00 & check out', action: 'express_checkout' },
      })
    );
    expect(screen.getByText('Time to go — settle your folio')).toBeTruthy();
    expect(screen.getByText(/Outstanding balance: R\s?150[.,]00/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pay R 150.00 & check out' }));
    expect(navMock).toHaveBeenCalledWith('/guest-portal/check-out');
  });

  it('departure zero balance: thank-you headline and plain Check out', () => {
    renderHero(
      makeStay({
        phase: 'departure',
        status: 'checked_in',
        primaryAction: { label: 'Check out', action: 'express_checkout' },
      })
    );
    expect(screen.getByText('Time to go — thank you for staying with us')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check out' }));
    expect(navMock).toHaveBeenCalledWith('/guest-portal/check-out');
  });

  it('cancelled stay: honest status, NO check-in CTA (D2)', () => {
    renderHero(makeStay({ status: 'cancelled', phase: 'pre_arrival' }));
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Complete check-in' })).toBeNull();
    expect(screen.queryByText(/^See you on/)).toBeNull();
  });

  it('renders offers with formatted prices (no toFixed money)', () => {
    renderHero(makeStay(), [{ id: 'o1', name: 'Late checkout', price: 150 }]);
    expect(screen.getByText(/Late checkout/)).toBeTruthy();
    expect(screen.getByText(/150[.,]00/)).toBeTruthy();
  });

  it('never requests key material: hero renders from stay props only', () => {
    renderHero(
      makeStay({
        phase: 'in_house',
        digitalKey: { ready: true, roomNumber: '104', activeFrom: 'a', activeUntil: 'b' },
        primaryAction: { label: 'Your key is ready', action: 'digital_key' },
      })
    );
    expect(screen.queryByText(/keycode|key code/i)).toBeNull();
  });
});
