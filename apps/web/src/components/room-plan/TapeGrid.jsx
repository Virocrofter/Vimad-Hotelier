/* apps/web/src/components/room-plan/TapeGrid.jsx — F6-03 rewrite
 * (red-first contract: TapeGrid.keyboard.test.jsx). APG data-grid per
 * docs/design-system/APG-GRID.md: the grid is ONE Tab stop; Arrow/Home/End/
 * Page keys move a roving cursor; Enter activates the focused reservation,
 * Space toggles selection, Escape cancels a drag and returns to the grid.
 * Rows are virtualised with aria-rowcount/aria-rowindex; day cells under
 * segments/blocks are non-bookable (data-bookable="false" from RoomRow). */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import RoomRow from './RoomRow';
import ReservationPopover from './ReservationPopover';
import {
  addDays,
  buildSegments,
  dayKeysBetween,
  formatMoney,
  todayKey,
  WEEKDAY_SHORT,
} from '../../hooks/useTapeData';
import { useTapeDrag } from '../../hooks/useTapeDrag';

const LABEL_W = 190;
const BAND_H = 30;
const PAGE_STEP = 10;

export default function TapeGrid({
  property,
  rooms,
  roomTypes,
  reservations,
  stays,
  blocks,
  restrictions,
  dayStats,
  from,
  to,
  density,
  selectedIds,
  collapsedTypes,
  onToggleType,
  onToggleSelect,
  onCellContext,
  onCellDoubleClick,
  onReservationContext,
  onReservationClick,
  onBlockContext,
  onMoveReservation,
}) {
  const compact = density === 'compact';
  const dayW = compact ? 48 : 68;
  const rowH = compact ? 36 : 52;
  const days = useMemo(() => dayKeysBetween(from, to), [from, to]);
  const today = todayKey();
  const todayIdx = days.indexOf(today);
  const scrollRef = useRef(null);
  const [cursor, setCursor] = useState({ row: 0, col: 0 });
  const [win, setWin] = useState({ start: 0, end: rooms.length + roomTypes.length });

  const drag = useTapeDrag({
    moveReservation: (reservationId, roomId) => onMoveReservation(reservationId, roomId),
  });

  const segments = useMemo(() => buildSegments(stays, from, to), [stays, from, to]);
  const resById = useMemo(() => new Map(reservations.map((r) => [r.id, r])), [reservations]);

  const multiRoomResIds = useMemo(() => {
    const byRes = new Map();
    for (const s of segments) {
      if (!byRes.has(s.reservationId)) byRes.set(s.reservationId, new Set());
      byRes.get(s.reservationId).add(s.roomId);
    }
    return new Set([...byRes].filter(([, roomSet]) => roomSet.size > 1).map(([id]) => id));
  }, [segments]);

  const segsByRoom = useMemo(() => {
    const m = new Map();
    for (const s of segments) {
      if (!m.has(s.roomId)) m.set(s.roomId, []);
      m.get(s.roomId).push(s);
    }
    return m;
  }, [segments]);

  const blocksByRoom = useMemo(() => {
    const m = new Map();
    for (const b of blocks) {
      if (!b.roomId) continue;
      if (b.endDate <= from || b.startDate >= to) continue;
      if (!m.has(b.roomId)) m.set(b.roomId, []);
      m.get(b.roomId).push(b);
    }
    return m;
  }, [blocks, from, to]);

  const statByDay = useMemo(() => new Map(dayStats.map((d) => [d.date, d])), [dayStats]);

  const roomsByType = useMemo(() => {
    const order = [];
    const m = new Map();
    for (const t of roomTypes) {
      const list = rooms.filter((r) => r.roomTypeId === t.id);
      if (list.length) {
        order.push(t);
        m.set(t.id, list);
      }
    }
    const untyped = rooms.filter((r) => !roomTypes.some((t) => t.id === r.roomTypeId));
    return { order, m, untyped };
  }, [rooms, roomTypes]);

  const items = useMemo(() => {
    const out = [];
    for (const t of roomsByType.order) {
      out.push({ kind: 'band', type: t, height: BAND_H });
      if (!collapsedTypes.has(t.id)) {
        for (const room of roomsByType.m.get(t.id)) {
          out.push({ kind: 'room', room, height: rowH });
        }
      }
    }
    for (const room of roomsByType.untyped) out.push({ kind: 'room', room, height: rowH });
    return out;
  }, [roomsByType, collapsedTypes, rowH]);

  const offsets = useMemo(() => {
    let off = 0;
    return items.map((it) => {
      const o = off;
      off += it.height;
      return o;
    });
  }, [items]);

  const roomRowIndex = useMemo(() => {
    const m = new Map();
    let ri = 1;
    for (const it of items) {
      if (it.kind === 'room') {
        m.set(it.room.id, ri);
        ri += 1;
      }
    }
    return m;
  }, [items]);

  const measure = () => {
    const el = scrollRef.current;
    if (!el) return;
    const h = el.clientHeight;
    if (h <= 0) {
      setWin({ start: 0, end: items.length });
      return;
    }
    const top = el.scrollTop;
    let start = 0;
    while (start < items.length - 1 && offsets[start] + items[start].height < top - BAND_H * 2) {
      start += 1;
    }
    let end = start;
    while (end < items.length && offsets[end] < top + h + BAND_H * 2) end += 1;
    setWin({ start, end: Math.min(items.length, end) });
  };

  // eslint-disable-next-line react-hooks/set-state-in-effect -- recompute the virtual window when inputs change
  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measure reads refs and derived items only
  }, [items.length, rowH]);

  const focusCell = (row, col) => {
    const el = scrollRef.current?.querySelector(`[data-row="${row}"][data-col="${col}"]`);
    if (el) el.focus();
  };

  const gridKeyDown = (e) => {
    const maxRow = rooms.length;
    const maxCol = days.length;
    const clamp = (v, max) => Math.min(Math.max(v, 0), max);
    const move = (row, col) => {
      const next = { row: clamp(row, maxRow), col: clamp(col, maxCol) };
      setCursor(next);
      focusCell(next.row, next.col);
    };
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        move(cursor.row + 1, cursor.col);
        break;
      case 'ArrowUp':
        e.preventDefault();
        move(cursor.row - 1, cursor.col);
        break;
      case 'ArrowRight':
        e.preventDefault();
        move(cursor.row, cursor.col + 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        move(cursor.row, cursor.col - 1);
        break;
      case 'Home':
        e.preventDefault();
        if (e.ctrlKey) move(0, 0);
        else move(cursor.row, 0);
        break;
      case 'End':
        e.preventDefault();
        if (e.ctrlKey) move(maxRow, maxCol);
        else move(cursor.row, maxCol);
        break;
      case 'PageDown':
        e.preventDefault();
        move(cursor.row + PAGE_STEP, cursor.col);
        break;
      case 'PageUp':
        e.preventDefault();
        move(cursor.row - PAGE_STEP, cursor.col);
        break;
      case 'Escape':
        drag.cancel();
        e.currentTarget.focus();
        break;
      default:
        break;
    }
  };

  const cellKeyDown = (e, roomId, date, resId) => {
    if (e.key === 'Enter' && resId) {
      e.preventDefault();
      onReservationClick(resId);
    } else if (e.key === ' ' && resId) {
      e.preventDefault();
      onToggleSelect(resId);
    }
  };

  const currentRoomOf = (resId) => segments.find((s) => s.reservationId === resId)?.roomId ?? null;

  const rowDragOver = (e, roomId) => {
    if (drag.dragResId) {
      e.preventDefault();
      drag.over(roomId);
    }
  };
  const rowDragLeave = (roomId) => {
    if (drag.dragOverRoomId === roomId) drag.over(null);
  };
  const rowDrop = async (e, roomId) => {
    e.preventDefault();
    drag.over(null);
    const id = e.dataTransfer.getData('text/res-id');
    if (!id) {
      drag.cancel();
      return;
    }
    if (roomId !== currentRoomOf(id)) await drag.drop(id, roomId);
    else drag.cancel();
  };

  const [hover, setHover] = useState(null);
  const hoverTimer = useRef({ t: null });
  const showHover = (e, reservationId) => {
    clearTimeout(hoverTimer.current.t);
    hoverTimer.current.t = setTimeout(() => {
      setHover({ x: e.clientX, y: e.clientY, reservationId });
    }, 450);
  };
  const hideHover = () => {
    clearTimeout(hoverTimer.current.t);
    hoverTimer.current.t = setTimeout(() => setHover(null), 200);
  };

  const isWeekendDay = (key) => {
    const g = new Date(`${key}T00:00:00`).getDay();
    return g === 0 || g === 6;
  };

  const bandAvailability = (type, day) => {
    const total = roomsByType.m.get(type.id)?.length ?? 0;
    let occupied = 0;
    for (const s of stays) {
      if (s.date !== day) continue;
      const room = rooms.find((r) => r.id === s.roomId);
      if (room?.roomTypeId === type.id) occupied += 1;
    }
    const adj =
      restrictions.find((r) => r.roomTypeId === type.id && r.date === day)?.adjustment ?? 0;
    const oooType = blocks.filter(
      (b) => b.roomTypeId === type.id && b.startDate <= day && b.endDate > day
    ).length;
    const sellable = Math.max(0, total - occupied - oooType + adj);
    const stopSell = restrictions.some(
      (r) => r.roomTypeId === type.id && r.date === day && r.stopSell
    );
    return { sellable, stopSell };
  };

  const dayHeaderCell = (day, colIdx) => {
    const stat = statByDay.get(day);
    const d = new Date(`${day}T00:00:00`);
    const isToday = day === today;
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    return (
      <div
        key={day}
        data-row="0"
        data-col={colIdx + 1}
        tabIndex={-1}
        className={cn(
          'flex flex-col items-center justify-center border-l border-border text-[10px] leading-tight',
          isToday && 'bg-primary/10',
          !isToday && isWeekend && 'bg-muted/40'
        )}
        style={{ width: dayW, height: compact ? 46 : 54 }}
      >
        <span className="text-muted-foreground">{WEEKDAY_SHORT[d.getDay()]}</span>
        <span className={cn('text-sm font-semibold', isToday && 'text-primary')}>
          {d.getDate()}
        </span>
        {stat && (
          <>
            <span
              className={cn(
                'font-medium',
                stat.occupancyPct >= 90
                  ? 'text-rose-600'
                  : stat.occupancyPct >= 70
                    ? 'text-amber-600'
                    : 'text-emerald-600'
              )}
            >
              {Math.round(stat.occupancyPct)}%
            </span>
            {!compact && (
              <span className="text-muted-foreground">
                {formatMoney(stat.adr, property.currency)}
              </span>
            )}
          </>
        )}
      </div>
    );
  };

  const band = (type, isCollapsed) => (
    <div
      key={`band-${type.id}`}
      className="sticky top-0 z-20 flex items-center border-y border-border bg-muted/80 backdrop-blur"
      style={{ width: LABEL_W + days.length * dayW, height: BAND_H }}
    >
      <button
        onClick={() => onToggleType(type.id)}
        className="flex items-center gap-1 px-2 text-xs font-semibold"
        style={{ width: LABEL_W }}
      >
        {isCollapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
        {type.name}
        <span className="font-normal text-muted-foreground">
          ({roomsByType.m.get(type.id).length})
        </span>
      </button>
      <div className="flex">
        {days.map((day) => {
          const { sellable, stopSell } = bandAvailability(type, day);
          return (
            <div
              key={day}
              className={cn(
                'flex items-center justify-center border-l border-border text-[10px]',
                day === today && 'bg-primary/10',
                day !== today && !stopSell && isWeekendDay(day) && 'bg-muted/25',
                stopSell && 'bg-rose-500/10 text-rose-600'
              )}
              style={{ width: dayW, height: BAND_H }}
              title={stopSell ? 'Stop-sell' : `${sellable} available`}
            >
              {stopSell ? <AlertTriangle className="h-3 w-3" /> : sellable}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      ref={scrollRef}
      className="relative flex-1 overflow-auto rounded-lg border bg-card"
      role="grid"
      tabIndex={0}
      aria-rowcount={rooms.length}
      aria-colcount={days.length + 1}
      onKeyDown={gridKeyDown}
      onScroll={measure}
    >
      <div style={{ width: LABEL_W + days.length * dayW + 20 }}>
        <div
          className="sticky top-0 z-20 flex border-b border-border bg-background"
          style={{ width: LABEL_W + days.length * dayW }}
        >
          <div
            className="sticky left-0 z-10 flex items-center justify-between border-r border-border bg-background px-2 text-[10px] font-medium text-muted-foreground"
            style={{ width: LABEL_W, height: compact ? 46 : 54 }}
            data-row="0"
            data-col="0"
            tabIndex={-1}
          >
            <span>Room</span>
            <span>{days.length} nights</span>
          </div>
          <div className="flex">{days.map((day, i) => dayHeaderCell(day, i))}</div>
        </div>

        {rooms.length === 0 && (
          <div className="flex items-center justify-center border-b border-border px-4 py-8 text-xs text-muted-foreground">
            No rooms to display for {property.name}.
          </div>
        )}

        {items.slice(win.start, win.end).map((it) => {
          if (it.kind === 'band') return band(it.type, collapsedTypes.has(it.type.id));
          const room = it.room;
          return (
            <RoomRow
              key={room.id}
              room={room}
              days={days}
              dayW={dayW}
              rowH={rowH}
              compact={compact}
              today={today}
              segments={segsByRoom.get(room.id) ?? []}
              blocks={blocksByRoom.get(room.id) ?? []}
              reservations={reservations}
              selectedIds={selectedIds}
              multiRoomResIds={multiRoomResIds}
              dragOver={drag.dragOverRoomId === room.id}
              rowIndex={roomRowIndex.get(room.id)}
              ariaRowIndex={roomRowIndex.get(room.id)}
              onCellContext={onCellContext}
              onCellDoubleClick={onCellDoubleClick}
              onBlockContext={onBlockContext}
              onCellKeyDown={cellKeyDown}
              onRowDragOver={rowDragOver}
              onRowDragLeave={rowDragLeave}
              onRowDrop={rowDrop}
              onSegmentClick={(reservationId, e) => {
                if (e?.metaKey || e?.ctrlKey) onToggleSelect(reservationId);
                else onReservationClick(reservationId);
              }}
              onSegmentContextMenu={(e, reservationId) => onReservationContext(e, reservationId)}
              onSegmentHover={showHover}
              onSegmentLeave={hideHover}
              onSegmentDragStart={(e, reservationId) => {
                e.dataTransfer.setData('text/res-id', reservationId);
                drag.start(reservationId);
              }}
              onSegmentDragEnd={() => drag.cancel()}
            />
          );
        })}
      </div>

      {todayIdx >= 0 && (
        <div
          className="pointer-events-none absolute bottom-0 top-0 w-px bg-primary/60"
          style={{ left: LABEL_W + todayIdx * dayW }}
        />
      )}

      {hover && resById.get(hover.reservationId) && (
        <div onMouseEnter={() => clearTimeout(hoverTimer.current.t)} onMouseLeave={hideHover}>
          <ReservationPopover
            reservation={resById.get(hover.reservationId)}
            currency={property.currency}
            x={hover.x}
            y={hover.y}
            onManage={() => {
              hideHover();
              onReservationClick(hover.reservationId);
            }}
          />
        </div>
      )}
    </div>
  );
}
