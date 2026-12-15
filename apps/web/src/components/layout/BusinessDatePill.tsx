/* src/components/layout/BusinessDatePill.tsx */
import { useEffect, useState } from 'react';
import { nightAuditApi, type AuditStatus } from '../../api/night-audit';

/**
 * §4.3: server-backed business date. The pill reflects the night-audit
 * authority (property business date + day-closed state), never the browser
 * clock. Polls on a slow interval; when the status can't be loaded it shows
 * an honest placeholder instead of pretending the local date is the
 * business date.
 *
 * Runbook R1 fix: nightAuditApi.getStatus() resolves the API envelope
 * { data: AuditStatus } (see api/night-audit.ts), so the payload is
 * res.data.data — assigning res.data stored the envelope, not the status.
 * Property-scoped query keys + reset on property change land with the
 * Round 4 property-context hierarchy (runbook §3.2 P1).
 */
export function BusinessDatePill() {
  const [status, setStatus] = useState<AuditStatus | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await nightAuditApi.getStatus();
        if (!cancelled) {
          setStatus(res.data.data);
          setFailed(false);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (failed || !status?.businessDate) {
    return (
      <div className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs text-text-muted">
        Business date unavailable
      </div>
    );
  }

  const parsed = new Date(status.businessDate);
  const label = Number.isNaN(parsed.getTime())
    ? status.businessDate
    : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <div
      title={`${status.propertyName ?? 'Property'} · business date ${label}${
        status.isDayClosed ? ' (day closed)' : ''
      }${status.lastAuditStatus ? ` · last audit ${status.lastAuditStatus}` : ''}`}
      className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs ${
        status.isDayClosed
          ? 'border-accent/40 bg-accent/5 text-text-primary'
          : 'border-border bg-surface text-text-secondary'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${status.isDayClosed ? 'bg-accent' : 'bg-emerald-500'}`}
      />
      <span className="tabular-nums">{label}</span>
      {status.isDayClosed && (
        <span className="text-[10px] uppercase tracking-wide text-accent">Day closed</span>
      )}
    </div>
  );
}

export default BusinessDatePill;
