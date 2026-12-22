/** @vitest-environment jsdom */
import React from 'react';
globalThis.React = React;
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReservationBlock from './ReservationBlock';

const reservation = {
  id: 'r1',
  guestName: 'Ada Lovelace',
  confirmationNumber: 'VK-2026-1',
  status: 'confirmed',
  openTraces: 0,
  companionsCount: 0,
  balance: 0,
};

const statusMeta = { label: 'Confirmed', stripe: 'var(--hq-state-reservation-confirmed)' };

function renderBlock(overrides = {}) {
  const props = {
    reservation,
    selected: false,
    compact: false,
    draggable: false,
    multiRoom: false,
    statusMeta,
    onClick: vi.fn(),
    onContextMenu: vi.fn(),
    ...overrides,
  };
  render(<ReservationBlock {...props} />);
  return document.querySelector('[data-testid="res-block-r1"]');
}

describe('ReservationBlock token + icon contract', () => {
  afterEach(cleanup);

  it('every status block carries an icon or pattern (never colour-only)', () => {
    const el = renderBlock();
    expect(el.querySelector('svg')).toBeTruthy();
  });

  it('stripes come from design tokens, not raw hex', () => {
    const el = renderBlock();
    const styleAttr = el.getAttribute('style') ?? '';
    expect(styleAttr).toContain('var(--hq-state-reservation-confirmed)');
    expect(el.className + styleAttr).not.toMatch(/#[0-9a-fA-F]{6}/);
  });

  it('exposes selection state for the grid', () => {
    const el = renderBlock({ selected: true });
    expect(el.getAttribute('aria-selected')).toBe('true');
  });

  it('renders a bridge marker for multi-room stays', () => {
    renderBlock({ multiRoom: true });
    const bridge = document.querySelector('[data-testid="bridge-marker"]');
    expect(bridge).toBeTruthy();
    expect(bridge.getAttribute('aria-label')).toBe('Linked stay');
  });

  it('shows the guest name and keeps confirmation in the title', () => {
    const el = renderBlock();
    expect(el.textContent).toContain('Ada Lovelace');
    expect(el.getAttribute('title')).toContain('VK-2026-1');
  });
});
