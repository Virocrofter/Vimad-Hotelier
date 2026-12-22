import { describe, expect, it } from 'vitest';
import { buildSegments, buildStayMap } from './useTapeData';

const stay = (reservationId: string, roomId: string, date: string) => ({
  reservationId,
  roomId,
  date,
});

describe('buildSegments', () => {
  it('merges contiguous nights into one segment', () => {
    const segs = buildSegments(
      [
        stay('r1', 'room-1', '2026-01-01'),
        stay('r1', 'room-1', '2026-01-02'),
        stay('r1', 'room-1', '2026-01-03'),
      ],
      '2026-01-01',
      '2026-01-10'
    );
    expect(segs).toEqual([
      { reservationId: 'r1', roomId: 'room-1', start: '2026-01-01', end: '2026-01-04' },
    ]);
  });

  it('splits a gap into separate segments', () => {
    const segs = buildSegments(
      [
        stay('r1', 'room-1', '2026-01-01'),
        stay('r1', 'room-1', '2026-01-02'),
        stay('r1', 'room-1', '2026-01-05'),
        stay('r1', 'room-1', '2026-01-06'),
      ],
      '2026-01-01',
      '2026-01-10'
    );
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ start: '2026-01-01', end: '2026-01-03' });
    expect(segs[1]).toMatchObject({ start: '2026-01-05', end: '2026-01-07' });
  });

  it('clips segments to the window', () => {
    const segs = buildSegments(
      [stay('r1', 'room-1', '2026-01-01'), stay('r1', 'room-1', '2026-01-09')],
      '2026-01-03',
      '2026-01-08'
    );
    expect(segs).toEqual([]);
  });

  it('emits one segment per room for a multi-room stay (bridge source)', () => {
    const segs = buildSegments(
      [
        stay('r1', 'room-1', '2026-01-01'),
        stay('r1', 'room-1', '2026-01-02'),
        stay('r1', 'room-2', '2026-01-03'),
        stay('r1', 'room-2', '2026-01-04'),
      ],
      '2026-01-01',
      '2026-01-10'
    );
    expect(segs).toHaveLength(2);
    expect(new Set(segs.map((s) => s.roomId))).toEqual(new Set(['room-1', 'room-2']));
    expect(new Set(segs.map((s) => s.reservationId))).toEqual(new Set(['r1']));
  });
});

describe('buildStayMap', () => {
  it('maps room|date to reservation ids', () => {
    const m = buildStayMap([
      stay('r1', 'room-1', '2026-01-01'),
      stay('r2', 'room-1', '2026-01-01'),
    ]);
    expect(m.get('room-1|2026-01-01')).toEqual(['r1', 'r2']);
  });
});
