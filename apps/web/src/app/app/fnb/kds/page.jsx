/* apps/web/src/app/app/fnb/kds/page.jsx — 9B kitchen display board.
 * Polls the KDS board endpoint (same interval pattern as the FnB staff
 * queue — no second realtime stack), groups orders by station, colours age
 * at the property warn/urgent thresholds, and fires/recalls/bumps through
 * the staff endpoints. Server computes age + flag; this page only renders. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useProperties } from '../../../../hooks/useProperties';
import { usePropertyStore } from '../../../../stores/propertyStore';
import { apiClient } from '../../../../api/client';
import { toast } from '../../../../hooks/use-toast';
import { Flame, Loader2, RotateCcw, UtensilsCrossed } from 'lucide-react';

const FLAG_TONE = {
  ok: 'border-border',
  warn: 'border-warning/60 bg-warning/5',
  urgent: 'border-danger/70 bg-danger/5',
};

const FLAG_LABEL = { ok: '', warn: 'warn', urgent: 'URGENT' };

function OrderCard({ order, onAction }) {
  return (
    <div className={`rounded-lg border p-3 ${FLAG_TONE[order.flag] ?? 'border-border'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-text-primary">
            {order.reference}
            {order.tableLabel ? (
              <span className="ml-2 text-xs font-normal text-text-muted">{order.tableLabel}</span>
            ) : null}
          </p>
          <p className="text-xs text-text-muted">
            {order.status} · {order.ageMinutes} min
          </p>
        </div>
        {FLAG_LABEL[order.flag] ? (
          <span
            className={
              'rounded-full px-2 py-0.5 text-xs font-semibold ' +
              (order.flag === 'urgent' ? 'bg-danger/15 text-danger' : 'bg-warning/15 text-warning')
            }
          >
            {FLAG_LABEL[order.flag]}
          </span>
        ) : null}
      </div>
      <ul className="mt-2 space-y-0.5 text-xs text-text-secondary">
        {order.items.map((it, idx) => (
          <li key={idx} className={it.fired ? 'text-accent' : ''}>
            {it.quantity}× {it.name}
            {it.course ? ` · ${it.course}` : ''}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        {order.status === 'preparing' && (
          <button
            onClick={() => onAction(order.id, 'fire', {})}
            className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <Flame className="h-3 w-3" /> Fire
          </button>
        )}
        {(order.status === 'fired' || order.status === 'served') && (
          <button
            onClick={() => onAction(order.id, 'status', { status: 'preparing' })}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-text-secondary hover:text-text-primary"
          >
            <RotateCcw className="h-3 w-3" /> Recall
          </button>
        )}
        {order.status === 'fired' && (
          <button
            onClick={() => onAction(order.id, 'status', { status: 'served' })}
            className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-text-secondary hover:text-text-primary"
          >
            Serve
          </button>
        )}
        {order.status === 'served' && (
          <button
            onClick={() => onAction(order.id, 'bump', {})}
            className="rounded-md bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground hover:opacity-90"
          >
            Bump
          </button>
        )}
      </div>
    </div>
  );
}

export default function KdsBoardPage() {
  const { properties } = useProperties();
  const { currentPropertyId } = usePropertyStore();
  const property =
    properties?.find((p) => p.id === currentPropertyId) ?? properties?.[0] ?? null;
  const [board, setBoard] = useState(null);
  const [err, setErr] = useState(null);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- stable refresh identity drives the polling effect
  const refresh = useCallback(async () => {
    if (!property?.id) return;
    try {
      const r = await apiClient.get('/fnb/staff/kds/board', {
        params: { propertyId: property.id },
      });
      setBoard(r?.data?.data ?? null);
      setErr(null);
    } catch (e) {
      setErr(e?.data?.error?.msg ?? 'KDS board failed to load');
    }
  }, [property?.id]);

  useEffect(() => {
    Promise.resolve().then(refresh);
    const t = setInterval(refresh, 4_000);
    return () => clearInterval(t);
  }, [refresh]);

  const byStation = useMemo(() => {
    const map = new Map();
    for (const st of board?.stations ?? []) map.set(st.name, []);
    for (const o of board?.orders ?? []) {
      const targets = o.stations.length ? o.stations : ['unassigned'];
      if (!map.has('unassigned')) map.set('unassigned', []);
      for (const t of targets) {
        if (!map.has(t)) map.set(t, []);
        map.get(t).push(o);
      }
    }
    return [...map.entries()];
  }, [board]);

  const onAction = async (id, action, body) => {
    try {
      await apiClient.post(`/fnb/staff/orders/${id}/${action}`, body);
      toast({ title: 'Updated' });
      await refresh();
    } catch (e) {
      toast({
        title: 'Failed',
        description: e?.data?.error?.msg,
        variant: 'destructive',
      });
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
  if (!board || !property) {
    return (
      <div className="flex items-center gap-2 p-6 text-text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the board…
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-text-primary">
            <UtensilsCrossed className="h-6 w-6" /> Kitchen display
          </h1>
          <p className="text-sm text-text-muted">
            {property.name} · warn {board.thresholds.warnAfterMinutes}m · urgent{' '}
            {board.thresholds.urgentAfterMinutes}m
          </p>
        </div>
        <button
          onClick={refresh}
          className="rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
        >
          Refresh
        </button>
      </div>

      {byStation.every(([, orders]) => orders.length === 0) && (
        <p className="text-sm text-text-muted">No active kitchen orders.</p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        {byStation.map(([station, orders]) => (
          <div key={station} className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text-muted">
              {station} ({orders.length})
            </h2>
            {orders.length === 0 ? (
              <p className="text-xs text-text-muted">—</p>
            ) : (
              orders.map((o) => <OrderCard key={o.id} order={o} onAction={onAction} />)
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
