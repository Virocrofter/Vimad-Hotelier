/* apps/web/src/app/app/fnb/floor/page.jsx — 9C floor plan.
 * SVG layout of FnBTable rows (position/size/rotation, status colour
 * free/seated/check-open), pointer-drag to move tables → PATCH layout, and
 * bookings + waitlist side panels wired to the floor endpoints. Polls at 4s
 * like the 9B KDS board — no new realtime stack. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProperties } from '../../../../hooks/useProperties';
import { usePropertyStore } from '../../../../stores/propertyStore';
import { apiClient } from '../../../../api/client';
import { toast } from '../../../../hooks/use-toast';
import { Loader2, Users } from 'lucide-react';

const STATUS_TONE = {
  free: 'fill-emerald-500/15 stroke-emerald-500',
  seated: 'fill-amber-500/15 stroke-amber-500',
  ordered: 'fill-sky-500/15 stroke-sky-500',
  served: 'fill-violet-500/15 stroke-violet-500',
};

export default function FloorPage() {
  const { properties } = useProperties();
  const { currentPropertyId } = usePropertyStore();
  const property =
    properties?.find((p) => p.id === currentPropertyId) ?? properties?.[0] ?? null;
  const [tables, setTables] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [err, setErr] = useState(null);
  const drag = useRef(null);
  const svgRef = useRef(null);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- stable refresh identity drives the polling effect
  const refresh = useCallback(async () => {
    if (!property?.id) return;
    try {
      const [t, b, w] = await Promise.all([
        apiClient.get('/fnb/tables', { params: { propertyId: property.id } }),
        apiClient.get('/fnb/bookings', { params: { propertyId: property.id, status: 'booked' } }),
        apiClient.get('/fnb/waitlist', { params: { propertyId: property.id, status: 'waiting' } }),
      ]);
      setTables(t?.data?.data ?? []);
      setBookings(b?.data?.data ?? []);
      setWaitlist(w?.data?.data ?? []);
      setErr(null);
    } catch (e) {
      setErr(e?.data?.error?.msg ?? 'Floor failed to load');
    }
  }, [property?.id]);

  useEffect(() => {
    Promise.resolve().then(refresh);
    const t = setInterval(refresh, 4_000);
    return () => clearInterval(t);
  }, [refresh]);

  const canvas = useMemo(() => {
    if (!tables?.length) return { w: 800, h: 500 };
    const w = Math.max(800, ...tables.map((t) => (t.posX ?? 0) + (t.width ?? 96)) + 80);
    const h = Math.max(500, ...tables.map((t) => (t.posY ?? 0) + (t.height ?? 96)) + 80);
    return { w, h };
  }, [tables]);

  const toSvgPoint = (evt) => {
    const pt = svgRef.current.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    return pt.matrixTransform(svgRef.current.getScreenCTM().inverse());
  };

  const onPointerDown = (evt, table) => {
    if (table.status !== 'free') return; // occupied tables don't drag
    const p = toSvgPoint(evt);
    drag.current = { id: table.id, dx: p.x - (table.posX ?? 0), dy: p.y - (table.posY ?? 0) };
    evt.target.setPointerCapture?.(evt.pointerId);
  };

  const onPointerMove = (evt) => {
    if (!drag.current) return;
    const p = toSvgPoint(evt);
    const x = Math.max(0, Math.round(p.x - drag.current.dx));
    const y = Math.max(0, Math.round(p.y - drag.current.dy));
    setTables((prev) =>
      prev.map((t) => (t.id === drag.current.id ? { ...t, posX: x, posY: y } : t))
    );
  };

  const onPointerUp = async () => {
    if (!drag.current) return;
    const moved = tables.find((t) => t.id === drag.current.id);
    drag.current = null;
    if (!moved) return;
    try {
      await apiClient.patch(`/fnb/tables/${moved.id}/layout`, {
        posX: moved.posX ?? 0,
        posY: moved.posY ?? 0,
      });
      toast({ title: `Table ${moved.label} moved` });
    } catch (e) {
      toast({ title: 'Move failed', description: e?.data?.error?.msg, variant: 'destructive' });
      await refresh();
    }
  };

  const seatBooking = async (booking) => {
    const tableId = window.prompt(`Seat ${booking.name} at table id:`);
    const checkId = window.prompt('Open check id (from the till):');
    if (!tableId || !checkId) return;
    try {
      await apiClient.post(`/fnb/bookings/${booking.id}/seat`, { tableId, checkId });
      toast({ title: `${booking.name} seated` });
      await refresh();
    } catch (e) {
      toast({ title: 'Seat failed', description: e?.data?.error?.msg, variant: 'destructive' });
    }
  };

  const promoteWaitlist = async (entry) => {
    try {
      await apiClient.post(`/fnb/waitlist/${entry.id}/promote`, {});
      toast({ title: `${entry.name} promoted to a booking` });
      await refresh();
    } catch (e) {
      toast({ title: 'Promote failed', description: e?.data?.error?.msg, variant: 'destructive' });
    }
  };

  const markLeft = async (entry) => {
    try {
      await apiClient.post(`/fnb/waitlist/${entry.id}/status`, { status: 'left' });
      await refresh();
    } catch (e) {
      toast({ title: 'Update failed', description: e?.data?.error?.msg, variant: 'destructive' });
    }
  };

  if (err) {
    return (
      <div className="p-6">
        <p className="text-sm text-danger">{err}</p>
        <button onClick={refresh} className="mt-2 text-sm text-secondary hover:underline">
          Retry
        </button>
      </div>
    );
  }
  if (!tables || !property) {
    return (
      <div className="flex items-center gap-2 p-6 text-text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the floor…
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 p-6 xl:grid-cols-[1fr_340px]">
      <div>
        <h1 className="mb-1 text-2xl font-bold text-text-primary">Floor plan</h1>
        <p className="mb-3 text-sm text-text-muted">
          {property.name} · drag a free table to move it
        </p>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${canvas.w} ${canvas.h}`}
          className="rounded-lg border border-border bg-background"
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {tables.map((t) => (
            <g key={t.id} transform={`rotate(${t.rotation ?? 0} ${(t.posX ?? 0) + (t.width ?? 96) / 2} ${(t.posY ?? 0) + (t.height ?? 96) / 2})`}>
              <rect
                x={t.posX ?? 0}
                y={t.posY ?? 0}
                width={t.width ?? 96}
                height={t.height ?? 96}
                rx={10}
                className={`cursor-grab stroke-2 ${STATUS_TONE[t.status] ?? 'fill-surface stroke-border'}`}
                onPointerDown={(e) => onPointerDown(e, t)}
              />
              <text x={(t.posX ?? 0) + 12} y={(t.posY ?? 0) + 22} className="fill-text-primary text-sm font-semibold">
                {t.label}
              </text>
              <text x={(t.posX ?? 0) + 12} y={(t.posY ?? 0) + 40} className="fill-text-muted text-xs">
                {t.status}
                {t.seats ? ` · ${t.seats} seats` : ''}
              </text>
            </g>
          ))}
        </svg>
      </div>

      <div className="space-y-4">
        <div className="rounded-lg border border-border p-4">
          <h2 className="mb-2 text-sm font-semibold text-text-primary">
            Bookings ({bookings.length})
          </h2>
          {bookings.length === 0 ? (
            <p className="text-xs text-text-muted">No booked tables right now.</p>
          ) : (
            <ul className="space-y-2">
              {bookings.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-text-secondary">
                    <Users className="mr-1 inline h-3 w-3" />
                    {b.name} · {b.partySize}
                    <span className="ml-1 text-xs text-text-muted">
                      {new Date(b.startsAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </span>
                  <button
                    onClick={() => seatBooking(b)}
                    className="rounded-md border border-border px-2 py-1 text-xs text-text-secondary hover:text-text-primary"
                  >
                    Seat
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-border p-4">
          <h2 className="mb-2 text-sm font-semibold text-text-primary">
            Waitlist ({waitlist.length})
          </h2>
          {waitlist.length === 0 ? (
            <p className="text-xs text-text-muted">Nobody is waiting.</p>
          ) : (
            <ul className="space-y-2">
              {waitlist.map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-text-secondary">
                    {w.name} · {w.partySize}
                    {w.quotedMinutes != null ? (
                      <span className="ml-1 text-xs text-text-muted">~{w.quotedMinutes} min</span>
                    ) : null}
                  </span>
                  <span className="flex gap-1">
                    <button
                      onClick={() => promoteWaitlist(w)}
                      className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      Promote
                    </button>
                    <button
                      onClick={() => markLeft(w)}
                      className="rounded-md border border-border px-2 py-1 text-xs text-text-secondary hover:text-text-primary"
                    >
                      Left
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
