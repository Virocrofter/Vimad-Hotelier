/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

globalThis.React = React;

const mocks = vi.hoisted(() => ({ staffUser: { role: 'owner' } }));
vi.mock('../../stores/authStores', () => ({
  useAuthStore: (selector) => selector({ user: mocks.staffUser }),
}));

import { LegacyAgentRedirect, OperatorAdminOnly } from './OperatorAuthGuard';
import { useOperatorAuthStore } from '../../stores/operatorAuthStore';

describe('Operator route guards', () => {
  afterEach(() => {
    cleanup();
    useOperatorAuthStore.getState().clearSession();
  });

  it('redirects travel_agent to /operator and preserves staff agent lens', () => {
    mocks.staffUser = { role: 'travel_agent' };
    const first = render(
      <MemoryRouter initialEntries={['/app/agent']}>
        <Routes>
          <Route
            path="/app/agent"
            element={
              <LegacyAgentRedirect>
                <div>Staff lens</div>
              </LegacyAgentRedirect>
            }
          />
          <Route path="/operator" element={<div>Operator destination</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Operator destination')).toBeTruthy();
    first.unmount();

    mocks.staffUser = { role: 'owner' };
    render(
      <MemoryRouter initialEntries={['/app/agent']}>
        <Routes>
          <Route
            path="/app/agent"
            element={
              <LegacyAgentRedirect>
                <div>Staff lens</div>
              </LegacyAgentRedirect>
            }
          />
          <Route path="/operator" element={<div>Operator destination</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Staff lens')).toBeTruthy();
  });

  it('denies Users content to bookers and allows admins', () => {
    useOperatorAuthStore.getState().setSession({
      token: 't',
      refreshToken: 'r',
      user: { id: 'b', email: 'b@example.com', role: 'operator_booker' },
    });
    const first = render(
      <MemoryRouter>
        <OperatorAdminOnly>
          <div>Admin content</div>
        </OperatorAdminOnly>
      </MemoryRouter>
    );
    expect(screen.getByText('Operator admin access required')).toBeTruthy();
    first.unmount();

    useOperatorAuthStore.getState().setSession({
      token: 't',
      refreshToken: 'r',
      user: { id: 'a', email: 'a@example.com', role: 'operator_admin' },
    });
    render(
      <MemoryRouter>
        <OperatorAdminOnly>
          <div>Admin content</div>
        </OperatorAdminOnly>
      </MemoryRouter>
    );
    expect(screen.getByText('Admin content')).toBeTruthy();
  });
});
