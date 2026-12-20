/** @vitest-environment jsdom */
import React, { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

globalThis.React = React;

import GuestMoreSheet from './GuestMoreSheet';

function Controlled() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open controlled More
      </button>
      <GuestMoreSheet
        open={open}
        onClose={() => setOpen(false)}
        onSignOut={vi.fn()}
        digitalKeyAvailable={false}
        triggerRef={triggerRef}
      />
    </>
  );
}

describe('GuestMoreSheet deterministic focus return', () => {
  afterEach(cleanup);

  it('returns focus to the actual More trigger after Escape and close lifecycle', async () => {
    render(
      <MemoryRouter>
        <Controlled />
      </MemoryRouter>
    );
    const trigger = screen.getByRole('button', { name: 'Open controlled More' });
    fireEvent.click(trigger);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});
