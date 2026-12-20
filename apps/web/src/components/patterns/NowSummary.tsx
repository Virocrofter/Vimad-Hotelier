import { Link } from 'react-router-dom';
import { Money } from './Money';
import type { NowMeasure } from './dashboardContracts';

export default function NowSummary({
  measures,
  currency,
  loading = false,
}: {
  measures: NowMeasure[];
  currency: string;
  loading?: boolean;
}) {
  return (
    <section aria-label="Now summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {measures.map((measure) => (
        <Link
          key={measure.id}
          to={measure.href}
          className="rounded-xl border border-border bg-surface p-4 shadow-sm transition-colors hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <p className="text-xs font-medium text-text-secondary">{measure.label}</p>
          <div className="tnum mt-2 min-w-0 whitespace-nowrap text-sm font-semibold text-text-primary sm:text-base xl:text-2xl">
            {loading ? (
              '—'
            ) : measure.amountMinor !== undefined ? (
              <Money amountMinor={measure.amountMinor} currency={currency} />
            ) : (
              measure.value
            )}
          </div>
          {measure.sub && <p className="mt-1 text-[11px] text-text-muted">{measure.sub}</p>}
        </Link>
      ))}
    </section>
  );
}
