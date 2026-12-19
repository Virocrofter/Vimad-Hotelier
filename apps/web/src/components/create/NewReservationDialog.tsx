/* F4-04 2b-3 — New reservation dialog (A2 §5.1).
 * Server-quoted: nightly rates + total come from GET /v1/rates/quote
 * (pricing-rules getQuote). The user never types a rate.
 * Money note: createReservationInner computes totalAmount = round2(rate*nights)
 * and DEFAULTS rate to 0 when omitted on a roomType-only booking — so we always
 * send rate = quote.total / nights (unrounded float), which makes the server
 * total exact to the cent. Per-night stay binding = 2c (backend-map §5.1).
 * Availability note: /v1/rates/availability counts physical minus stays; the
 * commit path runs canonical createReservation (advisory lock + assertSellable),
 * so an oversell is impossible at commit — server refusal surfaces here. */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiGet, apiPost, ApiError } from '@/api/client';
import { useToast } from '@/components/ui/toast-context';
import { usePropertyStore } from '@/stores/propertyStore';
import { reservationUrl } from '@/lib/dashLinks';
import type { ActionDialogProps } from '@/lib/actionRegistry';

const zar = (major: number) =>
  new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(major ?? 0);

const SOURCES = [
  ['direct', 'Direct'],
  ['bookingcom', 'Booking.com'],
  ['expedia', 'Expedia'],
  ['walkin', 'Walk-in'],
  ['phone', 'Phone'],
  ['email', 'Email'],
  ['google_hotel_ads', 'Google Hotel'],
] as const;

interface PlanRow {
  id: string;
  name: string;
  roomTypeId?: string | null;
}

interface QuoteData {
  ratePlanId: string;
  baseRate: number;
  nightly: Array<{ date: string; rate: number; source: string }>;
  total: number;
}

interface GuestRow {
  id: string;
  firstName: string;
  lastName: string;
  email?: string | null;
}

interface AvailRow {
  roomType: { id: string; name: string };
  days: Record<string, { total: number; booked: number; available: number }>;
}

const formSchema = z
  .object({
    checkIn: z.string().min(1, 'Arrival date required'),
    checkOut: z.string().min(1, 'Departure date required'),
    adults: z.number().int().min(1).max(20),
    children: z.number().int().min(0).max(20),
    roomTypeId: z.string().min(1, 'Room type required'),
    ratePlanId: z.string().min(1, 'Rate plan required'),
    guestId: z.string().min(1, 'Select a guest'),
    source: z.enum([
      'direct',
      'bookingcom',
      'expedia',
      'walkin',
      'phone',
      'email',
      'google_hotel_ads',
    ]),
    notes: z.string().optional(),
  })
  .refine((v) => v.checkOut > v.checkIn, {
    message: 'Departure must be after arrival',
    path: ['checkOut'],
  });

type FormValues = z.infer<typeof formSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';
const selectClass = `${inputClass} appearance-none`;

function nightsBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export default function NewReservationDialog({ open, onClose }: ActionDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const propertyId = usePropertyStore((s) => s.currentPropertyId);

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      checkIn: today,
      checkOut: tomorrow,
      adults: 2,
      children: 0,
      roomTypeId: '',
      ratePlanId: '',
      guestId: '',
      source: 'direct',
      notes: '',
    },
  });

  const v = watch();
  const nights = nightsBetween(v.checkIn, v.checkOut);
  const validDates = nights >= 1;

  const [roomTypes, setRoomTypes] = useState<
    Array<{ id: string; name: string; minAvailable: number | null }>
  >([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [quote, setQuote] = useState<QuoteData | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  // Guests picker state
  const [guestQuery, setGuestQuery] = useState('');
  const [guestResults, setGuestResults] = useState<GuestRow[]>([]);
  const [selectedGuest, setSelectedGuest] = useState<GuestRow | null>(null);
  const [guestDropdownOpen, setGuestDropdownOpen] = useState(false);
  const guestWrapRef = useRef<HTMLDivElement>(null);
  const [newGuestOpen, setNewGuestOpen] = useState(false);
  const [ngFirst, setNgFirst] = useState('');
  const [ngLast, setNgLast] = useState('');
  const [ngSaving, setNgSaving] = useState(false);

  // Plans for selected room type
  useEffect(() => {
    if (!propertyId || !open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiGet<{ data?: PlanRow[]; items?: PlanRow[] }>('/rates/plans', {
          params: { propertyId },
        });
        if (cancelled) return;
        const list = Array.isArray(res?.data)
          ? res.data
          : Array.isArray(res?.items)
            ? res.items
            : [];
        setPlans(list);
      } catch {
        if (!cancelled) setPlans([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [propertyId, open]);

  // Availability (also supplies room-type names + min availability per night)
  useEffect(() => {
    if (!propertyId || !open || !validDates) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiGet<{ data?: AvailRow[] }>('/rates/availability', {
          params: { propertyId, from: v.checkIn, to: v.checkOut },
        });
        if (cancelled) return;
        const rows = Array.isArray(res?.data) ? res.data : [];
        const mapped = rows.map((r: AvailRow) => {
          const avail = Object.values(r.days || {}).map((d) => d.available);
          const minAvailable = avail.length ? Math.min(...avail) : null;
          return { id: r.roomType.id, name: r.roomType.name, minAvailable };
        });
        setRoomTypes(mapped);
      } catch {
        if (!cancelled) setRoomTypes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [propertyId, open, v.checkIn, v.checkOut, validDates]);

  // Quote when inputs settle
  useEffect(() => {
    if (!propertyId || !v.roomTypeId || !v.ratePlanId || !validDates || !open) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);
    const t = setTimeout(async () => {
      try {
        const res = await apiGet<{ data?: QuoteData }>('/rates/quote', {
          params: {
            propertyId,
            roomTypeId: v.roomTypeId,
            ratePlanId: v.ratePlanId,
            from: v.checkIn,
            to: v.checkOut,
          },
        });
        if (cancelled) return;
        setQuote(res?.data ?? null);
      } catch (err) {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(err instanceof ApiError ? err.message : 'Could not price these dates');
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [propertyId, v.roomTypeId, v.ratePlanId, v.checkIn, v.checkOut, validDates, open]);

  // Guest search (debounced)
  useEffect(() => {
    if (!open || guestQuery.trim().length < 2) {
      setGuestResults([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await apiGet<{
          data?: GuestRow[] | { data?: GuestRow[] };
          items?: GuestRow[];
        }>('/guests', { params: { search: guestQuery.trim(), pageSize: 8 } });
        if (cancelled) return;
        let list: GuestRow[] = [];
        if (Array.isArray(res?.data)) list = res.data;
        else if (res?.data && typeof res.data === 'object' && 'data' in res.data) {
          const inner = res.data as { data?: GuestRow[] };
          list = Array.isArray(inner.data) ? inner.data : [];
        } else if (Array.isArray(res?.items)) list = res.items;
        setGuestResults(list);
      } catch {
        if (!cancelled) setGuestResults([]);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [guestQuery, open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (
        guestWrapRef.current &&
        e.target instanceof Node &&
        !guestWrapRef.current.contains(e.target)
      )
        setGuestDropdownOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const onGuestKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setGuestDropdownOpen(false);
    }
  };

  const quickCreateGuest = async () => {
    if (!ngFirst.trim() || !ngLast.trim()) return;
    setNgSaving(true);
    setServerError(null);
    try {
      const res = await apiPost<{ data?: GuestRow }>('/guests', {
        firstName: ngFirst.trim(),
        lastName: ngLast.trim(),
      });
      const g = res?.data;
      if (g?.id) {
        setSelectedGuest(g);
        setValue('guestId', g.id, { shouldValidate: true });
        setNewGuestOpen(false);
        setNgFirst('');
        setNgLast('');
        addToast('Guest created', 'success');
      }
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to create guest');
    } finally {
      setNgSaving(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    if (!propertyId || !quote) return;
    setServerError(null);
    try {
      const res = await apiPost<{ data?: { id?: string } }>('/reservations', {
        propertyId,
        guestId: values.guestId,
        arrivalDate: values.checkIn,
        departureDate: values.checkOut,
        nights,
        adults: values.adults,
        children: values.children,
        roomTypeId: values.roomTypeId,
        ratePlanId: values.ratePlanId || quote.ratePlanId,
        rate: quote.total / nights,
        source: values.source,
        notes: values.notes?.trim() || undefined,
      });
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const key = JSON.stringify(q.queryKey).toLowerCase();
          return key.includes('reservation') || key.includes('dashboard');
        },
      });
      addToast(`Reservation created · ${zar(quote.total)}`, 'success');
      const id = res?.data?.id;
      reset();
      setQuote(null);
      setSelectedGuest(null);
      setGuestQuery('');
      onClose();
      if (id) navigate(reservationUrl(id));
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to create reservation');
    }
  });

  const canSubmit = Boolean(propertyId && quote && !quoteLoading && v.guestId) && !isSubmitting;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New reservation"
      description="Priced by the server quote. Inventory is locked at commit — oversell is impossible."
      size="lg"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="new-reservation-form"
            disabled={!canSubmit}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting
              ? 'Creating…'
              : `Create reservation${quote ? ` · ${zar(quote.total)}` : ''}`}
          </button>
        </>
      }
    >
      <form id="new-reservation-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        {!propertyId && (
          <div role="alert" className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
            Select a property (top-left) before creating a reservation.
          </div>
        )}

        {/* Dates */}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Arrival *</span>
            <input type="date" {...register('checkIn')} className={inputClass} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Departure *</span>
            <input type="date" {...register('checkOut')} className={inputClass} />
            {errors.checkOut && (
              <span className="mt-1 block text-xs text-danger">{errors.checkOut.message}</span>
            )}
          </label>
        </div>
        {validDates && (
          <p className="text-xs text-text-muted">
            {nights} night{nights === 1 ? '' : 's'}
          </p>
        )}

        {/* Room type + rate plan */}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Room type *</span>
            <select
              {...register('roomTypeId')}
              className={selectClass}
              onChange={(e) => {
                const rt = e.target.value;
                setValue('roomTypeId', rt, { shouldValidate: true });
                const firstPlan = plans.find((p) => !p.roomTypeId || p.roomTypeId === rt);
                if (firstPlan) setValue('ratePlanId', firstPlan.id, { shouldValidate: true });
                else setValue('ratePlanId', '', { shouldValidate: true });
              }}
            >
              <option value="">Select room type</option>
              {roomTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.name}
                  {rt.minAvailable !== null ? ` (${rt.minAvailable} left)` : ''}
                </option>
              ))}
            </select>
            {errors.roomTypeId && (
              <span className="mt-1 block text-xs text-danger">{errors.roomTypeId.message}</span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Rate plan *</span>
            <select {...register('ratePlanId')} className={selectClass}>
              <option value="">Select plan</option>
              {plans
                .filter((p) => !p.roomTypeId || !v.roomTypeId || p.roomTypeId === v.roomTypeId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            {errors.ratePlanId && (
              <span className="mt-1 block text-xs text-danger">{errors.ratePlanId.message}</span>
            )}
          </label>
        </div>

        {/* Occupancy + source */}
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Adults</span>
            <input
              type="number"
              min={1}
              {...register('adults', { valueAsNumber: true })}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Children</span>
            <input
              type="number"
              min={0}
              {...register('children', { valueAsNumber: true })}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Source</span>
            <select {...register('source')} className={selectClass}>
              {SOURCES.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Guest search-or-create */}
        <div>
          <span className="mb-1 block text-xs font-medium text-text-muted">Guest *</span>
          {selectedGuest ? (
            <div className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-sm">
              <span className="text-text-primary">
                {selectedGuest.firstName} {selectedGuest.lastName}
                {selectedGuest.email ? ` · ${selectedGuest.email}` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedGuest(null);
                  setValue('guestId', '', { shouldValidate: true });
                }}
                className="text-xs text-text-muted hover:text-text-primary"
              >
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="relative" ref={guestWrapRef}>
                <input
                  value={guestQuery}
                  onChange={(e) => {
                    setGuestQuery(e.target.value);
                    setGuestDropdownOpen(true);
                  }}
                  onKeyDown={onGuestKeyDown}
                  placeholder="Search by name, email or phone…"
                  className={inputClass}
                  autoComplete="off"
                />
                {guestDropdownOpen && guestQuery.trim().length >= 2 && (
                  <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-md border border-border bg-surface shadow-lg">
                    {guestResults.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setSelectedGuest(g);
                          setValue('guestId', g.id, { shouldValidate: true });
                          setGuestDropdownOpen(false);
                        }}
                        className="block w-full px-3 py-2 text-left text-sm text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
                      >
                        {g.firstName} {g.lastName}
                        {g.email ? ` · ${g.email}` : ''}
                      </button>
                    ))}
                    {guestResults.length === 0 && (
                      <div className="px-3 py-2 text-xs text-text-muted">No matching guests</div>
                    )}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setNewGuestOpen((s) => !s)}
                className="mt-1 text-xs text-primary hover:underline"
              >
                {newGuestOpen ? 'Cancel new guest' : '+ New guest'}
              </button>
              {newGuestOpen && (
                <div className="mt-2 flex items-end gap-2 rounded-md border border-border p-3">
                  <label className="flex-1">
                    <span className="mb-1 block text-[11px] text-text-muted">First name</span>
                    <input
                      value={ngFirst}
                      onChange={(e) => setNgFirst(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="flex-1">
                    <span className="mb-1 block text-[11px] text-text-muted">Last name</span>
                    <input
                      value={ngLast}
                      onChange={(e) => setNgLast(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={ngSaving || !ngFirst.trim() || !ngLast.trim()}
                    onClick={quickCreateGuest}
                    className="rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground disabled:opacity-50"
                  >
                    {ngSaving ? 'Saving…' : 'Add'}
                  </button>
                </div>
              )}
            </>
          )}
          {errors.guestId && (
            <span className="mt-1 block text-xs text-danger">{errors.guestId.message}</span>
          )}
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Notes</span>
          <textarea {...register('notes')} rows={2} className={inputClass} />
        </label>

        {/* Server quote summary */}
        <div className="rounded-md border border-border bg-surface-elevated/50 p-3">
          <p className="mb-2 text-xs font-medium text-text-muted">Server quote</p>
          {quoteLoading && <p className="text-xs text-text-muted">Pricing…</p>}
          {!quoteLoading && quoteError && <p className="text-xs text-danger">{quoteError}</p>}
          {!quoteLoading && !quoteError && quote && (
            <div className="space-y-1 text-xs">
              {quote.nightly.map((n) => (
                <div key={n.date} className="flex justify-between text-text-secondary">
                  <span className="tabular-nums">{n.date}</span>
                  <span className="tabular-nums">
                    {zar(n.rate)} <span className="text-text-muted">({n.source})</span>
                  </span>
                </div>
              ))}
              <div className="mt-2 flex justify-between border-t border-border pt-2 text-sm font-semibold text-text-primary">
                <span>Total</span>
                <span className="tabular-nums">{zar(quote.total)}</span>
              </div>
            </div>
          )}
          {!quoteLoading && !quoteError && !quote && (
            <p className="text-xs text-text-muted">Select a room type and rate plan to price.</p>
          )}
        </div>
      </form>
    </Dialog>
  );
}
