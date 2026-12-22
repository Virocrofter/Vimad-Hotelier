/* apps/web/src/components/front-desk/SettleDialog.jsx — F6-04
 * Departures row action: settle the open folio (cash/card tender, integer
 * amounts at the folio-ledger boundary) and check out. One idempotency key
 * per leg per dialog open; buttons disabled while pending. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import {
  checkOutReservation,
  getFolio,
  listFolios,
  postFolioPayment,
} from '@/api/api-reservations';
import { ApiError } from '@/api/client';

function guestLabel(r) {
  if (r.guestName) return r.guestName;
  const g = r.guest;
  const n = g ? `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim() : '';
  return n || 'Unknown';
}

export default function SettleDialog({ reservation, onClose }) {
  const [tender, setTender] = useState('cash');
  const [amount, setAmount] = useState('');
  const [serverError, setServerError] = useState(null);
  const [notice, setNotice] = useState(null);
  const queryClient = useQueryClient();
  const [payKey] = useState(() => `fd-pay-${crypto.randomUUID()}`);
  const [coKey] = useState(() => `fd-co-${crypto.randomUUID()}`);

  const folioQuery = useQuery({
    queryKey: ['folios', 'for-reservation', reservation.id],
    queryFn: () => listFolios({ reservationId: reservation.id }),
  });
  const folio = folioQuery.data?.data?.find((f) => f.status === 'open') ?? folioQuery.data?.data?.[0];

  const detailQuery = useQuery({
    queryKey: ['folios', 'detail', folio?.id],
    queryFn: () => getFolio(folio.id),
    enabled: Boolean(folio?.id),
  });
  const items = detailQuery.data?.data?.items ?? [];

  const balance = folio ? Number(folio.balance) : null;

  const mutation = useMutation({
    mutationFn: async () => {
      if (folio && balance > 0) {
        const major = amount.trim() ? Math.round(Number(amount) * 100) / 100 : balance;
        if (!Number.isFinite(major) || major <= 0) throw new ApiError('Invalid amount', 400);
        await postFolioPayment(folio.id, {
          type: tender,
          amount: Math.round(major),
          idempotencyKey: payKey,
        });
      }
      await checkOutReservation(reservation.id, { idempotencyKey: coKey });
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reservations'] });
      queryClient.invalidateQueries({ queryKey: ['folios'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['till'] });
      setNotice('Checked out — folio closed.');
      setTimeout(onClose, 900);
    },
    onError: (e) =>
      setServerError(e instanceof ApiError ? e.message : 'Settle / check-out failed'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-lg">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-semibold text-text-primary">Settle & check out</h3>
            <p className="text-sm text-text-muted">
              {guestLabel(reservation)} · #{reservation.confirmationNumber}
            </p>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary" aria-label="Close">
            ✕
          </button>
        </div>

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

        {folioQuery.isLoading ? (
          <p className="text-sm text-text-muted">Loading folio…</p>
        ) : !folio ? (
          <p className="text-sm text-text-muted">No folio found for this reservation.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-border bg-background px-4 py-3">
              <span className="text-sm text-text-secondary">Folio balance</span>
              <span className="text-lg font-bold text-text-primary">
                {balance === null ? '—' : formatCurrency(balance)}
              </span>
            </div>

            {items.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-border">
                {items.map((i) => (
                  <div
                    key={i.id}
                    className="flex items-center justify-between border-b border-border px-4 py-2 text-sm last:border-b-0"
                  >
                    <span className="text-text-secondary">{i.description}</span>
                    <span className={Number(i.amount) < 0 ? 'text-success' : 'text-text-primary'}>
                      {formatCurrency(Math.abs(Number(i.amount)))}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {balance > 0 && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="fd-tender" className="text-sm font-medium text-text-primary">
                    Tender
                  </label>
                  <select
                    id="fd-tender"
                    value={tender}
                    onChange={(e) => setTender(e.target.value)}
                    className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="fd-amount" className="text-sm font-medium text-text-primary">
                    Amount (ZAR, blank = full balance)
                  </label>
                  <input
                    id="fd-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={balance === null ? '' : String(balance)}
                    className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={mutation.isPending || Boolean(notice) || !folio}
            onClick={() => {
              setServerError(null);
              mutation.mutate();
            }}
          >
            {mutation.isPending
              ? 'Settling…'
              : balance > 0
                ? `Settle ${formatCurrency(balance)} & check out`
                : 'Check out'}
          </Button>
        </div>
      </div>
    </div>
  );
}
