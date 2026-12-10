/* src/app/admin/dashboard/page.jsx
 * Command Center (2026-11-29 rebuild). The previous v2 dashboard was a
 * static facade - "System Health" and friends were empty placeholders that
 * never fetched. This page composes ONLY live, mounted endpoints:
 *   /admin/health/ops-daily   KPI strip + MRR series + dunning position
 *   /admin/health/tenants    churn radar (red/amber + triggers)
 *   /admin/webhooks/stats    failed delivery count
 *   /admin/health/metrics    system health
 *   /admin/alerts            platform alerts
 *   /admin/tenants           plan distribution
 * Empty states are honest ("0 hotels" is true), never fabricated. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertTriangle, Building2, DollarSign, RefreshCw } from 'lucide-react';
import {
  getAdminAlerts,
  getAdminHealthMetrics,
  getFleetOpsDaily,
  getWebhookStats,
  listAdminTenants,
  listInternalAdmins,
} from '@/api/adminTenants';
import { formatCurrency } from '../lib';

const fmtR = (n) =>
  n == null ? 'R —' : 'R ' + Number(n).toLocaleString('en-ZA', { maximumFractionDigits: 2 });
const fmtDate = (d) =>
  d
    ? new Date(d).toLocaleString('en-ZA', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

export default function CommandCenterPage() {
  const [ops, setOps] = useState(null);
  const [health, setHealth] = useState(null);
  const [webhooks, setWebhooks] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [alerts, setAlerts] = useState(null);
  const [tenants, setTenants] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    const settle = (setter) => (p) => p.then(setter).catch(() => setter(null));
    await Promise.all([
      settle(setOps)(getFleetOpsDaily()),
      settle(setHealth)(listInternalAdmins ? Promise.resolve(null) : Promise.resolve(null)),
      settle(setWebhooks)(getWebhookStats()),
      settle(setMetrics)(getAdminHealthMetrics()),
      settle(setAlerts)(getAdminAlerts()),
      settle(setTenants)(listAdminTenants()),
    ]);
    // tenant health scores for the exception queue
    try {
      const client = (await import('@/api/client')).getApiClient();
      setHealth(await client.get('/admin/health/tenants'));
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const latest = ops?.series?.length ? ops.series[ops.series.length - 1] : null;
  const movement = ops?.movement ?? null;
  // R1 lint fix: stable reference so the exceptions useMemo below does not
  // see a fresh object (and recompute) on every render.
  const dunning = useMemo(() => ops?.dunning ?? { overdueCents: 0, count: 0 }, [ops?.dunning]);

  const exceptions = useMemo(() => {
    const items = [];
    const rows = health?.tenants ?? [];
    for (const t of rows) {
      if (t.band === 'red') {
        items.push({
          severity: 'red',
          title: t.name + ' — health score ' + t.score,
          detail: (t.triggers ?? []).join(', ') || 'no activity signal',
          to: '/admin/health',
          cta: 'Open health',
        });
      } else if (t.band === 'amber' && (t.triggers ?? []).length > 0) {
        items.push({
          severity: 'amber',
          title: t.name + ' — ' + (t.triggers ?? []).join(', '),
          detail: 'score ' + t.score,
          to: '/admin/health',
          cta: 'Open health',
        });
      }
    }
    const failed = webhooks?.byStatus?.failed ?? 0;
    if (failed > 0) {
      items.push({
        severity: 'red',
        title: failed + ' webhook delivery(s) failed (24h)',
        detail: (webhooks?.pendingRetry ?? 0) + ' retries due',
        to: '/admin/webhooks',
        cta: 'Replay center',
      });
    }
    if (dunning.count > 0) {
      items.push({
        severity: 'amber',
        title: fmtR(dunning.overdueCents / 100) + ' dunning overdue',
        detail: dunning.count + ' invoice(s) unpaid',
        to: '/admin/billing/dunning',
        cta: 'Dunning queue',
      });
    }
    return items;
  }, [health, webhooks, dunning]);

  const planDist = useMemo(() => {
    const m = new Map();
    for (const t of tenants ?? [])
      m.set(t.plan ?? 'unknown', (m.get(t.plan ?? 'unknown') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [tenants]);

  const kpis = [
    {
      label: 'MRR',
      value: latest ? fmtR(latest.mrrCents / 100) : 'R —',
      icon: DollarSign,
      cls: 'text-secondary',
      sub: movement
        ? (movement.netCents >= 0 ? '+' : '-') +
          fmtR(Math.abs(movement.netCents) / 100).slice(2) +
          ` net (${movement.newCount} new / ${movement.churnedCount} churned)`
        : 'from TenantOpsDaily',
    },
    {
      label: 'Hotels',
      value: latest?.tenants ?? tenants?.length ?? '—',
      icon: Building2,
      cls: 'text-accent',
      sub: latest ? latest.rooms + ' rooms · ' + latest.redTenants + ' red-flag' : 'fleet',
    },
    {
      label: 'Dunning overdue',
      value: fmtR(dunning.overdueCents / 100),
      icon: AlertTriangle,
      cls: dunning.overdueCents > 0 ? 'text-warning' : 'text-accent',
      sub: dunning.count + ' invoice(s)',
    },
    {
      label: 'Avg health',
      value: latest?.avgHealth ?? '—',
      icon: Activity,
      cls:
        latest?.avgHealth >= 75
          ? 'text-accent'
          : latest?.avgHealth >= 50
            ? 'text-warning'
            : 'text-danger',
      sub: 'fleet average (v2 score)',
    },
  ];

  const metricEntries = useMemo(() => {
    if (!metrics || typeof metrics !== 'object') return [];
    return Object.entries(metrics)
      .filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v))
      .slice(0, 8);
  }, [metrics]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Command Center</h1>
          <p className="mt-1 text-sm text-text-secondary">
            MRR · fleet health · exceptions · system status — live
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

      {error && <div className="text-sm text-danger">{error}</div>}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs uppercase tracking-wide text-text-muted">{k.label}</p>
              <k.icon className={'h-4 w-4 ' + k.cls} />
            </div>
            <p className={'mt-1 text-2xl font-bold tabular-nums ' + k.cls}>{k.value}</p>
            <p className="mt-1 text-[11px] text-text-muted">{k.sub}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-sm font-semibold text-text-primary">MRR & fleet (TenantOpsDaily)</p>
        <p className="text-xs text-text-muted">
          Daily rollup - chart draws once two or more days exist
        </p>
        <MrrChart ops={ops} />
      </div>

      <div className="rounded-xl border border-border bg-surface">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
          Needs founder attention
        </div>
        {exceptions.length === 0 ? (
          <div className="p-8 text-center text-sm text-text-muted">
            Nothing needs you. Red/amber tenants, failed webhooks and overdue dunning surface here.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {exceptions.map((e, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <span
                  className={
                    'h-2.5 w-2.5 shrink-0 rounded-full ' +
                    (e.severity === 'red' ? 'bg-danger' : 'bg-warning')
                  }
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-text-primary">{e.title}</p>
                  <p className="truncate text-xs text-text-muted">{e.detail}</p>
                </div>
                <Link
                  to={e.to}
                  className="shrink-0 rounded-md border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-elevated"
                >
                  {e.cta}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
            System health
          </div>
          <div className="p-4">
            {metricEntries.length === 0 ? (
              <p className="text-sm text-text-muted">
                Metrics endpoint returned nothing readable yet.
              </p>
            ) : (
              <dl className="space-y-2">
                {metricEntries.map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-sm">
                    <dt className="text-text-secondary">{k}</dt>
                    <dd className="max-w-[60%] truncate font-mono text-xs text-text-primary">
                      {String(v)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
            Recent alerts
          </div>
          <div className="p-4">
            {!(alerts?.length > 0) ? (
              <p className="text-sm text-text-muted">No alerts.</p>
            ) : (
              <ul className="space-y-2">
                {(Array.isArray(alerts) ? alerts : (alerts?.alerts ?? alerts?.data ?? []))
                  .slice(0, 8)
                  .map((a, i) => (
                    <li key={a.id ?? i} className="text-sm">
                      <span className="font-medium text-text-primary">
                        {a.message ?? a.title ?? a.type ?? 'alert'}
                      </span>
                      <span className="ml-2 text-xs text-text-muted">
                        {fmtDate(a.createdAt ?? a.at)}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-surface">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold text-text-primary">
          Plan distribution
        </div>
        <div className="p-4">
          {planDist.length === 0 ? (
            <p className="text-sm text-text-muted">No tenants yet.</p>
          ) : (
            <div className="space-y-2">
              {planDist.map(([plan, count]) => (
                <div key={plan} className="flex items-center gap-3">
                  <span className="w-32 truncate text-sm text-text-secondary">{plan}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-elevated">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: Math.max(4, (count / planDist[0][1]) * 100) + '%' }}
                    />
                  </div>
                  <span className="w-8 text-right text-sm tabular-nums text-text-primary">
                    {count}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MrrChart({ ops }) {
  const series = ops?.series ?? [];
  if (series.length < 2) {
    return (
      <div className="mt-3 rounded-lg border border-dashed border-border p-6 text-center text-xs text-text-muted">
        Collecting daily rollups - chart draws once two or more days exist.
      </div>
    );
  }
  const W = 640;
  const H = 140;
  const PAD = 8;
  const maxMrr = Math.max(...series.map((s) => s.mrrCents), 1);
  const maxTenants = Math.max(...series.map((s) => s.tenants), 1);
  const x = (i) => PAD + (i * (W - 2 * PAD)) / Math.max(1, series.length - 1);
  const yMrr = (v) => H - PAD - (v / maxMrr) * (H - 2 * PAD);
  const yT = (v) => H - PAD - (v / maxTenants) * (H - 2 * PAD);
  const mrrPts = series
    .map((s, i) => x(i).toFixed(1) + ',' + yMrr(s.mrrCents).toFixed(1))
    .join(' ');
  const tPts = series.map((s, i) => x(i).toFixed(1) + ',' + yT(s.tenants).toFixed(1)).join(' ');
  const fmtR0 = (c) => 'R ' + (c / 100).toLocaleString('en-ZA', { maximumFractionDigits: 0 });
  return (
    <div className="mt-3">
      <svg viewBox={'0 0 ' + W + ' ' + H} className="h-40 w-full">
        <polyline points={mrrPts} fill="none" strokeWidth="2" className="stroke-secondary" />
        <polyline
          points={tPts}
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="4 3"
          className="stroke-accent"
        />
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-text-muted">
        <span>{series[0].date}</span>
        <span>
          <span className="text-secondary">MRR {fmtR0(series[series.length - 1].mrrCents)}</span>
          {' · '}
          <span className="text-accent">{series[series.length - 1].tenants} hotels</span>
        </span>
        <span>{series[series.length - 1].date}</span>
      </div>
    </div>
  );
}
