/* apps/web/src/components/front-desk/CheckInDialog.jsx — F6-04
 * Staff check-in with ID capture + room key issue. One primary action:
 * check in (persisting the captured ID) then issue one active key.
 * Double-submit safe: one idempotency key per dialog open, buttons disabled
 * while pending, and a 409 on the key leg means a key is already active. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { checkInReservation, issueKey } from '@/api/api-reservations';
import { ApiError } from '@/api/client';

const ID_TYPES = ['passport', 'national id', 'driver licence', 'other'];

function guestLabel(r) {
  if (r.guestName) return r.guestName;
  const g = r.guest;
  const n = g ? `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim() : '';
  return n || 'Unknown';
}

export default function CheckInDialog({ reservation, onClose }) {
  const [idDocType, setIdDocType] = useState('passport');
  const [idDocNumber, setIdDocNumber] = useState('');
  const [force, setForce] = useState(false);
  const [serverError, setServerError] = useState(null);
  const [notice, setNotice] = useState(null);
  const queryClient = useQueryClient();
  // One key per dialog open: a retried click replays the stored response
  // instead of executing twice.
  const [idemKey] = useState(() => `fd-checkin-${crypto.randomUUID()}`);

  const roomId = reservation.stays?.[0]?.roomId ?? null;
  const roomNo = reservation.roomNumber ?? reservation.stays?.[0]?.room?.number ?? null;

  const mutation = useMutation({
    mutationFn: async () => {
      await checkInReservation(reservation.id, {
        idDocType: idDocType.trim() || undefined,
        idDocNumber: idDocNumber.trim() || undefined,
        force,
        idempotencyKey: idemKey,
      });
      let keyNote = null;
      if (roomId) {
        try {
          await issueKey({
            roomId,
            reservationId: reservation.id,
            guestName: guestLabel(reservation),
            idempotencyKey: `fd-key-${idemKey}`,
          });
          keyNote = roomNo ? `Key issued for room ${roomNo}.` : 'Key issued.';
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) {
            keyNote = 'A key is already active for this room.';
          } else {
            throw e;
          }
        }
      }
      return keyNote;
    },
    onSuccess: (keyNote) => {
      queryClient.invalidateQueries({ queryKey: ['reservations'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setNotice(`Checked in${keyNote ? ` — ${keyNote}` : ''}`);
      setTimeout(onClose, 900);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409 && /not ready/i.test(e.message)) {
        setServerError(`${e.message} — tick "check in anyway" to override.`);
      } else {
        setServerError(e instanceof ApiError ? e.message : 'Check-in failed');
      }
    },
  });

  const noRoom = !roomId;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-lg">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-semibold text-text-primary">Check in</h3>
            <p className="text-sm text-text-muted">
              {guestLabel(reservation)} · #{reservation.confirmationNumber}
              {roomNo ? ` · Room ${roomNo}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary" aria-label="Close">
            ✕
          </button>
        </div>

        {noRoom && (
          <p className="mb-3 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-sm text-text-primary">
            No room assigned yet — assign a room from the reservation workspace before check-in.
          </p>
        )}
        {notice && (
          <p className="mb-3 rounded-lg border border-success/20 bg-success/5 px-3 py-2 text-sm text-success">
            {notice}
          </p>
        )}
        {serverError && (
          <p className="mb-3 rounded-lg border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="fd-id-type" className="text-sm font-medium text-text-primary">
              ID type
            </label>
            <select
              id="fd-id-type"
              value={idDocType}
              onChange={(e) => setIdDocType(e.target.value)}
              className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {ID_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="fd-id-number" className="text-sm font-medium text-text-primary">
              ID number <span className="text-text-muted">(captured on the reservation)</span>
            </label>
            <input
              id="fd-id-number"
              value={idDocNumber}
              onChange={(e) => setIdDocNumber(e.target.value)}
              placeholder="Document number"
              className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={force}
              onChange={(e) => setForce(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            Check in anyway if the room is not ready
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={mutation.isPending || Boolean(notice) || noRoom}
            onClick={() => {
              setServerError(null);
              mutation.mutate();
            }}
          >
            {mutation.isPending ? 'Checking in…' : 'Check in & issue key'}
          </Button>
        </div>
      </div>
    </div>
  );
}
