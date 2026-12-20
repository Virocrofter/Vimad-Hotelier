import { Link } from 'react-router-dom';
import { Money } from './Money';
import type { WorkItem } from './dashboardContracts';

export default function Worklist({
  items,
  currency,
  loading = false,
  emptyLabel,
  emptyHref,
  emptyActionLabel,
}: {
  items: WorkItem[];
  currency: string;
  loading?: boolean;
  emptyLabel: string;
  emptyHref: string;
  emptyActionLabel: string;
}) {
  return (
    <section
      aria-label="Priority Worklist"
      className="rounded-xl border border-border bg-surface p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold text-text-primary">Priority Worklist</h2>
        <span className="tnum text-xs text-text-muted">{loading ? '…' : items.length}</span>
      </div>
      {loading ? (
        <p className="text-sm text-text-muted">Loading priority work…</p>
      ) : items.length === 0 ? (
        <div className="py-4 text-sm text-text-secondary">
          <p>{emptyLabel}</p>
          <Link
            to={emptyHref}
            className="mt-2 inline-block text-xs font-medium text-secondary underline"
          >
            {emptyActionLabel}
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                to={item.href}
                className="flex items-center justify-between gap-3 py-3 hover:bg-surface-elevated"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-text-primary">
                    {item.title}
                  </span>
                  {item.detail && (
                    <span className="block text-xs text-text-muted">{item.detail}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs">
                  {item.badge && (
                    <span className="rounded bg-accent px-2 py-0.5 text-accent-foreground">
                      {item.badge}
                    </span>
                  )}
                  {item.amountMinor !== undefined && (
                    <Money amountMinor={item.amountMinor} currency={currency} />
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
