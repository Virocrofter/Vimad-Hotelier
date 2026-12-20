import { Link } from 'react-router-dom';
import type { OpsMetric } from './dashboardContracts';

export default function OpsSummary({ metrics }: { metrics: OpsMetric[] }) {
  return (
    <section
      aria-label="Operations summary"
      className="rounded-xl border border-border bg-surface p-4"
    >
      <h2 className="mb-3 text-base font-semibold text-text-primary">Operations summary</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        {metrics.map((metric) => (
          <Link
            key={metric.label}
            to={metric.href}
            className="rounded-lg bg-surface-elevated p-3 hover:bg-accent"
          >
            <p className="text-xs text-text-secondary">{metric.label}</p>
            <p className="tnum mt-1 text-lg font-semibold text-text-primary">{metric.value}</p>
            {metric.sub && <p className="mt-1 text-[11px] text-text-muted">{metric.sub}</p>}
          </Link>
        ))}
      </div>
    </section>
  );
}
