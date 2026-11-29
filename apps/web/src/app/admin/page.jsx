/* src/app/admin/page.jsx
 * Tenants & Properties directory (2026-11-29 rebuild, ground-truth contract).
 * GET /admin/tenants returns exactly: id, name, slug, plan, status,
 * userCount, propertyCount, createdAt (verified in admin.service). Health
 * band per row merges GET /admin/health/tenants (v2 score) - the churn
 * radar lives in the directory. Impersonation entry in the drawer (ticket +
 * mode, 60-min session). No fabricated columns. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApiFetch } from '@/hooks/useApiFetch';
import {
  getTenantHealthScores,
  listAdminTenants,
  startImpersonation,
  enterImpersonationSession,
} from '@/api/adminTenants';
import { enterImpersonation } from '@/lib/impersonation';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { Search, Building2, RefreshCw, X, ChevronDown, ChevronUp, Users } from 'lucide-react';
import { TenantStatusBadge, PlanBadge, TenantAvatar } from './components';

const fmtDate = (d) =>
  d
    ? new Date(d).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' })
    : '—';

const HEALTH_CLS = {
  green: 'border-accent/30 bg-accent/10 text-accent',
  amber: 'border-warning/30 bg-warning/10 text-warning',
  red: 'border-danger/30 bg-danger/10 text-danger',
  new: 'border-info/30 bg-info/10 text-info',
};

export default function AdminTenantsPage() {
  const { data: tenants, loading, error, refetch } = useApiFetch(listAdminTenants, []);
  const { data: health } = useApiFetch(getTenantHealthScores, []);

  const healthById = useMemo(() => {
    const m = new Map();
    for (const h of health?.tenants ?? []) m.set(h.id, h);
    return m;
  }, [health]);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [imp, setImp] = useState(null); // {ticket, mode, busy, error}
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' });

  const rows = useMemo(() => tenants || [], [tenants]);

  const statusOptions = useMemo(
    () => ['all', ...new Set(rows.map((t) => t.status).filter(Boolean))],
    [rows]
  );
  const planOptions = ['all'];

  const statusCounts = useMemo(() => {
    const m = new Map();
    for (const t of rows) m.set(t.status, (m.get(t.status) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows.filter((t) => {
      const matchesQ =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        String(t.plan).toLowerCase().includes(q);
      return matchesQ && (statusFilter === 'all' || t.status === statusFilter);
    });
    list.sort((a, b) => {
      let cmp = 0;
      if (sort.key === 'name') cmp = a.name.localeCompare(b.name);
      if (sort.key === 'createdAt') cmp = new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
      if (sort.key === 'properties') cmp = (a.propertyCount ?? -1) - (b.propertyCount ?? -1);
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [rows, query, statusFilter, sort]);

  const handleSort = (key) =>
    setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));

  const sortHeader = (key, label) => (
    <th
      onClick={() => handleSort(key)}
      className="cursor-pointer select-none px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary hover:text-text-primary"
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sort.key === key &&
          (sort.dir === 'asc' ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          ))}
      </span>
    </th>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Tenants & Properties</h1>
          <p className="text-sm text-text-secondary">Live directory - contract-first GTM</p>
        </div>
        <button
          type="button"
          onClick={refetch}
          className="inline-flex h-9 items-center gap-2 self-start rounded-md border border-border bg-surface px-3 text-sm text-text-primary hover:bg-surface-elevated sm:self-auto"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {statusCounts.map(([status, count]) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(statusFilter === status ? 'all' : status)}
            className={
              'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors ' +
              (statusFilter === status
                ? 'border-accent/40 bg-accent/10 text-accent'
                : 'border-border bg-surface text-text-secondary hover:bg-surface-elevated')
            }
          >
            {status}
            <span className="tabular-nums text-text-muted">{count}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            placeholder="Search by name, slug, or plan..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-10 w-full rounded-md border border-border bg-surface pl-10 pr-4 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {statusOptions.map((s) => (
            <option key={s} value={s}>
              {s === 'all' ? 'All statuses' : s}
            </option>
          ))}
        </select>
      </div>

      <p className="text-sm text-text-muted">
        Showing <span className="font-medium text-text-primary">{filtered.length}</span> of{' '}
        {rows.length} tenants
      </p>

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        {loading && (
          <div className="p-6">
            <LoadingSkeleton count={5} />
          </div>
        )}
        {error && (
          <div className="p-6">
            <ErrorState error={error} onRetry={refetch} />
          </div>
        )}
        {!loading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background">
                <tr>
                  {sortHeader('name', 'Tenant')}
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                    Status
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                    Plan
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                    Health
                  </th>
                  {sortHeader('properties', 'Properties')}
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-secondary">
                    Users
                  </th>
                  {sortHeader('createdAt', 'Created')}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((t) => {
                  const h = healthById.get(t.id);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setSelected({ ...t, health: h })}
                      className="cursor-pointer transition-colors hover:bg-background/50"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <TenantAvatar name={t.name} size="sm" />
                          <div>
                            <p className="font-medium text-text-primary">{t.name}</p>
                            <p className="font-mono text-[10px] text-text-muted">{t.slug}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <TenantStatusBadge status={t.status} />
                      </td>
                      <td className="px-4 py-3">
                        <PlanBadge plan={t.plan} />
                      </td>
                      <td className="px-4 py-3">
                        {h ? (
                          <span
                            className={
                              'inline-flex rounded-full border px-2 py-0.5 text-xs ' +
                              (HEALTH_CLS[h.band] ?? HEALTH_CLS.new)
                            }
                            title={(h.triggers ?? []).join(', ')}
                          >
                            {h.score} · {h.band}
                          </span>
                        ) : (
                          <span className="text-xs text-text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-text-primary">
                        {t.propertyCount ?? '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-text-primary">
                        {t.userCount ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-text-secondary">{fmtDate(t.createdAt)}</td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-text-muted">
                      <Building2 className="mx-auto mb-3 h-10 w-10" />
                      <p>No tenants match.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setSelected(null)}
          />
          <div className="relative w-full max-w-md overflow-auto bg-background shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface/80 px-6 py-4 backdrop-blur-md">
              <div className="flex items-center gap-3">
                <TenantAvatar name={selected.name} size="lg" />
                <div>
                  <h2 className="text-lg font-bold text-text-primary">{selected.name}</h2>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="font-mono text-xs text-text-muted">{selected.slug}</span>
                    <TenantStatusBadge status={selected.status} />
                    <PlanBadge plan={selected.plan} />
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="rounded-md p-1.5 text-text-muted hover:bg-surface-elevated"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 p-6">
              {selected.health && (
                <div className="rounded-lg border border-border bg-surface p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-text-secondary">Health (v2)</span>
                    <span
                      className={
                        'inline-flex rounded-full border px-2 py-0.5 text-xs ' +
                        (HEALTH_CLS[selected.health.band] ?? HEALTH_CLS.new)
                      }
                    >
                      {selected.health.score} · {selected.health.band}
                    </span>
                  </div>
                  {(selected.health.triggers ?? []).length > 0 && (
                    <p className="mt-2 text-xs text-text-muted">
                      Triggers: {(selected.health.triggers ?? []).join(', ')}
                    </p>
                  )}
                </div>
              )}
              <div className="space-y-3">
                {[
                  ['Tenant ID', selected.id],
                  ['Users', selected.userCount ?? '—'],
                  ['Properties', selected.propertyCount ?? '—'],
                  ['Created', fmtDate(selected.createdAt)],
                ].map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between border-b border-border pb-3 text-sm"
                  >
                    <span className="text-text-secondary">{k}</span>
                    <span className="break-all text-right font-mono text-xs text-text-primary">
                      {v}
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setImp({ ticket: '', mode: 'READ_ONLY', busy: false, error: null })}
                className="h-9 w-full rounded-md border border-accent/30 text-sm text-accent hover:bg-accent/10"
              >
                Impersonate (ticket required)
              </button>
              {imp && (
                <div className="space-y-2 rounded-lg border border-accent/30 bg-surface p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                    Impersonate {selected.name}
                  </p>
                  <input
                    value={imp.ticket}
                    onChange={(e) => setImp({ ...imp, ticket: e.target.value })}
                    placeholder="Support ticket #"
                    className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-text-primary"
                  />
                  <select
                    value={imp.mode}
                    onChange={(e) => setImp({ ...imp, mode: e.target.value })}
                    className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-text-primary"
                  >
                    <option value="READ_ONLY">Read-only</option>
                    <option value="FULL_WRITE">Full write</option>
                  </select>
                  {imp.error && <p className="text-xs text-danger">{imp.error}</p>}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={imp.busy || imp.ticket.trim().length < 3}
                      onClick={async () => {
                        setImp({ ...imp, busy: true, error: null });
                        try {
                          const session = await startImpersonation(
                            selected.id,
                            imp.mode,
                            imp.ticket.trim()
                          );
                          const entered = await enterImpersonationSession(session.id);
                          await enterImpersonation({
                            token: entered.token,
                            sessionId: session.id,
                            tenantId: selected.id,
                            tenantName: selected.name,
                            mode: session.mode,
                            ticket: session.ticket,
                            expiresAt: session.expiresAt,
                          });
                        } catch (e) {
                          setImp({ ...imp, busy: false, error: e.message });
                        }
                      }}
                      className="h-9 flex-1 rounded-md bg-accent text-sm font-medium text-white disabled:opacity-50"
                    >
                      {imp.busy ? 'Starting…' : 'Start 60-min session'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setImp(null)}
                      className="h-9 rounded-md border border-border px-3 text-sm text-text-secondary"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-start gap-2 rounded-lg border border-border bg-surface p-3 text-xs text-text-muted">
                <Users className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                The 7-tab tenant workspace (billing, usage, staff, audit, lifecycle) lands with the
                next phase - controls here never mutate local state.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
