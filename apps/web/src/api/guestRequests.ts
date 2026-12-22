/* apps/web/src/api/guestRequests.ts — F8-02 staff Guest requests lens */
import { apiClient } from './client';

export interface GuestRequestListParams {
  status?: string;
  kind?: string;
  propertyId?: string;
  openOnly?: string;
  q?: string;
}

export const listGuestRequests = (params?: GuestRequestListParams) =>
  apiClient.get('/guest-requests', { params }).then((r) => r.data.data ?? r.data);

export const listGuestRequestNotes = (kind: string, id: string) =>
  apiClient.get(`/guest-requests/${kind}/${id}/notes`).then((r) => r.data.data ?? r.data);

export interface GuestRequestActionInput {
  assigneeId?: string;
  reason?: string;
  body?: string;
}

export const guestRequestAction = (
  kind: string,
  id: string,
  action: string,
  input: GuestRequestActionInput = {}
) =>
  apiClient
    .post(`/guest-requests/${kind}/${id}/${action}`, input)
    .then((r) => r.data.data ?? r.data);
