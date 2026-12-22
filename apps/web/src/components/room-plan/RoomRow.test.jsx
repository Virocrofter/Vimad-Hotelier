/** @vitest-environment jsdom */
import React from 'react';
globalThis.React = React;
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RoomRow from './RoomRow';

const room = {
  id: 'room-1',
  number: '101',
  floor: '1',
  housekeepingStatus: 'clean',
  roomType: { name: 'King' },
};
const days = ['2026-01-01', '2026-01-02', '2026-01-03'];

function renderRow(overrides = {}) {
  const props = {
    room,
    days,
    dayW: 68,
    rowH: 52,
    compact: false,
    today: '2026-01-02',
    segments: [],
    blocks: [],
    multiRoomResIds: new Set(),
    onCellContext: vi.fn(),
    onCellDoubleClick: vi.fn(),
    onBlockContext: vi.fn(),
    ...overrides,
  };
  render(<RoomRow {...props} />);
  return props;
}

describe('RoomRow booking cells', () => {
  afterEach(cleanup);

  it('free cells are bookable and fire the create handler', () => {
    const props = renderRow();
    const cell = document.querySelector('[data-testid="cell-room-1-2026-01-03"]');
    expect(cell.getAttribute('data-bookable')).toBe('true');
    fireEvent.doubleClick(cell);
    expect(props.onCellDoubleClick).toHaveBeenCalledWith('room-1', '2026-01-03');
  });

  it('cells under an out-of-order block are non-bookable and refuse creation', () => {
    const props = renderRow({
      blocks: [
        {
          id: 'b1',
          roomId: 'room-1',
          type: 'ooo',
          reason: 'AC repair',
          startDate: '2026-01-01',
          endDate: '2026-01-03',
        },
      ],
    });
    const covered = document.querySelector('[data-testid="cell-room-1-2026-01-01"]');
    expect(covered.getAttribute('data-bookable')).toBe('false');
    fireEvent.doubleClick(covered);
    expect(props.onCellDoubleClick).not.toHaveBeenCalled();
  });

  it('room blocks render hatched with name and release date', () => {
    renderRow({
      blocks: [
        {
          id: 'b1',
          roomId: 'room-1',
          type: 'ooo',
          reason: 'AC repair',
          startDate: '2026-01-01',
          endDate: '2026-01-03',
        },
      ],
    });
    const block = document.querySelector('[data-testid="room-block-b1"]');
    expect(block).toBeTruthy();
    expect(block.getAttribute('data-hatched')).toBe('true');
    expect(block.textContent).toContain('AC repair');
    expect(block.textContent).toContain('2026-01-03');
  });
});

describe('RoomRow segments and bridges', () => {
  afterEach(cleanup);

  it('renders a segment for each stay span', () => {
    renderRow({
      segments: [{ reservationId: 'r1', roomId: 'room-1', start: '2026-01-01', end: '2026-01-03' }],
      reservations: [
        {
          id: 'r1',
          guestName: 'Ada',
          confirmationNumber: 'VK-1',
          status: 'confirmed',
          openTraces: 0,
          companionsCount: 0,
          balance: 0,
        },
      ],
    });
    const seg = document.querySelector('[data-testid="segment-r1-room-1"]');
    expect(seg).toBeTruthy();
    expect(seg.getAttribute('data-bridge')).toBe('false');
  });

  it('marks segments of multi-room stays with a bridge marker', () => {
    renderRow({
      segments: [{ reservationId: 'r1', roomId: 'room-1', start: '2026-01-01', end: '2026-01-03' }],
      reservations: [
        {
          id: 'r1',
          guestName: 'Ada',
          confirmationNumber: 'VK-1',
          status: 'confirmed',
          openTraces: 0,
          companionsCount: 0,
          balance: 0,
        },
      ],
      multiRoomResIds: new Set(['r1']),
    });
    const seg = document.querySelector('[data-testid="segment-r1-room-1"]');
    expect(seg.getAttribute('data-bridge')).toBe('true');
  });
});
