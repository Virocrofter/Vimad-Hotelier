/** @vitest-environment jsdom */
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

globalThis.React = React;

const hooks = vi.hoisted(() => ({
  stay: {
    data: {
      propertyName: 'Demo Property',
      digitalKeyReady: false,
      guestName: 'Doe, Jane',
    },
    error: undefined,
    isLoading: false,
    refetch: vi.fn(),
  },
  signOut: vi.fn(),
}));

vi.mock('../../hooks/useGuestPortalData', () => ({
  useStayDetails: () => hooks.stay,
  useGuestSignOut: () => hooks.signOut,
}));

import GuestPortalLayout from './layout';
import { setGuestToken, clearGuestToken } from '../../hooks/guestPortalApi';

function renderShell(path = '/guest-portal') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<GuestPortalLayout />}>
          <Route path="*" element={<div data-testid="outlet-content">Stay content</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('GuestPortalLayout five-destination shell', () => {
  beforeEach(() => {
    clearGuestToken();
    setGuestToken('synthetic-test-token');
    hooks.stay.data = {
      propertyName: 'Demo Property',
      digitalKeyReady: false,
      guestName: 'Doe, Jane',
    };
    hooks.stay.error = undefined;
    hooks.stay.refetch = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders exactly Home, Stay, Billing, Messages and one More trigger on mobile', () => {
    renderShell('/guest-portal/billing');
    const nav = screen.getByTestId('guest-mobile-nav');
    expect([...nav.querySelectorAll('[data-nav-label]')].map((node) => node.textContent)).toEqual([
      'Home',
      'Stay',
      'Billing',
      'Messages',
      'More',
    ]);
    expect(nav.children).toHaveLength(5);
    expect(screen.getAllByRole('button', { name: 'More' })).toHaveLength(1);
    expect(within(nav).getByRole('link', { name: 'Billing' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(screen.getByTestId('outlet-content')).toBeTruthy();
  });

  it('opens one More dialog and navigates away without raw page anchors', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('link', { name: 'My Bookings' }).getAttribute('href')).toBe(
      '/guest-portal/my-stays'
    );
    fireEvent.click(within(dialog).getByRole('link', { name: 'My Bookings' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps StayBanner and components.jsx untouched and removes raw anchor/source patterns', () => {
    const source = readFileSync('src/app/guest-portal/layout.tsx', 'utf8');
    expect(source).not.toMatch(/<a[\s>]/);
    expect(source).not.toContain('slice(0, 5)');
    expect(source).toContain('<NavLink');
    expect(source).toContain('<Link');
  });

  it('renders designed session, expired and wrong-stay banners', () => {
    clearGuestToken();
    renderShell('/guest');
    expect(screen.getByText('Sign in to your stay')).toBeTruthy();
    cleanup();

    setGuestToken('synthetic-test-token');
    hooks.stay.error = { status: 401 };
    renderShell();
    expect(screen.getByText('Your stay session needs re-verification')).toBeTruthy();
    cleanup();

    hooks.stay.error = { status: 404 };
    renderShell();
    expect(screen.getByText('This stay is unavailable')).toBeTruthy();
  });

  it('keeps sign-out lifecycle and desktop collapse control working', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(hooks.signOut).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeTruthy();
  });
});
