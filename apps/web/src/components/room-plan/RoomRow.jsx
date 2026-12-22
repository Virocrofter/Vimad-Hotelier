/* apps/web/src/components/room-plan/RoomRow.jsx — F6-03 one room × nights row
 * (red-first contract: RoomRow.test.jsx). Renders the APG grid cells for its
 * room: data-row/data-col roving-focus targets, Enter/Space key handling,
 * booking cells under segments/blocks are data-bookable="false"; room blocks
 * render hatched with the block name and release date. */
import { Lock } from 'lucide-react';
import { cn } from '../../lib/utils';
import ReservationBlock, { STATUS_TOKENS } from './ReservationBlock';

const HK_STATE_STYLES = {
  clean: 'var(--hq-state-clean)',
  dirty: 'var(--hq-state-dirty)',
  inspected: 'var(--hq-state-inspected)',
  pickup: 'var(--hq-state-pickup)',
  maintenance: 'var(--hq-state-maintenance)',
};

const isWeekendKey = (key) => {
  const g = new Date(`${key}T00:00:00`).getDay();
  return g === 0 || g === 6;
};

const clipStart = (days, date) => {
  const i = days.indexOf(date);
  return i === -1 ? 0 : i;
};

const clipEnd = (days, date) => {
  const i = days.indexOf(date);
  return i === -1 ? days.length : i;
};

export default function RoomRow({
  room,
  days,
  dayW,
  rowH,
  compact = false,
  today,
  segments = [],
  blocks = [],
  reservations = [],
  selectedIds,
  multiRoomResIds,
  dragOver = false,
  rowIndex = 0,
  ariaRowIndex,
  onCellContext,
  onCellDoubleClick,
  onBlockContext,
  onCellKeyDown,
  onRowDragOver,
  onRowDragLeave,
  onRowDrop,
  onSegmentClick,
  onSegmentContextMenu,
  onSegmentHover,
  onSegmentLeave,
  onSegmentDragStart,
  onSegmentDragEnd,
}) {
  const resById = new Map(reservations.map((r) => [r.id, r]));
  const isSelected = (id) => (selectedIds ? selectedIds.has(id) : false);
  const segAt = (date) =>
    segments.find((s) => date >= s.start && date < s.end)?.reservationId ?? null;

  const covered = new Set();
  for (const s of segments) {
    for (const d of days) if (d >= s.start && d < s.end) covered.add(d);
  }
  for (const b of blocks) {
    for (const d of days) if (d >= b.startDate && d < b.endDate) covered.add(d);
  }

  return (
    <div
      role="row"
      aria-rowindex={ariaRowIndex}
      data-room={room.id}
      className={cn('relative flex border-b border-border', dragOver && 'bg-primary/10')}
      style={{ width: 190 + days.length * dayW, height: rowH }}
      onDragOver={(e) => onRowDragOver && onRowDragOver(e, room.id)}
      onDragLeave={() => onRowDragLeave && onRowDragLeave(room.id)}
      onDrop={(e) => onRowDrop && onRowDrop(e, room.id)}
    >
      <div
        role="gridcell"
        className="sticky left-0 z-10 flex items-center gap-1.5 border-r border-border bg-background px-2"
        style={{ width: 190, height: rowH }}
        data-row={rowIndex}
        data-col="0"
        tabIndex={-1}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            background: HK_STATE_STYLES[room.housekeepingStatus] ?? 'var(--hq-hairline)',
          }}
          title={room.housekeepingStatus}
        />
        <span className="text-xs font-semibold">{room.number}</span>
        {!compact && (
          <span className="truncate text-[10px] text-muted-foreground">
            {room.roomType.name}
            {room.floor ? ` · F${room.floor}` : ''}
          </span>
        )}
      </div>
      <div className="relative" style={{ width: days.length * dayW, height: rowH }}>
        {days.map((d) => (
          <div
            key={d}
            role="gridcell"
            data-testid={`cell-${room.id}-${d}`}
            data-bookable={covered.has(d) ? 'false' : 'true'}
            data-row={rowIndex}
            data-col={days.indexOf(d) + 1}
            tabIndex={-1}
            onKeyDown={(e) => onCellKeyDown && onCellKeyDown(e, room.id, d, segAt(d))}
            onContextMenu={
              covered.has(d) ? undefined : (e) => onCellContext && onCellContext(e, room.id, d)
            }
            onDoubleClick={
              covered.has(d) ? undefined : () => onCellDoubleClick && onCellDoubleClick(room.id, d)
            }
            className={cn(
              'absolute top-0 border-l border-border/50',
              d === today && 'bg-primary/5',
              d !== today && !covered.has(d) && isWeekendKey(d) && 'bg-muted/25'
            )}
            style={{ left: days.indexOf(d) * dayW, width: dayW, height: rowH }}
          />
        ))}

        {segments.map((seg) => {
          const res = resById.get(seg.reservationId);
          if (!res) return null;
          const c0 = clipStart(days, seg.start);
          const c1 = clipEnd(days, seg.end);
          if (c1 <= c0) return null;
          const multi = multiRoomResIds ? multiRoomResIds.has(seg.reservationId) : false;
          return (
            <div
              key={`${seg.reservationId}-${seg.roomId}-${seg.start}`}
              data-testid={`segment-${seg.reservationId}-${seg.roomId}`}
              data-bridge={multi ? 'true' : 'false'}
              className="absolute"
              style={{ left: c0 * dayW + 1, width: (c1 - c0) * dayW - 2, top: 4, height: rowH - 8 }}
            >
              <ReservationBlock
                reservation={res}
                selected={isSelected(res.id)}
                compact={compact}
                draggable={!!onSegmentDragStart}
                multiRoom={multi}
                statusMeta={STATUS_TOKENS[res.status] ?? STATUS_TOKENS.confirmed}
                onDragStart={(e) => onSegmentDragStart && onSegmentDragStart(e, res.id)}
                onDragEnd={() => onSegmentDragEnd && onSegmentDragEnd()}
                onClick={(e) => onSegmentClick && onSegmentClick(res.id, e)}
                onContextMenu={(e) => onSegmentContextMenu && onSegmentContextMenu(e, res.id)}
                onHover={onSegmentHover}
                onLeave={onSegmentLeave}
              />
            </div>
          );
        })}

        {blocks.map((b) => {
          const c0 = clipStart(days, b.startDate);
          const c1 = clipEnd(days, b.endDate);
          if (c1 <= c0) return null;
          return (
            <div
              key={b.id}
              data-testid={`room-block-${b.id}`}
              data-hatched="true"
              onContextMenu={(e) => onBlockContext && onBlockContext(e, b)}
              className="absolute flex items-center gap-1 overflow-hidden rounded px-1.5 text-[10px] font-medium"
              style={{
                left: c0 * dayW + 1,
                width: (c1 - c0) * dayW - 2,
                height: rowH - 8,
                top: 4,
                color: 'var(--text-primary)',
                border: '1px dashed var(--hq-state-blocked)',
                backgroundImage:
                  'repeating-linear-gradient(45deg, var(--hq-state-blocked) 0 4px, transparent 4px 8px)',
              }}
              title={b.reason ?? (b.type === 'ooo' ? 'Out of order' : 'Out of service')}
            >
              <Lock className="h-3 w-3 shrink-0" aria-hidden />
              {!compact && (
                <span className="truncate">
                  {b.reason ?? b.type.toUpperCase()} · release {b.endDate}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
