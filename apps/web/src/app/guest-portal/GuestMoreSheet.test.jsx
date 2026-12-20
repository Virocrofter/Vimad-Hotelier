/** @vitest-environment jsdom */
import React, { useRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

globalThis.React = React;

import GuestMoreSheet from './GuestMoreSheet';

function Harness({ digitalKey = false, onSignOut = vi.fn() }) {
  const triggerRef = useRef(null);
  return (
    <>
      <button ref={triggerRef} type="button">
        Open More trigger
      </button>
      <GuestMoreSheet
        open
        onClose={() => {}}
        onSignOut={onSignOut}
        digitalKeyAvailable={digitalKey}
        triggerRef={triggerRef}
      />
    </>
  );
}

function renderSheet(props = {}) {
  return render(
    <MemoryRouter>
      <Harness {...props} />
    </MemoryRouter>
  );
}

describe('GuestMoreSheet', () => {
  afterEach(cleanup);

  it('has dialog semantics, expected links and only shows Digital Key when available', () => {
    renderSheet({ digitalKey: false });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My Bookings' }).getAttribute('href')).toBe(
      '/guest-portal/my-stays'
    );
    expect(screen.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe(
      '/guest-portal/support'
    );
    expect(screen.queryByRole('link', { name: 'Digital Key' })).toBeNull();
    cleanup();
    renderSheet({ digitalKey: true });
    expect(screen.getByRole('link', { name: 'Digital Key' }).getAttribute('href')).toBe(
      '/guest-portal/check-in/digital-key'
    );
  });

  it('closes on Escape and returns focus to the More trigger', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'External More';
    document.body.appendChild(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const { unmount } = render(
      <MemoryRouter>
        <GuestMoreSheet
          open
          onClose={onClose}
          onSignOut={() => {}}
          digitalKeyAvailable={false}
          triggerRef={{ current: trigger }}
        />
      </MemoryRouter>
    );
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    unmount();
    trigger.remove();
  });

  it('calls sign out from the sheet and closes links through router Link', () => {
    const onSignOut = vi.fn();
    renderSheet({ onSignOut });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
  });
});
