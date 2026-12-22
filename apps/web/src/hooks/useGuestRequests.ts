/* apps/web/src/hooks/useGuestRequests.ts — F8-01
 * The ONE hook for a guest's stay requests. Query key ['guest-requests', token]
 * — the token is the stay scope (guest + property resolve server-side from it),
 * so distinct stays and guests can never share a cache entry. Every mutation
 * invalidates and refetches this key. Queued offline submissions merge into
 * the list with status 'queued' and render as 'Queued — not sent yet' until
 * the server returns a real id — a failed request never shows success.
 */
import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { guestPortalApi, getGuestToken } from './guestPortalApi';
import { getQueuedGuestRequests, queueGuestRequest } from '../lib/offline/guestQueue';
import { offlineEvents, OFFLINE_EVENTS } from '../lib/offline/events';

const tk = () => getGuestToken() ?? '';
const KEY = (token: string) => ['guest-requests', token] as const;

export interface UnifiedGuestRequest {
  id: string;
  kind: string;
  type?: string;
  title: string;
  status: string;
  total?: number;
  createdAt?: string;
}

export function useGuestRequests() {
  const token = tk();
  const queryClient = useQueryClient();
  const [queued, setQueued] = useState<UnifiedGuestRequest[]>([]);

  useEffect(() => {
    if (!token || typeof window === 'undefined') return;
    let alive = true;
    const refresh = async () => {
      const q = await getQueuedGuestRequests(token);
      if (!alive) return;
      setQueued(
        q.map((r) => ({
          id: r.clientRef,
          kind: r.kind,
          type: r.type,
          title: r.title,
          status: 'queued',
          createdAt: new Date(r.createdAt).toISOString(),
        }))
      );
      // Flush/back-online: the server list may now contain ids that were
      // queued — this query has no polling, so re-pull it explicitly.
      void queryClient.invalidateQueries({ queryKey: KEY(token) });
    };
    void refresh();
    const off1 = offlineEvents.on(OFFLINE_EVENTS.QUEUE_CHANGED, refresh);
    const off2 = offlineEvents.on(OFFLINE_EVENTS.FLUSH_DONE, refresh);
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      off1();
      off2();
      window.removeEventListener('online', onOnline);
    };
  }, [token, queryClient]);

  const query = useQuery<UnifiedGuestRequest[]>({
    queryKey: KEY(token),
    queryFn: () => guestPortalApi.requests(token),
    enabled: Boolean(token),
  });

  const data: UnifiedGuestRequest[] = [...queued, ...(query.data ?? [])];
  return { ...query, data };
}

export function useSubmitGuestRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    // F8-01: offline submissions must RUN so guestQueue can enqueue them —
    // the default 'online' networkMode pauses mutations while offline and
    // mutationFn would never fire.
    networkMode: 'always',
    mutationFn: (input: {
      kind: 'service_request' | 'concierge' | 'ticket';
      type?: string;
      title: string;
      message?: string;
      category?: string;
      priority?: string;
      scheduledAt?: string;
      clientMutationId?: string;
    }) =>
      queueGuestRequest(tk(), {
        ...input,
        clientMutationId: input.clientMutationId ?? crypto.randomUUID(),
      }),
    onSettled: () => {
      const token = tk();
      queryClient.invalidateQueries({ queryKey: KEY(token) });
      queryClient.refetchQueries({ queryKey: KEY(token) });
    },
  });
}
