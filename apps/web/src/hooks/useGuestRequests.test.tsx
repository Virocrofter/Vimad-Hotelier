/* F8-01 hook tests — key shape, mutation invalidation, queued merge. */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { useGuestRequests, useSubmitGuestRequest } from './useGuestRequests';
import { guestPortalApi } from './guestPortalApi';

vi.mock('./guestPortalApi', () => ({
  getGuestToken: () => 'test-token',
  guestPortalApi: {
    requests: vi.fn(async () => ({
      requests: [{ id: 'r1', kind: 'concierge', title: 'T', status: 'open' }],
    })),
    submitRequest: vi.fn(async () => ({ id: 'new-1', kind: 'concierge' })),
  },
}));

const queued: { clientRef: string; kind: string; title: string; createdAt: number }[] = [];
vi.mock('../lib/offline/guestQueue', () => ({
  queueGuestRequest: vi.fn(async (_token: string, input: Record<string, unknown>) => ({
    id: 'new-1',
    kind: String(input.kind),
  })),
  getQueuedGuestRequests: vi.fn(async () => queued),
}));

function wrapper({ children }: PropsWithChildren) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useGuestRequests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queued.length = 0;
  });

  it('query key includes the stay token and data merges server + queued', async () => {
    queued.push({
      clientRef: 'q1',
      kind: 'concierge',
      title: 'Queued item',
      createdAt: Date.now(),
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useGuestRequests(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.data.length).toBe(2));
    expect(
      qc
        .getQueryCache()
        .findAll()
        .map((q) => q.queryKey)
    ).toContainEqual(['guest-requests', 'test-token']);
    expect(result.current.data[0].status).toBe('queued');
    expect(result.current.data[0].title).toBe('Queued item');
    expect(result.current.data[1].id).toBe('r1');
  });

  it('a mutation always invalidates and refetches the guest-requests key', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result: listResult } = renderHook(() => useGuestRequests(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(listResult.current.data.length).toBe(1));
    const callsBefore = vi.mocked(guestPortalApi.requests).mock.calls.length;

    const { result: mutResult } = renderHook(() => useSubmitGuestRequest(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await act(async () => {
      await mutResult.current.mutateAsync({ kind: 'concierge', title: 'New' });
    });
    await waitFor(() =>
      expect(vi.mocked(guestPortalApi.requests).mock.calls.length).toBeGreaterThan(callsBefore)
    );
  });
});
