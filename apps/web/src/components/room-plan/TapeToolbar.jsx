/* apps/web/src/components/room-plan/TapeToolbar.jsx — F6-03 chart header
 * (red-first contract: TapeToolbar.test.jsx). */
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  RefreshCw,
  Rows3,
  Wrench,
} from 'lucide-react';
import { cn } from '../../lib/utils';

export default function TapeToolbar({
  title,
  propertyName,
  range,
  density,
  isFetching,
  onNavigate,
  onToday,
  onRangeChange,
  onDensityChange,
  onBlockRoom,
  onRefresh,
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="tape-toolbar">
      <h1 className="text-lg font-semibold">{title}</h1>
      <span className="text-xs text-muted-foreground">{propertyName}</span>
      <div className="ml-auto flex items-center gap-1">
        <button
          onClick={() => onNavigate(-1)}
          className="rounded-md border p-1.5 hover:bg-accent"
          aria-label="Previous"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          onClick={onToday}
          className="flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs hover:bg-accent"
        >
          <CalendarDays className="h-4 w-4" /> Today
        </button>
        <button
          onClick={() => onNavigate(1)}
          className="rounded-md border p-1.5 hover:bg-accent"
          aria-label="Next"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <div className="ml-2 flex rounded-md border p-0.5" role="group" aria-label="Range">
          {[7, 14, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => onRangeChange(d)}
              aria-pressed={range === d}
              className={cn(
                'rounded px-2 py-1 text-xs',
                range === d ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'
              )}
            >
              {d}
            </button>
          ))}
        </div>
        <button
          onClick={() => onDensityChange(density === 'comfortable' ? 'compact' : 'comfortable')}
          className="ml-2 rounded-md border p-1.5 hover:bg-accent"
          aria-label="Toggle density"
          title="Toggle density"
        >
          {density === 'comfortable' ? (
            <Grid3X3 className="h-4 w-4" />
          ) : (
            <Rows3 className="h-4 w-4" />
          )}
        </button>
        <button
          onClick={() => onBlockRoom()}
          className="ml-2 flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs hover:bg-accent"
        >
          <Wrench className="h-4 w-4" /> Block room
        </button>
        <button
          onClick={onRefresh}
          className="ml-1 rounded-md border p-1.5 hover:bg-accent"
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
        </button>
      </div>
    </div>
  );
}
