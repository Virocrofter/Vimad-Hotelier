/** @vitest-environment jsdom */
/* F7-04 — ServicesSection component contract: phase-driven open/blocked
 * states, category forms, live status chips. */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;

vi.mock('../../hooks/useGuestRequests', () => ({
  useGuestRequests: () => ({ data: [] }),
  useSubmitGuestRequest: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../../hooks/guestPortalApi', () => ({
  guestPortalApi: { menu: vi.fn() },
  getGuestToken: () => 'test-token',
}));

vi.mock('../../lib/money', () => ({
  formatMoneyMinor: (minor) => `R ${(minor / 100).toFixed(2)}`,
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ServicesSection from './ServicesSection';

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function makeStay(overrides = {}) {
  return {
    phase: 'in_house',
    status: 'checked_in',
    currency: 'ZAR',
    ...overrides,
  };
}

function renderSection(stay, requests) {
  return render(
    <QueryClientProvider client={qc}>
      <ServicesSection stay={stay} requests={requests ?? []} />
    </QueryClientProvider>
  );
}

describe('F7-04 ServicesSection', () => {
  afterEach(cleanup);

  it('in_house: renders categories and the concierge form', () => {
    renderSection(makeStay());
    expect(screen.getByText('Services')).toBeTruthy();
    expect(screen.getByText('Concierge')).toBeTruthy();
    expect(screen.getByText('Room service')).toBeTruthy();
    expect(screen.getByText('Send request')).toBeTruthy();
  });

  it('pre_arrival: concierge form open only for the pickup type', () => {
    renderSection(makeStay({ phase: 'pre_arrival', status: 'confirmed' }));
    // Default type is restaurant_booking — blocked with the phase note.
    const send = screen.getByRole('button', { name: 'Send request' });
    expect(send.disabled).toBe(true);
    expect(
      screen.getByText(/only arrival pickups can be booked beforehand/i)
    ).toBeTruthy();
  });

  it('departure and cancelled render the closed state with no form', () => {
    const { unmount } = renderSection(makeStay({ phase: 'departure', status: 'checked_in' }));
    expect(screen.getByText(/at departure/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
    unmount();

    renderSection(makeStay({ phase: 'pre_arrival', status: 'cancelled' }));
    expect(screen.getByText(/cancelled/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  });

  it('renders a live status chip per request', () => {
    renderSection(makeStay(), [
      { id: 'r1', kind: 'concierge', type: 'restaurant_booking', title: 'Dinner at 8', status: 'open' },
      { id: 'r2', kind: 'order', title: 'Room service order', status: 'in_progress', total: 170 },
    ]);
    expect(screen.getByText('Dinner at 8')).toBeTruthy();
    expect(screen.getByText('open')).toBeTruthy();
    expect(screen.getByText('in progress')).toBeTruthy();
    expect(screen.getByText('R 170.00')).toBeTruthy();
  });
});
