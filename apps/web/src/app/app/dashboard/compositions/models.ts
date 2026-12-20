import type { DashboardRoleView } from '../../../../lib/roleView';
import type {
  NowMeasure,
  OpsMetric,
  StayRow,
  StayTabModel,
  WorkItem,
  AttentionItem,
} from '../../../../components/patterns/dashboardContracts';
import type { DashboardBundle } from './types';
import type { WorklistItem } from '../../../../hooks/useTodayDashboard';

export function majorToMinor(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : 0;
}

function safeHref(value: string | undefined, fallback: string): string {
  return value && value.startsWith('/') ? value : fallback;
}

function roomCount(bundle: DashboardBundle, statuses: string[]): number {
  return (bundle.frontDesk?.rooms ?? []).filter((room) =>
    statuses.includes((room.housekeepingStatus || '').toLowerCase())
  ).length;
}

function arrivalDepartureBlockers(bundle: DashboardBundle): number {
  return (bundle.ops?.exceptions ?? [])
    .filter(
      (item) => item.type === 'arrivals_without_room' || item.type === 'balance_due_departures'
    )
    .reduce((sum, item) => sum + (item.count || 0), 0);
}

function reconcileCount(bundle: DashboardBundle): number {
  return Object.values(bundle.reconciliation?.buckets ?? {}).reduce<number>((sum, value) => {
    return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  }, 0);
}

export function getNowMeasures(view: DashboardRoleView, bundle: DashboardBundle): NowMeasure[] {
  const arrivals = bundle.today?.today?.arrivals ?? bundle.stats?.arrivalsToday ?? 0;
  const departures = bundle.today?.today?.dueOut ?? bundle.stats?.departuresToday ?? 0;
  if (view === 'front_desk') {
    return [
      { id: 'arrivals', label: 'Arrivals', value: arrivals, href: '/app/reservations/front-desk' },
      {
        id: 'departures',
        label: 'Departures',
        value: departures,
        href: '/app/reservations/front-desk',
      },
      {
        id: 'in-house',
        label: 'In house',
        value: bundle.today?.today?.inHouse ?? 0,
        href: '/app/room-plan',
      },
      {
        id: 'blockers',
        label: 'Arrival/departure blockers',
        value: arrivalDepartureBlockers(bundle),
        href: '/app/reservations/front-desk',
      },
    ];
  }
  if (view === 'manager') {
    return [
      { id: 'arrivals', label: 'Arrivals', value: arrivals, href: '/app/reservations/front-desk' },
      {
        id: 'departures',
        label: 'Departures',
        value: departures,
        href: '/app/reservations/front-desk',
      },
      {
        id: 'occupancy',
        label: 'Occupancy',
        value: `${bundle.stats?.occupancyRate ?? bundle.today?.revenue?.occupancyPct ?? 0}%`,
        href: '/app/room-plan',
      },
      {
        id: 'revenue',
        label: 'Room revenue',
        amountMinor: majorToMinor(bundle.today?.revenue?.roomRevenueToday),
        href: '/app/reports',
      },
    ];
  }
  if (view === 'housekeeping') {
    return [
      {
        id: 'dirty',
        label: 'Dirty',
        value: roomCount(bundle, ['dirty']),
        href: '/app/housekeeping',
      },
      {
        id: 'in-progress',
        label: 'In progress',
        value: roomCount(bundle, ['cleaning', 'in_progress']),
        href: '/app/housekeeping',
      },
      {
        id: 'ready',
        label: 'Inspected / ready',
        value: roomCount(bundle, ['inspected', 'clean', 'ready']),
        href: '/app/housekeeping',
      },
      {
        id: 'ooo',
        label: 'Out of order',
        value: bundle.stats?.outOfOrderRooms ?? roomCount(bundle, ['out_of_order']),
        href: '/app/room-plan',
      },
    ];
  }
  return [
    {
      id: 'unsettled',
      label: 'Unsettled departures',
      value: bundle.ops?.unsettledDepartures?.count ?? 0,
      href: '/app/billing',
    },
    {
      id: 'reconcile',
      label: 'Payments to reconcile',
      value: reconcileCount(bundle),
      href: '/app/billing/payments',
    },
    {
      id: 'ar',
      label: 'AR overdue',
      amountMinor: majorToMinor(bundle.arSummary?.overdue),
      href: '/app/ar',
      sub: `${bundle.arSummary?.overdueCount ?? 0} overdue accounts`,
    },
    {
      id: 'posted',
      label: 'Posted revenue',
      amountMinor: majorToMinor(bundle.stats?.totalRevenue),
      href: '/app/reports',
    },
  ];
}

