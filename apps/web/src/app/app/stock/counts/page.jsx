/* apps/web/src/app/app/stock/counts/page.jsx — 9D count sheets: draft →
 * submit (freezes expected from the ledger) → variance review → approve with
 * a manager PIN, which posts adjustment movements. Polls like floor/KDS. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useProperties } from '../../../../hooks/useProperties';
import { apiClient } from '../../../../api/client';
import { toast } from '../../../../hooks/use-toast';
import { Loader2, RefreshCw, ClipboardList, ArrowLeft } from 'lucide-react';

const num = (d) => Number(d ?? 0);

export default function StockCountsPage() {
  const { properties } = useProperties();
  const property = properties?.[0];
  const [sheets, setSheets] = useState(null);
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState(null);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- stable refresh identity drives the polling effect
  const refresh = useCallback(async () => {
    if (!property?.id) return;
    try {
      const [s, i] = await Promise.all([
        apiClient.get('/stock/count-sheets', { params: { propertyId: property.id } }),
        apiClient.get('/stock/items', { params: { propertyId: property.id } }),
      ]);
      setSheets(s?.data?.data ?? []);
      setItems(i?.data?.data ?? []);
      setErr(null);
    } catch (e) {
      setErr(e?.data?.error?.msg ?? 'Count sheets failed to load');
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

  const openDetail = async (sheet) => {
    const r = await apiClient.get(`/stock/count-sheets/${sheet.id}`);
    setDetail(r?.data?.data ?? sheet);
    setPin('');
    setReason('');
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
          <h1 className="mt-1 text-2xl font-bold text-text-primary">Count Sheets</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Submit freezes expected on-hand from the movement ledger; approving posts the variance
            as an adjustment.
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

      <NewSheetForm
        property={property}
        items={items}
        onCreate={(payload) =>
          act(() => apiClient.post('/stock/count-sheets', payload), 'Count sheet created')
        }
      />

      <div className="space-y-2">
        {(sheets ?? []).length === 0 && (
          <p className="text-sm text-text-muted">No count sheets yet.</p>
        )}
        {(sheets ?? []).map((s) => (
          <button
            key={s.id}
            onClick={() => openDetail(s)}
            className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm hover:border-primary/40"
          >
            <span className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-text-muted" />
              <span className="font-medium text-text-primary">
                {new Date(s.createdAt).toLocaleString('en-ZA')}
              </span>
              {s.note ? <span className="text-text-muted">· {s.note}</span> : null}
            </span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-text-muted">
                {s.StockCountSheetLine?.length ?? 0} lines
              </span>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs capitalize text-primary">
                {s.status.replace('_', ' ')}
              </span>
            </span>
          </button>
        ))}
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-primary">
                Count sheet <span className="font-mono text-sm">{detail.id.slice(-8)}</span>{' '}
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
                  <th className="py-1.5 text-right">Counted</th>
                  <th className="py-1.5 text-right">Expected</th>
                  <th className="py-1.5 text-right">Variance</th>
                  <th className="py-1.5">Reason</th>
                </tr>
              </thead>
              <tbody>
                {(detail.StockCountSheetLine ?? []).map((l) => (
                  <tr key={l.id} className="border-b border-border/50">
                    <td className="py-2">{l.stockItemId.slice(-8)}</td>
                    <td className="py-2 text-right font-mono">{num(l.countedQty)}</td>
                    <td className="py-2 text-right font-mono">{num(l.expectedQty)}</td>
                    <td
                      className={`py-2 text-right font-mono ${
                        num(l.varianceQty) < 0
                          ? 'text-danger'
                          : num(l.varianceQty) > 0
                            ? 'text-emerald-600'
                            : 'text-text-muted'
                      }`}
                    >
                      {num(l.varianceQty) > 0 ? `+${num(l.varianceQty)}` : num(l.varianceQty)}
                    </td>
                    <td className="py-2 text-xs text-text-muted">{l.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {detail.status === 'draft' && (
                <button
                  onClick={() =>
                    act(
                      () => apiClient.post(`/stock/count-sheets/${detail.id}/submit`),
                      'Count sheet submitted'
                    ).then(() => openDetail(detail))
                  }
                  className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                >
                  Submit count
                </button>
              )}
              {detail.status === 'submitted' && (
                <>
                  <input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Manager PIN"
                    className="h-9 w-40 rounded-md border border-border bg-background px-3 text-sm"
                  />
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason (large variances)"
                    className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm"
                  />
                  <button
                    onClick={() =>
                      act(
                        () =>
                          apiClient.post(`/stock/count-sheets/${detail.id}/approve`, {
                            pin,
                            reason: reason || undefined,
                          }),
                        'Approved — variances posted'
                      ).then(() => openDetail(detail))
                    }
                    className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                  >
                    Approve & post
                  </button>
                </>
              )}
              {detail.status === 'approved' && (
                <p className="text-xs text-text-muted">
                  Approved{' '}
                  {detail.approvedAt ? new Date(detail.approvedAt).toLocaleString('en-ZA') : ''} —
                  variances posted as adjustments.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NewSheetForm({ property, items, onCreate }) {
  const [rows, setRows] = useState([{ stockItemId: '', countedQty: '' }]);
  const [note, setNote] = useState('');

  const submit = () => {
    const lines = rows
      .filter((r) => r.stockItemId && r.countedQty !== '')
      .map((r) => ({ stockItemId: r.stockItemId, countedQty: Number(r.countedQty) }));
    if (!lines.length) {
      toast({ title: 'Add at least one counted line', variant: 'destructive' });
      return;
    }
    onCreate({ propertyId: property.id, note: note || undefined, lines });
    setRows([{ stockItemId: '', countedQty: '' }]);
    setNote('');
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional, e.g. Weekly count)"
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
            value={r.countedQty}
            onChange={(e) =>
              setRows(rows.map((x, j) => (j === i ? { ...x, countedQty: e.target.value } : x)))
            }
            placeholder="Counted qty"
            className="h-9 w-32 rounded-md border border-border bg-background px-3 text-sm"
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
          onClick={() => setRows([...rows, { stockItemId: '', countedQty: '' }])}
          className="rounded-md border border-border px-3 py-1.5 text-xs text-text-secondary"
        >
          + Line
        </button>
        <button
          onClick={submit}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
        >
          Create draft
        </button>
      </div>
    </div>
  );
}
