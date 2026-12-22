/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTapeDrag } from './useTapeDrag';

describe('useTapeDrag', () => {
  it('drop delegates to moveReservation and resets state', async () => {
    const moveReservation = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useTapeDrag({ moveReservation }));
    act(() => result.current.start('r1'));
    expect(result.current.dragResId).toBe('r1');
    act(() => result.current.over('room-2'));
    expect(result.current.dragOverRoomId).toBe('room-2');
    await act(async () => {
      await result.current.drop('r1', 'room-2');
    });
    expect(moveReservation).toHaveBeenCalledWith('r1', 'room-2');
    expect(result.current.dragResId).toBeNull();
    expect(result.current.dragOverRoomId).toBeNull();
  });

  it('escape cancels the drag without calling moveReservation', async () => {
    const moveReservation = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useTapeDrag({ moveReservation }));
    act(() => {
      result.current.start('r1');
      result.current.over('room-2');
      result.current.cancel();
    });
    expect(result.current.dragResId).toBeNull();
    expect(result.current.dragOverRoomId).toBeNull();
    expect(moveReservation).not.toHaveBeenCalled();
  });
});
