/* src/app/guest-portal/ServicesSection.jsx — F7-04: in-stay services on the
 * guest home. Phase-driven from the F7-01 stay-phase block (the F7-02 hero
 * pattern): requests open at in_house, arrival pickups may be booked
 * pre_arrival, departure/cancelled/no_show close the section honestly.
 * Lists categories, places orders/requests through the F8-01 unified hooks,
 * and renders a live status chip per request. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ConciergeBell, BedDouble, Sparkles, Wrench, Loader2 } from 'lucide-react';
import { useGuestRequests, useSubmitGuestRequest } from '../../hooks/useGuestRequests';
import { guestPortalApi, getGuestToken } from '../../hooks/guestPortalApi';
import { formatMoneyMinor } from '../../lib/money';

const CONCIERGE_TYPES = [
  { value: 'restaurant_booking', label: 'Restaurant booking' },
  { value: 'activity_booking', label: 'Activity booking' },
  { value: 'wake_up_call', label: 'Wake-up call' },
  { value: 'special_request', label: 'Special request' },
  { value: 'airport_pickup', label: 'Airport pickup (pre-arrival OK)' },
];

const STATUS_TONE = {
  open: 'bg-info/15 text-info',
  pending: 'bg-info/15 text-info',
  queued: 'bg-warning/15 text-warning',
  in_progress: 'bg-accent/15 text-accent',
  done: 'bg-success/15 text-success',
  completed: 'bg-success/15 text-success',
  cancelled: 'bg-text-muted/15 text-text-muted',
  delivered: 'bg-success/15 text-success',
};

function StatusChip({ status }) {
  const tone = STATUS_TONE[String(status ?? '').toLowerCase()] ?? 'bg-surface-elevated text-text-secondary';
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      {String(status ?? 'unknown').replace(/_/g, ' ')}
    </span>
  );
}

export default function ServicesSection({ stay, requests: requestsProp }) {
  const token = getGuestToken();
  const queryClient = useQueryClient();
  const terminal = stay.status === 'cancelled' || stay.status === 'no_show';
  const inHouse = stay.phase === 'in_house';
  const preArrival = stay.phase === 'pre_arrival';
  const open = inHouse || (preArrival && !terminal);
  const [category, setCategory] = useState('concierge');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [ctype, setCtype] = useState('restaurant_booking');
  const [qty, setQty] = useState({});
  const [notice, setNotice] = useState(null);

  const ownRequests = useGuestRequests();
  const requests = requestsProp ?? ownRequests.data ?? [];
  const submit = useSubmitGuestRequest();

  const menuQuery = useQuery({
    queryKey: ['guest-menu', token],
    queryFn: () => guestPortalApi.commerceMenu(token).then((r) => r.menu ?? []),
    enabled: open && category === 'room_service' && Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
  const menu = menuQuery.data ?? [];

  const orderMutation = useMutation({
    mutationFn: (items) =>
      guestPortalApi.commerceOrder(token, {
        items,
        idempotencyKey: `svc-${crypto.randomUUID()}`,
      }),
    onSuccess: () => {
      setNotice('Order placed — the kitchen has it.');
      queryClient.invalidateQueries({ queryKey: ['guest-stay-requests', token] });
      setQty({});
    },
    onError: (e) => setNotice(e?.message ?? 'Order failed'),
  });

  const canSubmitConcierge = inHouse || (preArrival && /pickup|transfer|airport/i.test(ctype));

  const onSubmitRequest = () => {
    if (!title.trim()) return;
    setNotice(null);
    submit.mutate(
      { kind: 'concierge', type: ctype, title: title.trim(), message: message.trim() || undefined },
      {
        onSuccess: () => {
          setNotice('Request sent — track it below.');
          setTitle('');
          setMessage('');
        },
        onError: (e) => setNotice(e?.message ?? 'Could not send the request'),
      }
    );
  };

  const onPlaceOrder = () => {
    const items = Object.entries(qty)
      .filter(([, q]) => q > 0)
      .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
    if (items.length === 0) return;
    setNotice(null);
    orderMutation.mutate(items);
  };

  if (terminal || stay.phase === 'departure') {
    return (
      <div className="rounded-lg border border-border bg-background-secondary p-5">
        <h2 className="text-lg font-semibold text-text-primary">Services</h2>
        <p className="text-sm text-text-secondary mt-1">
          {terminal
            ? `This stay is ${stay.status === 'no_show' ? 'marked no-show' : 'cancelled'} — services are closed. Contact the property for help.`
            : 'Your stay is at departure — services are closed. Contact the front desk for help.'}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text-primary">Services</h2>
        {!inHouse && (
          <span className="text-xs text-text-muted">
            {preArrival ? 'Open at check-in — arrival pickups can be booked now' : null}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { key: 'concierge', label: 'Concierge', icon: ConciergeBell },
          { key: 'room_service', label: 'Room service', icon: BedDouble },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setCategory(key)}
            className={
              'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium border ' +
              (category === key
                ? 'border-secondary bg-secondary/10 text-text-primary'
                : 'border-border text-text-secondary hover:text-text-primary')
            }
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {notice && (
        <p className="rounded-md border border-accent/20 bg-accent/5 px-3 py-2 text-sm text-text-primary">
          {notice}
        </p>
      )}

      {category === 'concierge' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="svc-type" className="text-sm font-medium text-text-primary">
                Request type
              </label>
              <select
                id="svc-type"
                value={ctype}
                onChange={(e) => setCtype(e.target.value)}
                className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {CONCIERGE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="svc-title" className="text-sm font-medium text-text-primary">
                Title
              </label>
              <input
                id="svc-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Table for two at 8pm"
                className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={2}
            placeholder="Details (optional)"
            className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button
            onClick={onSubmitRequest}
            disabled={!canSubmitConcierge || !title.trim() || submit.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submit.isPending ? 'Sending…' : 'Send request'}
          </button>
          {!canSubmitConcierge && (
            <p className="text-xs text-text-muted">
              Concierge requests open at check-in — only arrival pickups can be booked beforehand.
            </p>
          )}
        </div>
      )}

      {category === 'room_service' && (
        <div className="space-y-3">
          {!inHouse ? (
            <p className="text-sm text-text-muted">Room service opens at check-in.</p>
          ) : menuQuery.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the menu…
            </p>
          ) : menu.length === 0 ? (
            <p className="text-sm text-text-muted">The kitchen is not taking orders right now.</p>
          ) : (
            <>
              <div className="space-y-1.5">
                {menu.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <span className="text-text-primary">{m.name}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-text-secondary">
                        {formatMoneyMinor(Math.round(Number(m.price) * 100), stay.currency ?? 'ZAR')}
                      </span>
                      <input
                        type="number"
                        min="0"
                        max="9"
                        value={qty[m.id] ?? 0}
                        onChange={(e) =>
                          setQty((q) => ({ ...q, [m.id]: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        aria-label={`Quantity for ${m.name}`}
                        className="h-8 w-14 rounded-md border border-border bg-surface px-2 text-sm text-text-primary"
                      />
                    </span>
                  </div>
                ))}
              </div>
              <button
                onClick={onPlaceOrder}
                disabled={orderMutation.isPending || !Object.values(qty).some((q) => q > 0)}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {orderMutation.isPending ? 'Placing…' : 'Place order'}
              </button>
            </>
          )}
        </div>
      )}

      {requests.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-text-primary">My requests</h3>
          <div className="space-y-1.5">
            {requests.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm"
              >
                <span className="text-text-secondary">
                  {r.title}
                  <span className="ml-2 text-xs text-text-muted">
                    {r.kind === 'order' && r.total != null
                      ? formatMoneyMinor(Math.round(Number(r.total) * 100), stay.currency ?? 'ZAR')
                      : (r.type ?? '').replace(/_/g, ' ')}
                  </span>
                </span>
                <StatusChip status={r.status} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
