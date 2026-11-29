/* src/app/admin/popia/page.jsx
 * POPIA Erasure & Retention Monitor (Phase 3, blueprint Pillar 7 Tab 1).
 * Erasure/export request log · ID-scan purge position · anonymization
 * integrity (anonymized guests must keep their ZAR folio lines) ·
 * retention policies with legal-hold control. */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { getPopiaOverview, setRetentionHold } from '@/api/adminTenants';
import { formatCurrency } from '../lib';

const STATUS_CLS = {
  pending: 'border-info/30 bg-info/10 text-info',
  completed: 'border-accent/30 bg-accent/10 text-accent',
  approved: 'border-accent/30 bg-accent/10 text-accent',
  rejected: 'border-danger/30 bg-danger/10 text-danger',
  expired: 'border-border bg-surface-elevated text-text-muted',
};

export default function PopiaPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);

  const notify = (msg, isErr) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3200);
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getPopiaOverview());
    } catch (e) {
      setError(e.message);
      setData(null);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const toggleHold = async (p) => {
    try {
      await setRetentionHold(p.id, {
        legalHold: !p.legalHold,
        holdReason: p.legalHold ? null : 'Legal hold set from control plane',
      });
      notify(p.legalHold ? 'Legal hold lifted' : 'Legal hold set');
      await load();
    } catch (e) {
      notify(e.message, true);
    }
  };

  const integ = data?.integrity;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-text-primary">
            <ShieldCheck className="h-6 w-6" /> POPIA Monitor
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Erasure requests · ID-scan purge · anonymization integrity · retention holds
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

      {data && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-lg border border-border bg-surface p-4">
            <p className="text-xs uppercase tracking-wide text-text-muted">Open requests</p>
            <p
              className={
                'mt-1 text-2xl font-bold tabular-nums ' +
                (data.openRequests > 0 ? 'text-warning' : 'text-accent')
              }
            >
              {data.openRequests}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface p-4">
            <p className="text-xs uppercase tracking-wide text-text-muted">
              ID scans pending purge
            </p>
            <p
              className={
                'mt-1 text-2xl font-bold tabular-nums ' +
                (data.purge.idDocsPending > 0 ? 'text-danger' : 'text-accent')
              }
            >
              {data.purge.idDocsPending}
            </p>
            <p className="text-[11px] text-text-muted">
              {data.purge.idDocsPurged} purged · {data.purge.retentionDays}d retention ·{' '}
              {data.purge.sweep}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface p-4">
            <p className="text-xs uppercase tracking-wide text-text-muted">Anonymized guests</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-text-primary">
              {integ?.anonymizedGuests ?? '—'}
            </p>
            <p className="text-[11px] text-text-muted">
              {integ?.folioItems ?? 0} folio lines preserved
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface p-4">
            <p className="text-xs uppercase tracking-wide text-text-muted">ZAR intact</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-accent">
              {integ?.unavailable ? 'n/a' : formatCurrency(integ?.folioZar ?? 0)}
            </p>
            <p className="text-[11px] text-text-muted">
              {integ?.unavailable
                ? 'integrity check unavailable'
                : 'anonymized accounting retained'}
            </p>
          </div>
        </div>
      )}

      {data && (
        <div className="rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
            Erasure & export requests
          </div>
          {data.requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-text-muted">
              No data requests on record.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b border-border bg-background">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Type
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Tenant
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Status
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Requested by
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Created
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Completed
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.requests.map((r) => (
                    <tr key={r.id} className="hover:bg-background/40">
                      <td className="px-4 py-2 font-medium text-text-primary">{r.type}</td>
                      <td className="px-4 py-2 text-text-secondary">
                        {r.tenantName ?? r.tenantId}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={
                            'inline-flex rounded-full border px-2 py-0.5 text-xs ' +
                            (STATUS_CLS[r.status] ?? STATUS_CLS.pending)
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-text-secondary">{r.requestedBy}</td>
                      <td className="px-4 py-2 text-xs text-text-muted">
                        {r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-ZA') : '—'}
                      </td>
                      <td className="px-4 py-2 text-xs text-text-muted">
                        {r.completedAt ? new Date(r.completedAt).toLocaleDateString('en-ZA') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {data && (
        <div className="rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
            Retention policies & legal holds
          </div>
          {data.policies.length === 0 ? (
            <div className="p-8 text-center text-sm text-text-muted">
              No retention policies configured.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="border-b border-border bg-background">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Data class
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Schedule
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Legal hold
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Updated by
                    </th>
                    <th className="px-4 py-2 text-right text-xs font-medium uppercase tracking-wider text-text-secondary">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.policies.map((p) => (
                    <tr key={p.id} className="hover:bg-background/40">
                      <td className="px-4 py-2 font-medium text-text-primary">{p.dataClass}</td>
                      <td className="px-4 py-2 font-mono text-xs text-text-secondary">
                        {JSON.stringify(p.schedule)}
                      </td>
                      <td className="px-4 py-2">
                        {p.legalHold ? (
                          <span className="inline-flex rounded-full border border-danger/30 bg-danger/10 px-2 py-0.5 text-xs text-danger">
                            ON{p.holdReason ? ' — ' + p.holdReason : ''}
                          </span>
                        ) : (
                          <span className="text-xs text-text-muted">off</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs text-text-muted">{p.updatedBy ?? '—'}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => toggleHold(p)}
                          className={
                            'h-7 rounded-md border px-3 text-xs ' +
                            (p.legalHold
                              ? 'border-accent/30 text-accent hover:bg-accent/10'
                              : 'border-danger/30 text-danger hover:bg-danger/10')
                          }
                        >
                          {p.legalHold ? 'Lift hold' : 'Set hold'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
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
