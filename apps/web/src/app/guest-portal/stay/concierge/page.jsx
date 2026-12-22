/* apps/web/src/app/guest-portal/stay/concierge/page.jsx — F8-01 parity
 * Guest concierge — requests persist as ConciergeItems and render through
 * the unified useGuestRequests() hook (offline queue + duplicate retry
 * included). The hand-rolled /v1/concierge/guest fetch is deleted.
 */
import { useState } from 'react';
import { AlarmClock, UtensilsCrossed, Ticket, Gift, CheckCircle2, Clock } from 'lucide-react';
import { useGuestRequests, useSubmitGuestRequest } from '../../../../hooks/useGuestRequests';

const REQUEST_TYPES = [
  { value: 'wake_up_call', label: 'Wake-up call', icon: AlarmClock },
  { value: 'restaurant_booking', label: 'Restaurant booking', icon: UtensilsCrossed },
  { value: 'activity_booking', label: 'Activity booking', icon: Ticket },
  { value: 'special_request', label: 'Special request', icon: Gift },
];

const STATUS_LABEL = {
  queued: { text: 'Queued — not sent yet', cls: 'bg-warning/10 text-[var(--warning-soft-fg)]' },
  open: { text: 'Received', cls: 'bg-info/10 text-[var(--info-soft-fg)]' },
  in_progress: { text: 'In progress', cls: 'bg-primary/10 text-[var(--foreground)]' },
  done: { text: 'Done', cls: 'bg-success/10 text-success' },
  cancelled: { text: 'Cancelled', cls: 'bg-danger/10 text-[var(--danger-soft-fg)]' },
};

export default function GuestConciergePage() {
  const [form, setForm] = useState({ type: 'wake_up_call', title: '', description: '', when: '' });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const { data: requests = [] } = useGuestRequests();
  const submitRequest = useSubmitGuestRequest();
  const mine = requests.filter((r) => r.kind === 'concierge');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await submitRequest.mutateAsync({
        kind: 'concierge',
        type: form.type,
        title: form.title,
        message: form.description || undefined,
        scheduledAt: form.when ? new Date(form.when).toISOString() : undefined,
        clientMutationId: crypto.randomUUID(),
      });
      setNotice('Request sent — the front desk has it on their concierge board.');
      setForm({ type: 'wake_up_call', title: '', description: '', when: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const inputCls =
    'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary';

  return (
    <div className="mx-auto max-w-xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-text-primary">Concierge</h1>
        <p className="text-sm text-text-muted">
          Wake-up calls, bookings and requests go straight to the front desk board.
        </p>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-md border border-success/20 bg-success/10 px-4 py-2 text-sm text-success">
          <CheckCircle2 size={14} /> {notice}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-danger/20 bg-danger/10 px-4 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="grid grid-cols-2 gap-2">
          {REQUEST_TYPES.map((t) => {
            const Icon = t.icon;
            const active = form.type === t.value;
            return (
              <button
                type="button"
                key={t.value}
                onClick={() => setForm((f) => ({ ...f, type: t.value }))}
                className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-sm ${
                  active
                    ? 'border-primary bg-primary/10 text-[var(--foreground)]'
                    : 'border-border bg-surface text-text-secondary'
                }`}
              >
                <Icon size={15} /> {t.label}
              </button>
            );
          })}
        </div>

        <input
          required
          placeholder={
            form.type === 'wake_up_call' ? 'e.g. Wake me at 6:30' : 'What would you like?'
          }
          value={form.title}
          onChange={set('title')}
          className={inputCls}
        />

        {form.type === 'wake_up_call' && (
          <input
            type="datetime-local"
            value={form.when}
            onChange={set('when')}
            className={inputCls}
          />
        )}

        <textarea
          placeholder="Details (optional)"
          value={form.description}
          onChange={set('description')}
          rows={2}
          className={inputCls}
        />

        <button
          disabled={submitRequest.isPending}
          className="w-full rounded-md bg-primary py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40"
        >
          {submitRequest.isPending ? 'Sending…' : 'Send request'}
        </button>
      </form>

      {mine.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-text-primary">My requests</h2>
          {mine.map((r) => {
            const st = STATUS_LABEL[r.status] ?? STATUS_LABEL.open;
            return (
              <div
                key={r.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-text-primary">{r.title}</p>
                  {r.createdAt && (
                    <p className="flex items-center gap-1 text-xs text-text-muted">
                      <Clock size={10} /> {new Date(r.createdAt).toLocaleString('en-ZA')}
                    </p>
                  )}
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${st.cls}`}>
                  {st.text}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