export function getPrimaryAction(
  view: DashboardRoleView,
  bundle: DashboardBundle
): { label: string; href: string } {
  if (view === 'housekeeping')
    return { label: 'Open housekeeping board', href: '/app/housekeeping' };
  if (view === 'finance') {
    return reconcileCount(bundle) > 0
      ? { label: 'Review reconciliation', href: '/app/billing/payments' }
      : { label: 'Open billing', href: '/app/billing' };
  }
  if (arrivalDepartureBlockers(bundle) > 0)
    return { label: 'Resolve arrival/departure blockers', href: '/app/reservations/front-desk' };
  if (view === 'manager' && (bundle.ops?.exceptions?.length ?? 0) > 0)
    return { label: 'Review operational blockers', href: '/app/tasks' };
  return {
    label: view === 'manager' ? 'Review today at front desk' : 'Open arrivals and departures',
    href: '/app/reservations/front-desk',
  };
}

function humanKey(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (char) => char.toUpperCase());
}

export function getWorkItems(view: DashboardRoleView, bundle: DashboardBundle): WorkItem[] {
  if (view === 'finance') {
    const items: WorkItem[] = Object.entries(bundle.reconciliation?.buckets ?? {})
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0)
      .map(([key, value]) => ({
        id: `reconcile-${key}`,
        title: humanKey(key),
        detail: `${value} item${value === 1 ? '' : 's'} to review`,
        href: '/app/billing/payments',
      }));
    for (const [index, item] of (bundle.ops?.unsettledDepartures?.items ?? []).entries()) {
      items.push({
        id: `unsettled-${item.confirmationNumber}-${index}`,
        title: `${item.guestName} · room ${item.roomNumber || '—'}`,
        detail: `${item.confirmationNumber} · unsettled departure`,
        href: '/app/billing',
        amountMinor: majorToMinor(item.balance),
      });
    }
    if ((bundle.arSummary?.overdue ?? 0) > 0) {
      items.push({
        id: 'ar-overdue',
        title: 'Overdue AR accounts',
        detail: `${bundle.arSummary?.overdueCount ?? 0} accounts need follow-up`,
        href: '/app/ar',
        amountMinor: majorToMinor(bundle.arSummary?.overdue),
      });
    }
    return items.slice(0, 12);
  }

  if (view === 'housekeeping') {
    const taskItems: WorkItem[] = (bundle.ops?.tasks?.top ?? []).map((task) => ({
      id: `task-${task.id}`,
      title: task.title,
      detail: `${task.department} · ${task.priority}`,
      href: '/app/tasks',
    }));
    const dirtyRooms: WorkItem[] = (bundle.frontDesk?.rooms ?? [])
      .filter((room) =>
        ['dirty', 'cleaning', 'in_progress'].includes((room.housekeepingStatus || '').toLowerCase())
      )
      .map((room) => ({
        id: `room-${room.id}`,
        title: `Room ${room.number}`,
        detail: `Housekeeping: ${room.housekeepingStatus}`,
        href: '/app/housekeeping',
      }));
    return [...taskItems, ...dirtyRooms].slice(0, 12);
  }

  const items: WorkItem[] = [];
  const pushStay = (item: WorklistItem, kind: string) => {
    items.push({
      id: `${kind}-${item.id}`,
      title: item.guestName,
      detail: `${item.confirmationNumber} · ${kind === 'departure' ? 'Departure' : 'Arrival'}${item.eta ? ` · ETA ${item.eta}` : ''}`,
      href: safeHref(item.link, '/app/reservations'),
      badge: (item.flags ?? []).some((flag) => flag.toLowerCase().includes('vip'))
        ? 'VIP'
        : undefined,
      amountMinor: item.balance !== undefined ? majorToMinor(item.balance) : undefined,
    });
  };
  for (const item of bundle.today?.frontDesk?.dueOut ?? []) pushStay(item, 'departure');
  for (const item of bundle.today?.frontDesk?.arrivals ?? []) pushStay(item, 'arrival');
  for (const task of bundle.ops?.tasks?.top ?? []) {
    items.push({
      id: `task-${task.id}`,
      title: task.title,
      detail: `${task.department} · ${task.priority}`,
      href: '/app/tasks',
    });
  }
  return items.slice(0, 12);
}

