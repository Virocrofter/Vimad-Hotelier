/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTapeSelection } from './useTapeSelection';

describe('useTapeSelection', () => {
  it('toggles ids and reports membership', () => {
    const { result } = renderHook(() => useTapeSelection());
    act(() => result.current.toggle('r1'));
    expect(result.current.has('r1')).toBe(true);
    act(() => result.current.toggle('r2'));
    expect(result.current.has('r2')).toBe(true);
    act(() => result.current.toggle('r1'));
    expect(result.current.has('r1')).toBe(false);
    expect(result.current.selectedIds.has('r2')).toBe(true);
  });

  it('clears the whole selection', () => {
    const { result } = renderHook(() => useTapeSelection());
    act(() => {
      result.current.toggle('r1');
      result.current.toggle('r2');
    });
    act(() => result.current.clear());
    expect(result.current.selectedIds.size).toBe(0);
  });
});
