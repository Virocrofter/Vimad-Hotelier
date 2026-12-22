/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const hookMocks = vi.hoisted(() => ({
  useRoomBoard: vi.fn(),
  useRoomBoardDetail: vi.fn(),
}));

vi.mock('../../../hooks/useRoomBoard', () => ({
  useRoomBoard: hookMocks.useRoomBoard,
  useRoomBoardDetail: hookMocks.useRoomBoardDetail,
}));

vi.mock('../../../api/housekeeping', () => ({
  transitionRoomStatus: vi.fn(),
}));

import RoomBoard from './RoomBoard';

globalThis.React = React;

const boardData = {
  property: { id: 'property-1', name: 'Demo Property', code: 'DEMO' },
  date: '2026-12-20',
  stats: { total: 0, assignable: 0, dirty: 0, inProgress: 0, inspected: 0, blocked: 0 },
  cards: { arrivals: 0, departures: 0, stayovers: 0 },
  rooms: [],
};

function renderBoard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RoomBoard />
    </QueryClientProvider>
  );
}

describe('RoomBoard property resolution states', () => {
  beforeEach(() => {
    hookMocks.useRoomBoardDetail.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders an honest state when the property query is disabled', () => {
    hookMocks.useRoomBoard.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    renderBoard();

    expect(screen.getByRole('status').textContent).toContain(
      'Select a property to load the room board'
    );
  });

  it('still renders the board when property data resolves', () => {
    hookMocks.useRoomBoard.mockReturnValue({
      data: boardData,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    renderBoard();

    expect(screen.getByRole('region', { name: 'Room board' })).toBeTruthy();
    expect(screen.getByText('No rooms match this filter for Demo Property.')).toBeTruthy();
  });
});
