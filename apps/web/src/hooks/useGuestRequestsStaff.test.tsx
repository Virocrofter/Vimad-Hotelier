/* apps/web/src/hooks/useGuestRequestsStaff.test.tsx — F8-02 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useGuestRequestList, useGuestRequestAction } from './useGuestRequestsStaff';
import { listGuestRequests, guestRequestAction } from '../api/guestRequests';

vi.mock('../api/guestRequests', () => ({
  listGuestRequests: vi.fn(),
  listGuestRequestNotes: vi.fn(),
  guestRequestAction: vi.fn(),
}));

const mkWrapper = (qc: QueryClient) => {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
};

describe('useGuestRequestsStaff', () => {
  beforeEach(() => vi.clearAllMocks());

  it('list passes params through to the api client', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    (listGuestRequests as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const { result } = renderHook(
      () => useGuestRequestList({ status: 'open', kind: 'concierge' }),
      { wrapper: mkWrapper(qc) }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listGuestRequests).toHaveBeenCalledWith({ status: 'open', kind: 'concierge' });
  });

  it('action mutation invalidates the guest-requests-staff queryKey', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    (guestRequestAction as ReturnType<typeof vi.fn>).mockResolvedValue({});
    const { result } = renderHook(() => useGuestRequestAction(), { wrapper: mkWrapper(qc) });
    result.current.mutate({ kind: 'concierge', id: 'cx-1', action: 'ack' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(guestRequestAction).toHaveBeenCalledWith('concierge', 'cx-1', 'ack', undefined);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['guest-requests-staff'] }));
  });
});
