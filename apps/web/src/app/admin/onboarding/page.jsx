/* src/app/admin/onboarding/page.jsx
 * 5-Gate Pilot & Cutover Tracker (Phase 3, blueprint Pillar 4 Tab 1).
 * Per-tenant: Legal/SARS/POPIA -> Spaces & rates -> Paystack live (R10) ->
 * Legacy import -> Channel parity. Gates 2/3/5 show live-data verification
 * from the readiness-style counts; 1/4 are founder sign-off. */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Rocket } from 'lucide-react';
import { listCutovers, setCutoverGate } from '@/api/adminTenants';

const STATUS_CLS = {
  pass: 'border-accent/30 bg-accent/10 text-accent',
  blocked: 'border-danger/30 bg-danger/10 text-danger',
  skipped: 'border-border bg-surface-elevated text-text-muted',
  pending: 'border-info/30 bg-info/10 text-info',
};
const STATUS_LABEL = { pass: 'Pass', blocked: 'Blocked', skipped: 'Skipped', pending: 'Pending' };

export default function OnboardingPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // {tenant, gate}
  const [toast, setToast] = useState(null);

  const notify = (msg, isErr) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3200);
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await listCutovers());
    } catch (e) {
      setError(e.message);
      setData({ items: [] });
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const items = data?.items ?? [];
  const fullyCut = items.filter((t) => t.progressPct === 100).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-text-primary">
            <Rocket className="h-6 w-6" /> 5-Gate Cutover Tracker
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            {items.length} tenants · {fullyCut} fully cut over · gates 2/3/5 auto-verify against
            live data
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm text-text-primary hover:bg-surface-elevated"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {error && <div className="text-sm text-danger">Could not load: {error}</div>}

      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b border-border bg-background">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                Tenant
              </th>
              {(data?.gateDefs ?? []).map((g) => (
                <th
                  key={g.key}
                  className="px-2 py-3 text-center text-[10px] font-medium uppercase tracking-wider text-text-secondary"
                >
                  {g.label.split(',')[0]}
                </th>
              ))}
              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                Progress
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((t) => (
              <tr key={t.tenantId} className="hover:bg-background/40">
                <td className="px-4 py-3">
                  <p className="font-medium text-text-primary">{t.name}</p>
                  <p className="text-xs text-text-muted">
                    {t.plan} · {t.tenantStatus}
                  </p>
                </td>
                {t.gates.map((g) => (
                  <td key={g.key} className="px-2 py-3 text-center">
                    <button
                      type="button"
                      title={g.hint + (g.liveCounts ? liveSummary(g) : '')}
                      onClick={() => setModal({ tenant: t, gate: g })}
                      className={
                        'relative inline-flex h-8 min-w-[64px] items-center justify-center rounded-full border px-2 text-[11px] font-medium ' +
                        (STATUS_CLS[g.status] ?? STATUS_CLS.pending)
                      }
                    >
                      {STATUS_LABEL[g.status] ?? g.status}
                      {g.liveDone && (
                        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent" />
                      )}
                    </button>
                  </td>
                ))}
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-surface-elevated">
                      <div
                        className={
                          'h-full rounded-full ' + (t.progressPct === 100 ? 'bg-accent' : 'bg-info')
                        }
                        style={{ width: t.progressPct + '%' }}
                      />
                    </div>
                    <span className="text-xs tabular-nums text-text-muted">{t.progressPct}%</span>
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-text-muted">
                  No tenants yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <GateModal
          tenant={modal.tenant}
          gate={modal.gate}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            load();
          }}
          notify={notify}
        />
      )}

      {toast && (
        <div
          className={
            'fixed bottom-4 right-4 rounded-lg border px-4 py-2 text-sm ' +
            (toast.isErr
              ? 'border-danger/30 bg-danger/10 text-danger'
              : 'border-accent/30 bg-accent/10 text-accent')
          }
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}

function liveSummary(g) {
  const c = g.liveCounts;
  if (!c) return '';
  if (g.key === 'spaces_rates')
    return ` Live: ${c.roomTypes} room types, ${c.rooms} rooms, ${c.ratePlans} rate plans.`;
  if (g.key === 'payments_live')
    return ` Live: rail ${c.payments > 0 ? 'proven (' + c.payments + ' payment(s))' : 'not yet proven'}.`;
  if (g.key === 'channel_cutover') return ` Live: ${c.channels} channel connection(s).`;
  return '';
}

function GateModal({ tenant, gate, onClose, onDone, notify }) {
  const [status, setStatus] = useState(gate.status);
  const [note, setNote] = useState(gate.note ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await setCutoverGate(tenant.tenantId, gate.key, { status, note });
      onDone();
    } catch (e) {
      notify(e.message, true);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-2xl">
        <h2 className="text-lg font-bold text-text-primary">{gate.label}</h2>
        <p className="mt-1 text-sm text-text-secondary">{tenant.name}</p>
        <p className="mt-2 text-xs text-text-muted">
          {gate.hint}
          {liveSummary(gate)}
        </p>
        {gate.at && (
          <p className="mt-1 text-[11px] text-text-muted">
            Last set {new Date(gate.at).toLocaleString('en-ZA')} {gate.by ? 'by ' + gate.by : ''}
          </p>
        )}
        <div className="mt-4 space-y-3">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary"
          >
            <option value="pending">Pending</option>
            <option value="pass">Pass</option>
            <option value="blocked">Blocked</option>
            <option value="skipped">Skipped (not applicable)</option>
          </select>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="Sign-off note (who verified, doc reference, import batch id…)"
            className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary"
          />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md border border-border px-4 text-sm text-text-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={save}
            className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save gate'}
          </button>
        </div>
      </div>
    </div>
  );
}
