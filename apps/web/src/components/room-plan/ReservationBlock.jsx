/* apps/web/src/components/room-plan/ReservationBlock.jsx — F6-03
 * (red-first contract: ReservationBlock.test.jsx). The bar IS the stay; the
 * stripe + status icon alias the §2.2 state tokens — status is never carried
 * by colour alone. layoutId keeps the drag glide (S10). */
import { motion } from 'motion/react';
import { BedDouble, CalendarCheck, Flag, Link2, Lock, LogOut, Star, Users } from 'lucide-react';
import { cn } from '../../lib/utils';

export const STATUS_TOKENS = {
  confirmed: {
    label: 'Confirmed',
    stripe: 'var(--hq-state-reservation-confirmed)',
    Icon: CalendarCheck,
  },
  checked_in: {
    label: 'In house',
    stripe: 'var(--hq-state-reservation-inhouse)',
    Icon: BedDouble,
  },
  checked_out: {
    label: 'Departed',
    stripe: 'var(--hq-state-reservation-departed)',
    Icon: LogOut,
  },
};

export default function ReservationBlock({
  reservation: r,
  selected = false,
  compact = false,
  draggable = false,
  multiRoom = false,
  statusMeta,
  onDragStart,
  onDragEnd,
  onClick,
  onContextMenu,
  onHover,
  onLeave,
}) {
  const meta = statusMeta ?? STATUS_TOKENS[r.status] ?? STATUS_TOKENS.confirmed;
  const StatusIcon = meta.Icon ?? CalendarCheck;
  return (
    <motion.div
      layoutId={`stay-${r.id}`}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      draggable={draggable}
      data-testid={`res-block-${r.id}`}
      aria-selected={selected}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onMouseEnter={(e) => onHover && onHover(e, r.id)}
      onMouseLeave={onLeave}
      className={cn(
        'flex h-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-sm py-0.5 pl-2 pr-1.5 transition-shadow hover:shadow-md',
        selected && 'ring-2 ring-primary ring-offset-1'
      )}
      style={{
        background: 'var(--hq-surface-1)',
        border: '1px solid var(--hq-hairline)',
        borderLeft: `3px solid ${meta.stripe}`,
        color: 'var(--text-primary)',
      }}
      title={`${r.guestName} · ${r.confirmationNumber} · ${meta.label}`}
    >
      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{r.guestName}</span>
      {r.vipStatus && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />}
      {r.fixedRoom && <Lock className="h-3.5 w-3.5 shrink-0 opacity-60" />}
      {r.openTraces > 0 && (
        <span className="flex shrink-0 items-center gap-0.5 text-rose-500">
          <Flag className="h-3.5 w-3.5" />
          {r.openTraces}
        </span>
      )}
      {r.companionsCount > 0 && (
        <span className="flex shrink-0 items-center gap-0.5 opacity-60">
          <Users className="h-3.5 w-3.5" />
          {r.companionsCount}
        </span>
      )}
      {Number(r.balance) > 0 && r.status === 'checked_in' && (
        <span className="shrink-0 rounded bg-rose-500/15 px-1 text-[10px] font-semibold text-rose-500">
          {Number(r.balance).toFixed(0)}
        </span>
      )}
      {r.houseUse && (
        <span className="shrink-0 rounded bg-slate-400/20 px-1 text-[10px] font-semibold text-slate-400">
          HU
        </span>
      )}
      {multiRoom && (
        <span data-testid="bridge-marker" aria-label="Linked stay" title="Linked stay">
          <Link2 className="h-3.5 w-3.5 shrink-0" />
        </span>
      )}
      {!compact && <StatusIcon className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />}
    </motion.div>
  );
}
