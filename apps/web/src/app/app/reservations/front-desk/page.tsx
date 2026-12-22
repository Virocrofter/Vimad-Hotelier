/* apps/web/src/app/app/reservations/front-desk/page.tsx — F6-04
 * Front desk: server-filtered arrivals + departures queues, ONE primary action
 * per row (check-in with ID capture + key issue / settle & check-out), text
 * status chips (never colour-only) and the cash-and-card till panel. */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeftToLine, ArrowRightToLine, BedDouble, DoorOpen, LogIn, Plus, Search } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Reservation } from '@/types';
import { useReservations } from '@/hooks/useReservations';
import { usePropertyStore } from '@/stores/propertyStore';
import { useDashboardStats } from '@/hooks/useDashboard';
import { STATUS_META } from '@/components/room-plan/TapeChart';
import CheckInDialog from '@/components/front-desk/CheckInDialog';
import SettleDialog from '@/components/front-desk/SettleDialog';
import TillPanel from '@/components/front-desk/TillPanel';

type Tab = 'arrivals' | 'departures';

const CHIP_FALLBACK: Record<string, string> = {
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function guestName(r: Reservation): string {
  if (r.guestName) return r.guestName;
  const g = r.guest as { firstName?: string; lastName?: string } | undefined;
  const n = g ? `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim() : '';
  return n || 'Unknown';
}

function formatDates(r: Reservation) {
  const a = r.arrivalDate ? new Date(r.arrivalDate).toISOString().slice(0, 10) : '—';
  const d = r.departureDate ? new Date(r.departureDate).toISOString().slice(0, 10) : '—';
  return { range: `${a} → ${d}`, nights: r.nights };
}

function StatusChip({ status }: { status: string }) {
  const meta = (STATUS_META as Record<string, { label: string; soft?: string; text?: string }>)[
    status
  ];
  const label = meta?.label ?? CHIP_FALLBACK[status] ?? status.replace(/_/g, ' ');
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
      style={
        meta?.soft
          ? { background: meta.soft, color: meta.text ?? 'inherit' }
          : undefined
      }
    >
      {label}
    </span>
  );
}

export default function FrontDeskPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('arrivals');
  const [search, setSearch] = useState('');
  const [checkInFor, setCheckInFor] = useState<Reservation | null>(null);
  const [settleFor, setSettleFor] = useState<Reservation | null>(null);

  const { currentPropertyId } = usePropertyStore();
  const propertyId = currentPropertyId ?? undefined;

  // Queues are server-filtered by real today (the API compares the @db.Date
  // columns against the provided bounds — no client-side day guessing).
  const today = new Date().toISOString().slice(0, 10);
  const arrivalsQ = useReservations({
    pageSize: 100,
    propertyId,
    status: 'confirmed',
    arrivalFrom: today,
    arrivalTo: today,
  });
  const departuresQ = useReservations({
    pageSize: 100,
    propertyId,
    status: 'checked_in',
    departureFrom: today,
    departureTo: today,
  });
  const { data: dashStats } = useDashboardStats(propertyId);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = tab === 'arrivals' ? arrivalsQ.reservations : departuresQ.reservations;
    if (!q) return base;
    return base.filter((r) => {
      const name = guestName(r).toLowerCase();
      const room = String(r.roomNumber ?? '');
      const conf = (r.confirmationNumber ?? '').toLowerCase();
      return name.includes(q) || room.includes(q) || conf.includes(q);
    });
  }, [arrivalsQ.reservations, departuresQ.reservations, tab, search]);

  const isLoading = arrivalsQ.isLoading || departuresQ.isLoading;
  const error = arrivalsQ.error ?? departuresQ.error;
  const counts = {
    arrivals: dashStats?.arrivalsToday ?? arrivalsQ.reservations.length,
    departures: dashStats?.departuresToday ?? departuresQ.reservations.length,
    available: dashStats?.availableRooms ?? 0,
    inhouse: dashStats?.inHouseGuests ?? 0,
  };

  const stats = [
    { label: 'ARRIVALS', value: counts.arrivals, icon: ArrowRightToLine, color: 'text-emerald-400' },
    { label: 'DEPARTURES', value: counts.departures, icon: ArrowLeftToLine, color: 'text-amber-400' },
    { label: 'IN-HOUSE', value: counts.inhouse, icon: BedDouble, color: 'text-sky-400' },
    { label: 'AVAILABLE', value: counts.available, icon: DoorOpen, color: 'text-violet-400' },
  ];

  if (isLoading) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="p-6 flex flex-col gap-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Front Desk</h1>
          <p className="text-sm text-text-muted mt-1">
            Arrivals, departures and the till — one action per stay
          </p>
        </div>
        <Button onClick={() => navigate('/app/reservations/new')}>
          <Plus size={16} className="mr-2" /> New reservation
        </Button>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-danger/20 bg-danger/5 px-4 py-2.5">
          <p className="text-sm text-danger">Failed to load queue: {(error as Error).message}</p>
          <button
            onClick={() => {
              arrivalsQ.refetch();
              departuresQ.refetch();
            }}
            className="text-xs text-secondary hover:underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map(({ label, value, icon: Icon, color }) => (
          <div
            key={label}
            className="flex items-center justify-between rounded-xl border border-border bg-surface p-4"
          >
            <div>
              <div className="text-xs font-medium tracking-wide text-text-muted">{label}</div>
              <div className="text-2xl font-bold text-text-primary mt-1">{value}</div>
            </div>
            <Icon size={22} className={color} />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4 items-start">
        <div className="rounded-xl border border-border bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
            <div className="inline-flex rounded-lg border border-border bg-background p-1">
              {(
                [
                  { key: 'arrivals', label: 'Arrivals', count: counts.arrivals },
                  { key: 'departures', label: 'Departures', count: counts.departures },
                ] as Array<{ key: Tab; label: string; count: number }>
              ).map(({ key, label, count }) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={cn(
                    'inline-flex items-center gap-2 px-4 py-1.5 rounded-md text-sm font-medium transition',
                    tab === key
                      ? 'bg-secondary text-secondary-foreground'
                      : 'text-text-muted hover:text-text-primary'
                  )}
                >
                  {label}
                  <span
                    className={cn(
                      'text-xs px-1.5 py-0.5 rounded-full',
                      tab === key ? 'bg-white/20' : 'bg-surface-elevated text-text-muted'
                    )}
                  >
                    {count}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative flex-1 min-w-56">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search guest, room, conf#..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-background text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>

          <div className="hidden md:grid grid-cols-[2fr_0.75fr_1.5fr_0.75fr_0.75fr_auto] gap-4 px-5 py-3 border-b border-border text-xs font-medium tracking-wide text-text-muted">
            <span>Guest</span>
            <span>Room</span>
            <span>Dates</span>
            <span>Total</span>
            <span>Status</span>
            <span />
          </div>

          {rows.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-text-muted">
              No {tab} for today.
            </div>
          )}

          {rows.map((r) => {
            const name = guestName(r);
            const { range, nights } = formatDates(r);
            return (
              <div
                key={r.id}
                className="grid grid-cols-1 md:grid-cols-[2fr_0.75fr_1.5fr_0.75fr_0.75fr_auto] items-center gap-3 md:gap-4 px-5 py-4 border-b border-border last:border-b-0 hover:bg-surface-elevated transition"
              >
                <div className="min-w-0">
                  <Link
                    to={`/app/reservations/${r.id}`}
                    className="text-sm font-medium text-text-primary hover:text-secondary truncate block"
                  >
                    {name}
                  </Link>
                  <div className="text-xs text-text-muted">#{r.confirmationNumber ?? r.id}</div>
                </div>
                <div className="text-sm text-text-secondary pl-12 md:pl-0">
                  {r.roomNumber ?? '—'}
                </div>
                <div className="pl-12 md:pl-0">
                  <div className="text-sm text-text-secondary">{range}</div>
                  {nights != null && <div className="text-xs text-text-muted">{nights} nights</div>}
                </div>
                <div className="text-sm font-medium text-text-primary pl-12 md:pl-0">
                  {Number.isFinite(Number(r.totalAmount)) ? formatCurrency(Number(r.totalAmount)) : '—'}
                </div>
                <div className="pl-12 md:pl-0">
                  <StatusChip status={r.status} />
                </div>
                <div className="pl-12 md:pl-0">
                  {tab === 'arrivals' ? (
                    <Button size="sm" onClick={() => setCheckInFor(r)}>
                      <LogIn size={14} className="mr-1.5" /> Check in
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setSettleFor(r)}>
                      <ArrowLeftToLine size={14} className="mr-1.5" /> Settle & Check out
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-4">
          <TillPanel propertyId={propertyId} />
          <div className="rounded-xl border border-border bg-surface p-4">
            <h2 className="mb-2 text-sm font-semibold text-text-primary">Shortcuts</h2>
            <div className="flex flex-col gap-2">
              <button
                onClick={() => navigate('/app/reservations')}
                className="text-left text-sm text-text-secondary hover:text-text-primary"
              >
                All reservations
              </button>
              <button
                onClick={() => navigate('/app/room-plan')}
                className="text-left text-sm text-text-secondary hover:text-text-primary"
              >
                Room plan (tape chart)
              </button>
            </div>
          </div>
        </div>
      </div>

      {checkInFor && (
        <CheckInDialog reservation={checkInFor} onClose={() => setCheckInFor(null)} />
      )}
      {settleFor && <SettleDialog reservation={settleFor} onClose={() => setSettleFor(null)} />}
    </div>
  );
}
