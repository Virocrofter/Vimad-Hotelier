import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { Money } from './Money';
import type { StayTabModel } from './dashboardContracts';

export default function StayTabs({ tabs, currency }: { tabs: StayTabModel[]; currency: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('stayTab');
  const selected = tabs.find((tab) => tab.id === requested) ?? tabs[0];
  if (!selected) return null;

  const selectTab = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('stayTab', id);
    setSearchParams(next, { replace: true });
  };

  return (
    <section aria-label="Stay details" className="rounded-xl border border-border bg-surface p-4">
      <div
        role="tablist"
        aria-label="Stay lists"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected.id === tab.id}
            aria-controls={`stay-panel-${tab.id}`}
            onClick={() => selectTab(tab.id)}
            className={`min-h-[44px] rounded-lg px-3 text-sm font-medium ${
              selected.id === tab.id ? 'bg-accent text-accent-foreground' : 'text-text-secondary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div id={`stay-panel-${selected.id}`} role="tabpanel" className="pt-3">
        {selected.rows.length === 0 ? (
          <p className="py-3 text-sm text-text-muted">
            No {selected.label.toLowerCase()} records match the current view.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {selected.rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <Link
                    to={row.href}
                    className="block truncate text-sm font-medium text-text-primary hover:text-secondary"
                  >
                    {row.title}
                  </Link>
                  {row.subtitle && <p className="text-xs text-text-muted">{row.subtitle}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2 text-xs">
                  {row.badge && (
                    <span className="rounded bg-accent px-2 py-0.5 text-accent-foreground">
                      {row.badge}
                    </span>
                  )}
                  {row.amountMinor !== undefined && (
                    <Money amountMinor={row.amountMinor} currency={currency} />
                  )}
                  {row.nextAction && <span className="text-secondary">{row.nextAction}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
