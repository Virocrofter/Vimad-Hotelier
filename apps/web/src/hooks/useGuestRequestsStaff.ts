/* apps/web/src/hooks/useGuestRequestsStaff.ts — F8-02 staff Guest requests lens */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listGuestRequests,
  listGuestRequestNotes,
  guestRequestAction,
  type GuestRequestListParams,
  type GuestRequestActionInput,
} from '../api/guestRequests';

const KEY = 'guest-requests-staff' as const;

export function useGuestRequestList(params?: GuestRequestListParams) {
  return useQuery({
    queryKey: [KEY, 'list', params],
    queryFn: () => listGuestRequests(params),
    staleTime: 1000 * 10,
    refetchInterval: 1000 * 30,
  });
}

export function useGuestRequestNotes(kind?: string, id?: string) {
  return useQuery({
    queryKey: [KEY, 'notes', kind, id],
    queryFn: () => listGuestRequestNotes(kind!, id!),
    enabled: !!kind && !!id,
  });
}

export function useGuestRequestAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      kind,
      id,
      action,
      input,
    }: {
      kind: string;
      id: string;
      action: string;
      input?: GuestRequestActionInput;
    }) => guestRequestAction(kind, id, action, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [KEY] });
    },
  });
}
