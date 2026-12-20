import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Inbox } from 'lucide-react';
import { commsApi } from '../../api/comms';
import { usePropertyStore } from '../../stores/propertyStore';
import { useDashboardAlerts } from '../../hooks/useDashboard';
import { useExceptionQueue } from '../../hooks/useExceptionQueue';
import { useDeviceAlertHides } from '../../lib/useDeviceAlertHides';
import { buildUnifiedAlertItems, getVisibleUnifiedItems } from '../../lib/alertModel';

export function AlertCluster() {
  const propertyId = usePropertyStore((state) => state.currentPropertyId) ?? undefined;
  const queue = useExceptionQueue(propertyId);
  const alertsQuery = useDashboardAlerts(propertyId);
  const { hiddenIds } = useDeviceAlertHides(propertyId);
  const [inboxUnread, setInboxUnread] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const inbox = await commsApi.inbox('open');
        const threads = Array.isArray(inbox) ? inbox : (inbox?.data ?? []);
        const unread = (threads as Array<{ unreadForStaff?: number }>).reduce(
          (sum, thread) => sum + (thread.unreadForStaff ?? 0),
          0
        );
        if (alive) setInboxUnread(unread);
      } catch {
        if (alive) setInboxUnread(null);
      }
    };
    void tick();
    const interval = window.setInterval(() => void tick(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, []);

  const unified = useMemo(
    () => buildUnifiedAlertItems(queue.items, alertsQuery.data ?? []),
    [queue.items, alertsQuery.data]
  );
  const visible = getVisibleUnifiedItems(unified, hiddenIds);
  const count = visible.length;

  return (
    <div className="flex items-center gap-1.5">
      <Link
        to="/app/exceptions"
        data-testid="topbar-alert-cluster"
        aria-label={`Needs Attention: ${count} visible on this device`}
        title="Needs Attention — device-local visibility"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-2.5 text-sm ${
          count > 0
            ? 'border-warning/40 bg-warning/10 text-warning'
            : 'border-border bg-surface text-text-secondary hover:bg-surface-elevated'
        }`}
      >
        <AlertTriangle className="h-4 w-4" />
        <span
          data-testid="topbar-alert-count"
          className="tnum text-xs font-semibold text-text-primary"
        >
          {count}
        </span>
      </Link>
      <Link
        to="/app/comms"
        title="Inbox"
        aria-label={inboxUnread && inboxUnread > 0 ? `Inbox, ${inboxUnread} unread` : 'Inbox'}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-sm text-text-secondary hover:bg-surface-elevated"
      >
        <Inbox className="h-4 w-4" />
        {inboxUnread !== null && inboxUnread > 0 && (
          <span className="tnum text-xs font-semibold text-text-primary">{inboxUnread}</span>
        )}
      </Link>
    </div>
  );
}

export default AlertCluster;
