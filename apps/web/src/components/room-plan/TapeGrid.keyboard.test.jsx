/** @vitest-environment jsdom */
import React from 'react';
globalThis.React = React;
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TapeGrid from './TapeGrid';

const baseProps = () => ({
  property: { id: 'p1', name: 'Demo', currency: 'ZAR' },
  rooms: [
    {
      id: 'room-1',
      number: '101',
      floor: '1',
      housekeepingStatus: 'clean',
      roomTypeId: 't1',
      roomType: { id: 't1', name: 'King', code: 'K', baseOccupancy: 2 },
    },
    {
      id: 'room-2',
      number: '102',
      floor: '1',
      housekeepingStatus: 'dirty',
      roomTypeId: 't1',
      roomType: { id: 't1', name: 'King', code: 'K', baseOccupancy: 2 },
    },
  ],
  roomTypes: [{ id: 't1', name: 'King', code: 'K', baseOccupancy: 2, maxOccupancy: 3 }],
  reservations: [
    {
      id: 'r1',
      guestName: 'Ada',
      confirmationNumber: 'VK-1',
      status: 'confirmed',
      arrivalDate: '2026-01-01',
      departureDate: '2026-01-03',
      roomId: 'room-1',
      roomTypeId: 't1',
      openTraces: 0,
      companionsCount: 0,
      balance: 0,
    },
  ],
  stays: [
    { reservationId: 'r1', roomId: 'room-1', date: '2026-01-01' },
    { reservationId: 'r1', roomId: 'room-1', date: '2026-01-02' },
  ],
  blocks: [],
  restrictions: [],
  holds: [],
  dayStats: [],
  from: '2026-01-01',
  to: '2026-01-04',
  density: 'comfortable',
  selectedIds: new Set(),
  collapsedTypes: new Set(),
  onToggleType: vi.fn(),
  onToggleSelect: vi.fn(),
  onCellContext: vi.fn(),
  onCellDoubleClick: vi.fn(),
  onReservationContext: vi.fn(),
  onReservationClick: vi.fn(),
  onBlockContext: vi.fn(),
  onMoveReservation: vi.fn(),
});

describe('TapeGrid APG grid contract', () => {
  let props;

  beforeEach(() => {
    props = baseProps();
    render(<TapeGrid {...props} />);
  });

  afterEach(cleanup);

  it('is a single-Tab-stop grid with true row count', () => {
    const grid = document.querySelector('[role="grid"]');
    expect(grid).toBeTruthy();
    expect(grid.getAttribute('tabindex')).toBe('0');
    expect(grid.getAttribute('aria-rowcount')).toBe('2');
    const rows = document.querySelectorAll('[aria-rowindex]');
    expect(rows.length).toBeGreaterThan(0);
  });

  it('arrow keys move the active cell', () => {
    const grid = document.querySelector('[role="grid"]');
    grid.focus();
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(document.activeElement.getAttribute('data-row')).toBe('1');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(document.activeElement.getAttribute('data-col')).toBe('1');
  });

  it('Enter opens the focused reservation, Space selects it', () => {
    const grid = document.querySelector('[role="grid"]');
    grid.focus();
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    expect(props.onReservationClick).toHaveBeenCalledWith('r1');
    fireEvent.keyDown(document.activeElement, { key: ' ' });
    expect(props.onToggleSelect).toHaveBeenCalledWith('r1');
  });

  it('Escape cancels an active drag without moving', () => {
    const grid = document.querySelector('[role="grid"]');
    grid.focus();
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(props.onMoveReservation).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(grid);
  });
});
