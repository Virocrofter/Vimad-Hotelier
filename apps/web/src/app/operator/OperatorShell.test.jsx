/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

globalThis.React = React;

const flags = { enabled: true };
vi.mock('../../components/FlagsProvider', () => ({ useLiveFlag: () => flags.enabled }));
vi.mock('../../api/operator', () => ({
  getOperatorOverview: vi.fn().mockResolvedValue({ account: { name: 'Savanna Operators' } }),
}));

import OperatorLayout from './layout';
import OperatorAuthGuard from './OperatorAuthGuard';
import { useOperatorAuthStore } from '../../stores/operatorAuthStore';

function renderShell(path = '/operator') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<OperatorLayout />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('OperatorLayout shell boundaries', () => {
  beforeEach(() => {
    sessionStorage.clear();
    flags.enabled = true;
    useOperatorAuthStore.getState().setSession({
      token: 'operator-token',
      refreshToken: 'operator-refresh',
      user: { id: 'u1', email: 'ops@example.com', role: 'travel_agent', firstName: 'Sam' },
    });
  });
  afterEach(cleanup);

  it('renders all operator destinations and no staff shell controls', () => {
    renderShell();
    const nav = screen.getByTestId('operator-desktop-nav');
    for (const label of [
      'Availability',
      'New quote',
      'My options',
      'Bookings',
      'Rooming lists',
      'Statements',
      'Documents',
      'Users',
    ]) {
      expect(within(nav).getByRole('link', { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
    expect(screen.queryByText('Command Center')).toBeNull();
    expect(screen.queryByText('Property switcher')).toBeNull();
  });

  it('hides Users for operator booker and closes one mobile drawer on Escape', async () => {
    useOperatorAuthStore.getState().setSession({
      token: 'operator-token',
      refreshToken: 'operator-refresh',
      user: { id: 'u2', email: 'booker@example.com', role: 'operator_booker', firstName: 'Booker' },
    });
    renderShell();
    expect(
      within(screen.getByTestId('operator-desktop-nav')).queryByRole('link', { name: 'Users' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open operator navigation' }));
    await screen.findByRole('dialog', { name: 'Operator navigation' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Operator navigation' })).toBeNull()
    );
  });
});

describe('OperatorAuthGuard flag and session boundaries', () => {
  it('shows an honest disabled state when operator_portal is false', () => {
    flags.enabled = false;
    render(
      <MemoryRouter initialEntries={['/operator']}>
        <OperatorAuthGuard>
          <div>Protected body</div>
        </OperatorAuthGuard>
      </MemoryRouter>
    );
    expect(screen.getByText('Operator portal is not enabled')).toBeTruthy();
    expect(screen.queryByText('Protected body')).toBeNull();
  });

  it('redirects missing sessions to operator login', () => {
    flags.enabled = true;
    useOperatorAuthStore.getState().clearSession();
    render(
      <MemoryRouter initialEntries={['/operator']}>
        <Routes>
          <Route
            path="/operator"
            element={
              <OperatorAuthGuard>
                <div>Protected body</div>
              </OperatorAuthGuard>
            }
          />
          <Route path="/operator/login" element={<div>Operator login target</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Operator login target')).toBeTruthy();
  });
});
