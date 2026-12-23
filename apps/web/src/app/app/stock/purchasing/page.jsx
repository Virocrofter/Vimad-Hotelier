/* apps/web/src/app/app/stock/purchasing/page.jsx — 9D purchasing: create a
 * draft PO, send it to the supplier, receive against lines (the API guards
 * double-receive), and watch the status derive from received quantities. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useProperties } from '../../../../hooks/useProperties';
import { apiClient } from '../../../../api/client';
import { toast } from '../../../../hooks/use-toast';
import { Loader2, RefreshCw, ShoppingCart, ArrowLeft, Send } from 'lucide-react';

const num = (d) => Number(d ?? 0);
const fmt = (n) =>
  `R ${Number(n).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function StockPurchasingPage() {
  const { properties } = useProperties();
  const property = properties?.[0];
  const [orders, setOrders] = useState(null);
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [receive, setReceive] = useState({});
  const [err, setErr] = useState(null);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- stable refresh identity drives the polling effect
  const refresh = useCallback(async () => {
    if (!property?.id) return;
    try {
      const [o, i] = await Promise.all([
        apiClient.get('/stock/purchase-orders', { params: { propertyId: property.id } }),
        apiClient.get('/stock/items', { params: { propertyId: property.id } }),
      ]);
      setOrders(o?.data?.data ?? []);
      setItems(i?.data?.data ?? []);
      setErr(null);
    } catch (e) {
      setErr(e?.data?.error?.msg ?? 'Purchase orders failed to load');
    }
  }, [property?.id]);

  useEffect(() => {
    Promise.resolve().then(refresh);
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast({ title: ok });
      await refresh();
    } catch (e) {
      toast({ title: 'Failed', description: e?.data?.error?.msg, variant: 'destructive' });
    }
  };

  const openDetail = async (order) => {
    const r = await apiClient.get(`/stock/purchase-orders/${order.id}`);
    setDetail(r?.data?.data ?? order);
    setReceive({});
  };

  if (!property) {
    return (
      <div className="p-6 text-sm text-text-muted">
        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading property…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/app/stock" className="text-xs text-text-muted hover:text-text-primary">
            <ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> Stock
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-text-primary">Purchasing</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Send orders to suppliers and receive stock — received quantities post purchase movements
            into the ledger.
          </p>
        </div>
        <button
          onClick={refresh}
          className="rounded-md border border-border px-3 py-1.5 text-xs text-text-secondary"
        >
          <RefreshCw className="mr-1 inline h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {err && <p className="text-sm text-danger">{err}</p>}

      <NewPoForm
        property={property}
        items={items}
        onCreate={(payload) =>
          act(() => apiClient.post('/stock/purchase-orders', payload), 'Purchase order created')
        }
      />

      <div className="space-y-2">
        {(orders ?? []).length === 0 && (
          <p className="text-sm text-text-muted">No purchase orders yet.</p>
        )}
        {(orders ?? []).map((o) => {
          const total = (o.StockPurchaseOrderLine ?? []).reduce(
            (s, l) => s + num(l.quantity) * (l.unitCost != null ? num(l.unitCost) : 0),
            0
          );
          return (
            <button
              key={o.id}
              onClick={() => openDetail(o)}
              className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm hover:border-primary/40"
            >
              <span className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-text-muted" />
                <span className="font-mono text-xs">{o.id.slice(-8)}</span>
                {o.supplierName ? (
                  <span className="text-text-muted">· {o.supplierName}</span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-text-muted">{fmt(total)}</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs capitalize text-primary">
                  {o.status.replace('_', ' ')}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-primary">
                Order <span className="font-mono text-sm">{detail.id.slice(-8)}</span>{' '}
                <span className="text-sm capitalize text-text-muted">
                  ({detail.status.replace('_', ' ')})
                </span>
              </h2>
              <button onClick={() => setDetail(null)} className="text-text-muted">
                ✕
              </button>
            </div>

            <table className="mt-4 w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-text-muted">
                  <th className="py-1.5">Item</th>
                  <th className="py-1.5 text-right">Ordered</th>
                  <th className="py-1.5 text-right">Received</th>
                  <th className="py-1.5 text-right">Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {(detail.StockPurchaseOrderLine ?? []).map((l) => (
                  <tr key={l.id} className="border-b border-border/50">
                    <td className="py-2">{l.stockItemId.slice(-8)}</td>
                    <td className="py-2 text-right font-mono">{num(l.quantity)}</td>
                    <td className="py-2 text-right font-mono">{num(l.receivedQty)}</td>
                    <td className="py-2 text-right font-mono">
                      {l.unitCost != null ? fmt(num(l.unitCost)) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 space-y-3">
              {detail.status === 'draft' && (
                <div className="flex gap-2">
                  <button
                    onClick={() =>
                      act(
                        () => apiClient.post(`/stock/purchase-orders/${detail.id}/send`),
                        'Order sent'
                      ).then(() => openDetail(detail))
                    }
                    className="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                  >
                    <Send className="h-3.5 w-3.5" /> Send to supplier
                  </button>
                  <button
                    onClick={() =>
                      act(
                        () => apiClient.post(`/stock/purchase-orders/${detail.id}/cancel`),
                        'Order cancelled'
                      ).then(() => setDetail(null))
                    }
                    className="rounded-md border border-border px-3 py-1.5 text-xs text-text-secondary"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {(detail.status === 'sent' || detail.status === 'partially_received') && (
                <div className="space-y-2">
                  {(detail.StockPurchaseOrderLine ?? [])
                    .filter((l) => num(l.receivedQty) < num(l.quantity))
                    .map((l) => (
                      <div key={l.id} className="flex items-center gap-2">
                        <span className="flex-1 text-xs text-text-muted">
                          {l.stockItemId.slice(-8)} — outstanding{' '}
                          {num(l.quantity) - num(l.receivedQty)}
                        </span>
                        <input
                          value={receive[l.id] ?? ''}
                          onChange={(e) => setReceive({ ...receive, [l.id]: e.target.value })}
                          placeholder="Receive qty"
                          className="h-9 w-32 rounded-md border border-border bg-background px-3 text-sm"
                        />
                      </div>
                    ))}
                  <button
                    onClick={() => {
                      const lines = Object.entries(receive)
                        .filter(([, q]) => q !== '' && Number(q) > 0)
                        .map(([lineId, q]) => ({ lineId, quantity: Number(q) }));
                      if (!lines.length) {
                        toast({ title: 'Enter a receive quantity', variant: 'destructive' });
                        return;
                      }
                      act(
                        () =>
                          apiClient.post(`/stock/purchase-orders/${detail.id}/receive`, { lines }),
                        'Stock received'
                      ).then(() => openDetail(detail));
                    }}
                    className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                  >
                    Receive
                  </button>
                </div>
              )}

              {detail.status === 'cancelled' && (
                <p className="text-xs text-text-muted">This order was cancelled.</p>
              )}
              {detail.status === 'fully_received' && (
                <p className="text-xs text-emerald-600">
                  Fully received — purchase movements posted to the ledger.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NewPoForm({ property, items, onCreate }) {
  const [supplier, setSupplier] = useState('');
  const [rows, setRows] = useState([{ stockItemId: '', quantity: '', unitCost: '' }]);

  const submit = () => {
    const lines = rows
      .filter((r) => r.stockItemId && r.quantity !== '')
      .map((r) => ({
        stockItemId: r.stockItemId,
        quantity: Number(r.quantity),
        unitCost: r.unitCost !== '' ? Number(r.unitCost) : undefined,
      }));
    if (!lines.length) {
      toast({ title: 'Add at least one order line', variant: 'destructive' });
      return;
    }
    onCreate({ propertyId: property.id, supplierName: supplier || undefined, lines });
    setRows([{ stockItemId: '', quantity: '', unitCost: '' }]);
    setSupplier('');
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
      <input
        value={supplier}
        onChange={(e) => setSupplier(e.target.value)}
        placeholder="Supplier (optional)"
        className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
      />
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <select
            value={r.stockItemId}
            onChange={(e) =>
              setRows(rows.map((x, j) => (j === i ? { ...x, stockItemId: e.target.value } : x)))
            }
            className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm"
          >
            <option value="">Select item…</option>
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.name} ({it.unit})
              </option>
            ))}
          </select>
          <input
            value={r.quantity}
            onChange={(e) =>
              setRows(rows.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))
            }
            placeholder="Qty"
            className="h-9 w-20 rounded-md border border-border bg-background px-3 text-sm"
          />
          <input
            value={r.unitCost}
            onChange={(e) =>
              setRows(rows.map((x, j) => (j === i ? { ...x, unitCost: e.target.value } : x)))
            }
            placeholder="Unit cost"
            className="h-9 w-28 rounded-md border border-border bg-background px-3 text-sm"
          />
          <button
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
            className="rounded-md border border-border px-2 text-text-muted"
          >
            ✕
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <button
          onClick={() => setRows([...rows, { stockItemId: '', quantity: '', unitCost: '' }])}
          className="rounded-md border border-border px-3 py-1.5 text-xs text-text-secondary"
        >
          + Line
        </button>
        <button
          onClick={submit}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
        >
          Create draft PO
        </button>
      </div>
    </div>
  );
}
