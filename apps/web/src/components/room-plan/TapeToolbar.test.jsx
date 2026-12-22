/** @vitest-environment jsdom */
import React from 'react';
globalThis.React = React;
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TapeToolbar from './TapeToolbar';

function renderToolbar(overrides = {}) {
  const props = {
    title: 'Tape Chart',
    propertyName: 'Demo Property',
    range: 14,
    density: 'comfortable',
    isFetching: false,
    onNavigate: vi.fn(),
    onToday: vi.fn(),
    onRangeChange: vi.fn(),
    onDensityChange: vi.fn(),
    onBlockRoom: vi.fn(),
    onRefresh: vi.fn(),
    ...overrides,
  };
  render(<TapeToolbar {...props} />);
  return props;
}

describe('TapeToolbar', () => {
  afterEach(cleanup);

  it('renders navigation, range, density, block and refresh controls', () => {
    renderToolbar();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /today/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /block room/i })).toBeTruthy();
    for (const r of [7, 14, 30, 90]) {
      expect(screen.getByRole('button', { name: String(r) })).toBeTruthy();
    }
  });

  it('fires the right callback for each control', () => {
    const props = renderToolbar();
    fireEvent.click(screen.getByRole('button', { name: /today/i }));
    expect(props.onToday).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(props.onNavigate).toHaveBeenCalledWith(-1);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(props.onNavigate).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: '30' }));
    expect(props.onRangeChange).toHaveBeenCalledWith(30);
    fireEvent.click(screen.getByRole('button', { name: /toggle density/i }));
    expect(props.onDensityChange).toHaveBeenCalledWith('compact');
    fireEvent.click(screen.getByRole('button', { name: /block room/i }));
    expect(props.onBlockRoom).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('marks the active range', () => {
    renderToolbar({ range: 30 });
    expect(screen.getByRole('button', { name: '30' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '14' }).getAttribute('aria-pressed')).toBe('false');
  });
});
