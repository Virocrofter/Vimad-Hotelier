/** @vitest-environment jsdom */
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';

globalThis.React = React;

vi.mock('./ReservationWorkspace.jsx', () => ({
  default: ({ activeTab, onTabChange }) => (
    <div data-testid="body">
      <span data-testid="active-tab">{activeTab}</span>
      <button type="button" onClick={() => onTabChange('folio')}>
        Choose folio
      </button>
    </div>
  ),
}));

import ReservationWorkspaceTabs from './ReservationWorkspaceTabs';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

describe('ReservationWorkspaceTabs URL wrapper', () => {
  afterEach(cleanup);

  it('reads ?tab and navigates with push history state', () => {
    render(
      <MemoryRouter initialEntries={['/app/reservations/detail?id=r1&tab=stay']}>
        <ReservationWorkspaceTabs reservationId="r1" />
        <LocationProbe />
      </MemoryRouter>
    );
    expect(screen.getByTestId('active-tab').textContent).toBe('stay');
    fireEvent.click(screen.getByRole('button', { name: 'Choose folio' }));
    expect(screen.getByTestId('active-tab').textContent).toBe('folio');
    expect(screen.getByTestId('location').textContent).toContain('tab=folio');
  });

  it('canonicalizes legacy #folio hash to ?tab=folio', async () => {
    render(
      <MemoryRouter initialEntries={['/app/reservations/detail?id=r1#folio']}>
        <ReservationWorkspaceTabs reservationId="r1" />
        <LocationProbe />
      </MemoryRouter>
    );
    expect(screen.getByTestId('active-tab').textContent).toBe('folio');
    await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('tab=folio'));
  });

  it('body has five forceMount panels, no old sticky nav and detail imports wrapper', () => {
    const body = readFileSync('src/app/app/reservations/detail/ReservationWorkspace.jsx', 'utf8');
    expect(body.match(/<TabsContent forceMount/g)).toHaveLength(5);
    expect(body).not.toContain('<nav className="sticky top-14');
    expect(body).toContain('<Tabs value={tab}');
    const detail = readFileSync('src/app/app/reservations/detail/page.jsx', 'utf8');
    expect(detail).toContain('./ReservationWorkspaceTabs');
  });
});