export function getAttentionItems(bundle: DashboardBundle): AttentionItem[] {
  const items: AttentionItem[] = [];
  const seen = new Set<string>();
  for (const item of bundle.ops?.exceptions ?? []) {
    const key = `${item.type}:${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `exception-${item.id}`,
      title: item.count > 1 ? `${item.title} (${item.count})` : item.title,
      detail: item.detail,
      href:
        item.type === 'balance_due_departures'
          ? '/app/billing'
          : item.type === 'arrivals_without_room'
            ? '/app/reservations/front-desk'
            : '/app/tasks',
      severity:
        item.severity === 'critical'
          ? 'critical'
          : item.severity === 'warning'
            ? 'warning'
            : 'info',
    });
  }
  for (const alert of bundle.alerts ?? []) {
    if (seen.has(alert.title)) continue;
    seen.add(alert.title);
    items.push({
      id: `alert-${alert.id}`,
      title: alert.title,
      detail: alert.message,
      href: alert.actionUrl && alert.actionUrl.startsWith('/') ? alert.actionUrl : undefined,
      severity: alert.severity,
    });
  }
  const order = { critical: 0, warning: 1, info: 2, success: 3 } as const;
  return items.sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 20);
}

function stayRows(items: WorklistItem[], fallbackAction: string): StayRow[] {
  return items.map((item) => ({
    id: item.id,
    title: item.guestName,
    subtitle: `${item.confirmationNumber}${item.eta ? ` · ETA ${item.eta}` : ''}`,
    href: safeHref(item.link, '/app/reservations'),
    badge: (item.flags ?? []).some((flag) => flag.toLowerCase().includes('vip'))
      ? 'VIP'
      : undefined,
    amountMinor: item.balance !== undefined ? majorToMinor(item.balance) : undefined,
    nextAction: fallbackAction,
  }));
}

export function getStayTabModels(view: DashboardRoleView, bundle: DashboardBundle): StayTabModel[] {
  const departures = stayRows(bundle.today?.frontDesk?.dueOut ?? [], 'Open');
  if (view === 'housekeeping') return [];
  if (view === 'finance') return [{ id: 'departures', label: 'Departures', rows: departures }];
  const inHouse: StayRow[] = (bundle.frontDesk?.rooms ?? [])
    .filter((room) => Boolean(room.currentReservation))
    .map((room) => ({
      id: room.id,
      title: room.currentGuest
        ? `${room.currentGuest.firstName} ${room.currentGuest.lastName}`
        : `Room ${room.number}`,
      subtitle: `Room ${room.number} · ${room.currentReservation?.confirmationNumber || ''}`,
      href: room.currentReservation
        ? `/app/reservations/detail?id=${room.currentReservation.id}`
        : '/app/room-plan',
      nextAction: 'Open',
    }));
  return [
    {
      id: 'arrivals',
      label: 'Arrivals',
      rows: stayRows(bundle.today?.frontDesk?.arrivals ?? [], 'Open'),
    },
    { id: 'departures', label: 'Departures', rows: departures },
    { id: 'inhouse', label: 'In house', rows: inHouse },
  ];
}

export function getOpsMetrics(view: DashboardRoleView, bundle: DashboardBundle): OpsMetric[] {
  if (view === 'housekeeping') {
    return [
      {
        label: 'Open tasks',
        value: bundle.ops?.tasks?.open ?? 0,
        href: '/app/tasks',
        sub: 'All housekeeping and service queues',
      },
      { label: 'In progress', value: bundle.ops?.tasks?.inProgress ?? 0, href: '/app/tasks' },
      {
        label: 'SLA breached',
        value: bundle.ops?.tasks?.slaBreached ?? 0,
        href: '/app/tasks?status=overdue',
      },
    ];
  }
  return [
    {
      label: 'Rooms turned today',
      value: bundle.ops?.rooms?.turnedToday ?? 0,
      href: '/app/room-plan',
      sub: `Target ${bundle.ops?.rooms?.turnaroundTarget ?? 0}`,
    },
    {
      label: 'Open tasks',
      value: bundle.ops?.tasks?.open ?? 0,
      href: '/app/tasks',
      sub: `${bundle.ops?.tasks?.inProgress ?? 0} in progress`,
    },
    { label: 'Open exceptions', value: bundle.ops?.exceptions?.length ?? 0, href: '/app/tasks' },
  ];
}
