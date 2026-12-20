import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePropertyStore } from '../../stores/propertyStore';
import { useDeviceAlertHides } from '../../lib/useDeviceAlertHides';
import type { AttentionItem } from './dashboardContracts';

export default function NeedsAttention({
  items,
  loading = false,
}: {
  items: AttentionItem[];
  businessDate?: string;
  loading?: boolean;
}) {
  const propertyId = usePropertyStore((state) => state.currentPropertyId);
  const { hiddenIds, hide, unhide, unhideAll } = useDeviceAlertHides(propertyId);
  const [showHidden, setShowHidden] = useState(false);
  const visible = showHidden ? items : items.filter((item) => !hiddenIds.includes(item.id));
  const hiddenCount = items.filter((item) => hiddenIds.includes(item.id)).length;

  const badgeClass = (severity: AttentionItem['severity']) =>
    severity === 'critical'
      ? 'bg-surface-elevated text-danger'
      : severity === 'warning'
        ? 'bg-surface-elevated text-warning'
        : 'bg-surface-elevated text-info';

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
          {visible.map((item) => {
            const isHidden = hiddenIds.includes(item.id);
            return (
              <li key={item.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${badgeClass(item.severity)}`}
                  >
                    {item.severity}
                  </span>
                  <button
                    type="button"
                    onClick={() => (isHidden ? unhide(item.id) : hide(item.id))}
                    className="text-[11px] font-medium text-text-muted underline"
                  >
                    {isHidden ? 'Unhide on this device' : 'Hide on this device'}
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
            );
          })}
        </ul>
      )}
      {hiddenCount > 0 && (
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setShowHidden((shown) => !shown)}
            className="text-xs font-medium text-secondary underline"
          >
            {showHidden ? 'Hide hidden items' : `Show hidden on this device (${hiddenCount})`}
          </button>
          {showHidden && (
            <button
              type="button"
              onClick={unhideAll}
              className="text-xs font-medium text-secondary underline"
            >
              Unhide all on this device
            </button>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] text-text-muted">
        Device-local hiding only — never an organisation acknowledgement.
      </p>
    </section>
  );
}
