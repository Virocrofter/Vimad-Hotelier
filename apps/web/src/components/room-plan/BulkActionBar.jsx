/* apps/web/src/components/room-plan/BulkActionBar.jsx — F6-03 extracted from
 * TapeChart.jsx (spec partition). Bulk check-in keeps using the same guarded
 * server mutations as the workspace (C-006). */
export default function BulkActionBar({ count, onCheckIn, onCheckOut, onClear, busy }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-primary/5 px-3 py-2 text-xs">
      <span className="font-medium">{count} selected</span>
      <button
        disabled={busy}
        onClick={onCheckIn}
        className="rounded-md border px-2 py-1 hover:bg-accent disabled:opacity-50"
      >
        Check in
      </button>
      <button
        disabled={busy}
        onClick={onCheckOut}
        className="rounded-md border px-2 py-1 hover:bg-accent disabled:opacity-50"
      >
        Check out
      </button>
      <button onClick={onClear} className="ml-auto rounded-md border px-2 py-1 hover:bg-accent">
        Clear
      </button>
    </div>
  );
}
