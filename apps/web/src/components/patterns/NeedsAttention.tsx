import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AttentionItem } from './dashboardContracts';

function readHidden(storageKey: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export default function NeedsAttention({
  items,
  businessDate,
  loading = false,
}: {
  items: AttentionItem[];
  businessDate: string;
  loading?: boolean;
}) {
  const storageKey = `vimad-needs-attention-device-${businessDate || 'current'}`;
  const [hidden, setHidden] = useState<string[]>(() => readHidden(storageKey));
  const [showHidden, setShowHidden] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(hidden));
    } catch {
      // Device-local hiding is best-effort and never an org acknowledgement.
    }
  }, [hidden, storageKey]);
  const visible = showHidden ? items : items.filter((item) => !hidden.includes(item.id));
  const badgeClass = (severity: AttentionItem['severity']) =>
    severity === 'critical'
      ? 'bg-danger-soft text-danger-soft-fg'
      : severity === 'warning'
        ? 'bg-warning-soft text-warning-soft-fg'
        : 'bg-info-soft text-info-soft-fg';

  return (
    <section
      aria-label="Needs Attention"
      className="rounded-xl border border-border bg-surface p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-text-primary">Needs Attention</h2>
        <span className="tnum text-xs text-text-muted">{loading ? '…' : visible.length}</span>
      </div>
      {loading ? (
        <p className="text-sm text-text-muted">Loading attention items…</p>
      ) : visible.length === 0 ? (
        <p className="py-4 text-sm text-text-secondary">Nothing needs attention right now.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((item) => (
            <li key={item.id} className="rounded-lg border border-border p-3">
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-medium ${badgeClass(item.severity)}`}
                >
                  {item.severity}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setHidden((ids) => (ids.includes(item.id) ? ids : [...ids, item.id]))
                  }
                  className="text-[11px] font-medium text-text-muted underline"
                >
                  Hide on this device
                </button>
              </div>
              {item.href ? (
                <Link
                  to={item.href}
                  className="mt-2 block text-sm font-medium text-text-primary hover:text-secondary"
                >
                  {item.title}
                </Link>
              ) : (
                <p className="mt-2 text-sm font-medium text-text-primary">{item.title}</p>
              )}
              <p className="mt-1 text-xs text-text-muted">{item.detail}</p>
            </li>
          ))}
        </ul>
      )}
      {hidden.length > 0 && (
        <button
          type="button"
          onClick={() => setShowHidden((shown) => !shown)}
          className="mt-3 text-xs font-medium text-secondary underline"
        >
          {showHidden ? 'Hide hidden items' : `Show hidden on this device (${hidden.length})`}
        </button>
      )}
    </section>
  );
}
