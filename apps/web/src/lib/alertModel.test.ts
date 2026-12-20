/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildUnifiedAlertItems,
  deviceAlertStorageKey,
  readDeviceHides,
  writeDeviceHides,
} from './alertModel';

describe('unified alert model', () => {
  beforeEach(() => localStorage.clear());

  it('merges canonical exceptions and dashboard alerts, dedupes and sorts severity', () => {
    const items = buildUnifiedAlertItems(
      [
        {
          id: 'e1',
          title: 'Payment failed',
          detail: 'Provider rejected',
          severity: 'critical',
          actionUrl: '/app/billing',
        } as never,
        {
          id: 'e2',
          title: 'Room not ready',
          detail: 'Room 101',
          severity: 'high',
          actionUrl: 'https://external.example',
        } as never,
      ],
      [
        {
          id: 'a1',
          title: 'payment failed',
          message: 'Duplicate',
          severity: 'info',
          actionUrl: '/app/billing',
          source: 'x',
          timestamp: null,
          acknowledged: false,
        } as never,
        {
          id: 'a2',
          title: 'Night audit complete',
          message: 'Done',
          severity: 'success',
          actionUrl: '/app/night-audit',
          source: 'x',
          timestamp: null,
          acknowledged: false,
        } as never,
      ]
    );
    expect(items.map((item) => item.title)).toEqual([
      'Payment failed',
      'Room not ready',
      'Night audit complete',
    ]);
    expect(items[1].href).toBe('/app/exceptions');
    expect(items.map((item) => item.key)).toEqual(['exception:e1', 'exception:e2', 'alert:a2']);
  });

  it('stores device hide keys per property and broadcasts a same-tab change event', () => {
    const listener = vi.fn();
    window.addEventListener('vimad:alert-hide-changed', listener);
    const keyA = deviceAlertStorageKey('prop-a');
    const keyB = deviceAlertStorageKey('prop-b');
    writeDeviceHides(keyA, ['exception:e1']);
    expect(readDeviceHides(keyA)).toEqual(['exception:e1']);
    expect(readDeviceHides(keyB)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener('vimad:alert-hide-changed', listener);
  });
});
