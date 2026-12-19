/* F4-04 2b-2 — shared in-house reservation picker (RoomCharge + TakePayment).
 * Searchable select over GET /v1/reservations?status=checked_in&search=.
 * Envelope-normalised ({data|items}) because paginated responses vary. */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { apiGet } from '@/api/client';

export interface InHouseReservation {
  id: string;
  confirmationNumber: string;
  guest: { firstName: string; lastName: string; email?: string };
  folio?: { id: string; balance: number } | null;
}

const zar = (major: number) =>
  new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(major ?? 0);

export function InHouseReservationSelect({
  value,
  onChange,
}: {
  value: InHouseReservation | null;
  onChange: (r: InHouseReservation | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<InHouseReservation[]>([]);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && e.target instanceof Node && !wrapRef.current.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const t = setTimeout(async () => {
      try {
        const res = await apiGet<{ data?: InHouseReservation[]; items?: InHouseReservation[] }>(
          '/reservations',
          { params: { status: 'checked_in', search: q, pageSize: 8 } }
        );
        if (cancelled) return;
        const list = Array.isArray(res?.data)
          ? res.data
          : Array.isArray(res?.items)
            ? res.items
            : [];
        setResults(list);
        setActive(0);
      } catch {
        if (!cancelled) setError('Lookup failed — try again');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, open]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!open || results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => {
        const n = (i + 1) % results.length;
        listRef.current[n]?.focus();
        return n;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => {
        const n = (i - 1 + results.length) % results.length;
        listRef.current[n]?.focus();
        return n;
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  const pick = (r: InHouseReservation) => {
    onChange(r);
    setOpen(false);
    setQuery('');
  };

  const inputClass =
    'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-sm">
        <span className="text-text-primary">
          {value.guest.firstName} {value.guest.lastName} · {value.confirmationNumber}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-xs text-text-muted hover:text-text-primary"
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={wrapRef}>
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="Search in-house guest or confirmation #"
        role="combobox"
        aria-expanded={open}
        className={inputClass}
        autoComplete="off"
      />
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-md border border-border bg-surface shadow-lg">
          {loading && <div className="px-3 py-2 text-xs text-text-muted">Searching…</div>}
          {!loading && error && <div className="px-3 py-2 text-xs text-danger">{error}</div>}
          {!loading && !error && query.trim().length >= 2 && results.length === 0 && (
            <div className="px-3 py-2 text-xs text-text-muted">No in-house matches</div>
          )}
          {!loading &&
            !error &&
            results.map((r, i) => (
              <button
                key={r.id}
                ref={(el) => {
                  listRef.current[i] = el;
                }}
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(r)}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${
                  i === active ? 'bg-surface-elevated text-text-primary' : 'text-text-secondary'
                }`}
              >
                <span>
                  {r.guest.firstName} {r.guest.lastName} · {r.confirmationNumber}
                </span>
                {r.folio && <span className="text-xs text-text-muted">{zar(r.folio.balance)}</span>}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
