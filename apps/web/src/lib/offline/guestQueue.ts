/* apps/web/src/lib/offline/guestQueue.ts — F8-01
 * Offline bridge for guest-portal mutations. Guest traffic rides raw fetch
 * (guestPortalApi), not the staff axios client, so the axios interceptors
 * never see it. This module routes guest submits into the SAME offline queue
 * store (db.ts) with a guestToken marker so flushQueue replays them with the
 * portal token instead of the staff session. Tokens are never printed.
 */
import { enqueueMutation } from './queue.js';
import { getPendingMutations } from './db.js';
import { guestPortalApi, getGuestToken } from '../../hooks/guestPortalApi';

const REQUESTS_PATH = (token: string) => `/v1/guest-portal/stay/${token}/requests`;

export interface QueuedGuestRequest {
  clientRef: string;
  kind: string;
  type?: string;
  title: string;
  createdAt: number;
}

/** Submit now when online; queue for replay when offline or the network dies. */
export async function queueGuestRequest(
  token: string,
  input: Record<string, unknown>
): Promise<{ id: string; kind: string; deduplicated?: boolean; queued?: boolean }> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (online) {
    try {
      return await guestPortalApi.submitRequest(token, input as never);
    } catch (err) {
      const isNetworkFailure =
        err instanceof TypeError || (err instanceof Error && err.name === 'TypeError');
      if (!isNetworkFailure) throw err;
      // Network died mid-flight — fall through and queue the write.
    }
  }
  await enqueueMutation({
    endpoint: REQUESTS_PATH(token),
    method: 'POST',
    body: input,
    guestToken: getGuestToken(),
  });
  return {
    id: String(input.clientMutationId ?? 'queued'),
    kind: String(input.kind ?? ''),
    queued: true,
  };
}

/** Queued submissions for one stay token — the hook merges these as 'queued'. */
export async function getQueuedGuestRequests(token: string): Promise<QueuedGuestRequest[]> {
  const pending = await getPendingMutations();
  return pending
    .filter((m) => m.method === 'POST' && m.endpoint.includes(REQUESTS_PATH(token)))
    .map((m) => {
      const body = (m.body ?? {}) as Record<string, unknown>;
      return {
        clientRef: String(body.clientMutationId ?? m.idempotencyKey),
        kind: String(body.kind ?? 'service_request'),
        type: body.type ? String(body.type) : undefined,
        title: String(body.title ?? 'Queued request'),
        createdAt: m.createdAt,
      };
    });
}
