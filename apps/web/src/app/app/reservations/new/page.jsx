/* apps/web/src/app/app/reservations/new/page.jsx — F6-04
 * New reservation, quote-first: the displayed price is GET /v1/rates/quote and
 * the create carries roomTypeId + ratePlanId with NO client rate (the server
 * recomputes the quote under the inventory lock — a roomType-only create
 * without a rate plan would book R0). Offers multi-room (roomIds) and a
 * group-block mode (POST /v1/groups with inline blocks). Double-submit safe:
 * one Idempotency-Key per submit attempt plus a clientMutationId replay key. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, formatCurrency } from '@/lib/utils';
import { Calendar, BedDouble, User, Check, ChevronRight, ChevronLeft, Rocket, Users } from 'lucide-react';
import { useProperties } from '@/hooks/useProperties';
import { usePropertyScope } from '@/hooks/usePropertyScope';
import { useRoomTypes } from '@/hooks/useRoomTypes';
import { useRooms } from '@/hooks/useRooms';
import { useGuestsList, useCreateGuest, useGuest } from '@/hooks/useGuests';
import {
  createGroup,
  getRateQuote,
  listRatePlans,
} from '@/api/api-reservations';
import { apiPost, ApiError } from '@/api/client';

const STEPS = [
  { label: 'Dates', icon: Calendar },
  { label: 'Room', icon: BedDouble },
  { label: 'Guest', icon: User },
  { label: 'Confirm', icon: Check },
];

const SOURCES = ['direct', 'walkin', 'phone', 'email', 'bookingcom', 'expedia'];

export default function NewReservationPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectedGuestId = searchParams.get('guestId');
  const queryClient = useQueryClient();

  const [mode, setMode] = useState('reservation'); // reservation | group
  const [currentStep, setCurrentStep] = useState(0);
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Dates step
  const [dates, setDates] = useState({
    arrivalDate: '',
    departureDate: '',
    adults: '2',
    children: '0',
    source: 'direct',
  });

  // Room step
  const [roomTypeId, setRoomTypeId] = useState('');
  const [ratePlanIdPick, setRatePlanIdPick] = useState('');
  const [selectedRoomIds, setSelectedRoomIds] = useState([]);

  // Group-block mode
  const [group, setGroup] = useState({
    name: '',
    blockType: 'courtesy',
    blocks: [{ roomTypeId: '', roomsBlocked: 5, rate: '' }],
  });

  // Guest step
  const [guestSearch, setGuestSearch] = useState('');
  const [debouncedGuestSearch, setDebouncedGuestSearch] = useState('');
  const [selectedGuest, setSelectedGuest] = useState(null);
  const [newGuest, setNewGuest] = useState({ firstName: '', lastName: '', email: '', phone: '' });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedGuestSearch(guestSearch), 300);
    return () => clearTimeout(t);
  }, [guestSearch]);

  const { data: preselectedGuest } = useGuest(preselectedGuestId ?? undefined);
  // Preselected guest is DERIVED (no effect): it applies until dismissed or
  // replaced by a search pick.
  const [preselectedDismissed, setPreselectedDismissed] = useState(false);
  const selectedGuestEffective =
    selectedGuest ?? (preselectedGuest && !preselectedDismissed ? preselectedGuest : null);

  const { properties, isLoading: propertiesLoading } = useProperties();
  const { current: scopeProperty, isLoading: scopeLoading } = usePropertyScope();
  const propertyId = scopeProperty?.id ?? properties[0]?.id ?? null;

  const { roomTypes, isLoading: roomTypesLoading } = useRoomTypes(propertyId ?? undefined);
  const { rooms } = useRooms({ propertyId });
  const { data: guestsResult } = useGuestsList(
    debouncedGuestSearch.trim()
      ? { search: debouncedGuestSearch.trim(), pageSize: 8 }
      : { pageSize: 8 }
  );
  const guestResults = guestsResult?.data ?? [];
  const createGuest = useCreateGuest();

  const nights = useMemo(() => {
    if (!dates.arrivalDate || !dates.departureDate) return 0;
    const diff = new Date(dates.departureDate) - new Date(dates.arrivalDate);
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  }, [dates.arrivalDate, dates.departureDate]);

  const selectedRoomType = roomTypes.find((r) => r.id === roomTypeId);
  const roomsOfType = useMemo(
    () => rooms.filter((r) => r.roomTypeId === roomTypeId && (r.status ?? '') !== 'occupied'),
    [rooms, roomTypeId]
  );

  // Rate plans for the selected room type (fallback: property-wide plans) and
  // the server quote — the only price authority shown to the user. Both ride
  // react-query so no state is set synchronously inside effects.
  const plansQuery = useQuery({
    queryKey: ['rate-plans', propertyId, roomTypeId],
    queryFn: () =>
      listRatePlans({ propertyId }).then((res) =>
        (res?.data ?? []).filter((p) => !p.roomTypeId || p.roomTypeId === roomTypeId)
      ),
    enabled: Boolean(propertyId && roomTypeId),
  });
  const plans = plansQuery.data ?? [];
  const ratePlanId = plans.some((p) => p.id === ratePlanIdPick)
    ? ratePlanIdPick
    : (plans[0]?.id ?? '');

  const quoteQuery = useQuery({
    queryKey: [
      'rate-quote',
      propertyId,
      roomTypeId,
      ratePlanId,
      dates.arrivalDate,
      dates.departureDate,
    ],
    queryFn: () =>
      getRateQuote({
        propertyId,
        roomTypeId,
        ratePlanId,
        from: dates.arrivalDate,
        to: dates.departureDate,
      }).then((res) => res.data),
    enabled: Boolean(propertyId && roomTypeId && ratePlanId && nights > 0),
  });
  const quote = quoteQuery.data ?? null;
  const quoteLoading = quoteQuery.isFetching;
  const quoteError = quoteQuery.error instanceof ApiError ? quoteQuery.error.message : null;

  const validateStep = (step) => {
    if (step === 0) return Boolean(dates.arrivalDate && dates.departureDate && nights > 0);
    if (step === 1) return mode === 'group' ? Boolean(group.name.trim()) : Boolean(roomTypeId && ratePlanId && quote);
    if (step === 2) return Boolean(selectedGuestEffective || (newGuest.firstName.trim() && newGuest.lastName.trim()));
    return true;
  };

  const nextStep = () => {
    setSubmitError(null);
    if (currentStep === 0 && nights <= 0) {
      setSubmitError('Departure date must be after arrival date.');
      return;
    }
    setCurrentStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const prevStep = () => setCurrentStep((s) => Math.max(s - 1, 0));

  const toggleRoom = (roomId) => {
    setSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  };

  const onSubmit = async () => {
    setSubmitError(null);
    setSubmitting(true);
    try {
      if (!propertyId) throw new Error('No property available. Create a property first.');

      if (mode === 'group') {
        const blocks = group.blocks
          .filter((b) => b.roomTypeId && Number(b.roomsBlocked) > 0)
          .map((b) => ({
            roomTypeId: b.roomTypeId,
            roomsBlocked: Number(b.roomsBlocked),
            rate: b.rate ? Number(b.rate) : undefined,
          }));
        if (blocks.length === 0) throw new Error('Add at least one room block.');
        const created = await createGroup({
          propertyId,
          name: group.name.trim(),
          blockType: group.blockType,
          arrivalDate: dates.arrivalDate,
          departureDate: dates.departureDate,
          blocks,
        });
        await queryClient.invalidateQueries({ queryKey: ['groups'] });
        navigate(`/app/reservations?group=${created.data.id}`);
        return;
      }

      let guestId = selectedGuestEffective?.id;
      if (!guestId) {
        const guest = await createGuest.mutateAsync({
          firstName: newGuest.firstName.trim(),
          lastName: newGuest.lastName.trim(),
          email: newGuest.email.trim() || undefined,
          phone: newGuest.phone.trim() || undefined,
        });
        guestId = guest.id;
      }

      // Quote-first: ratePlanId + roomTypeId, never a client rate.
      const body = {
        propertyId,
        guestId,
        arrivalDate: dates.arrivalDate,
        departureDate: dates.departureDate,
        nights,
        adults: Number(dates.adults) || 1,
        children: Number(dates.children) || 0,
        roomTypeId,
        ratePlanId,
        source: dates.source,
        clientMutationId: `f604-${crypto.randomUUID()}`,
      };
      if (selectedRoomIds.length > 1) body.roomIds = selectedRoomIds;
      else if (selectedRoomIds.length === 1) body.roomId = selectedRoomIds[0];

      const result = await apiPost('/reservations', body, {
        idempotencyKey: `f604-create-${crypto.randomUUID()}`,
      });
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const key = JSON.stringify(q.queryKey).toLowerCase();
          return key.includes('reservation') || key.includes('dashboard');
        },
      });
      navigate(`/app/reservations/${result.data.id}`);
    } catch (e) {
      setSubmitError(e instanceof ApiError ? e.message : e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const renderDatesStep = () => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Arrival Date"
          type="date"
          value={dates.arrivalDate}
          onChange={(e) => setDates((d) => ({ ...d, arrivalDate: e.target.value }))}
        />
        <Input
          label="Departure Date"
          type="date"
          value={dates.departureDate}
          onChange={(e) => setDates((d) => ({ ...d, departureDate: e.target.value }))}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Adults"
          type="number"
          min="1"
          value={dates.adults}
          onChange={(e) => setDates((d) => ({ ...d, adults: e.target.value }))}
        />
        <Input
          label="Children"
          type="number"
          min="0"
          value={dates.children}
          onChange={(e) => setDates((d) => ({ ...d, children: e.target.value }))}
        />
      </div>
      {mode === 'reservation' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">Source</label>
            <select
              value={dates.source}
              onChange={(e) => setDates((d) => ({ ...d, source: e.target.value }))}
              className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      {nights > 0 && (
        <div className="rounded-lg border border-accent/20 bg-accent/5 p-3">
          <p className="text-sm font-medium text-accent">
            <Calendar className="inline h-4 w-4 mr-1.5" />
            {nights} night{nights !== 1 ? 's' : ''} selected
          </p>
        </div>
      )}
    </div>
  );

  const renderRoomStep = () => {
    if (mode === 'group') {
      return (
        <div className="space-y-4">
          <Input
            label="Group / event name"
            placeholder="Conference 2027"
            value={group.name}
            onChange={(e) => setGroup((g) => ({ ...g, name: e.target.value }))}
          />
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">Block type</label>
            <select
              value={group.blockType}
              onChange={(e) => setGroup((g) => ({ ...g, blockType: e.target.value }))}
              className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="courtesy">Courtesy</option>
              <option value="negotiated">Negotiated</option>
              <option value="contract">Contract</option>
            </select>
          </div>
          {group.blocks.map((block, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-background p-4 sm:grid-cols-[1fr_120px_140px_auto]"
            >
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-text-primary">Room type</label>
                <select
                  value={block.roomTypeId}
                  onChange={(e) =>
                    setGroup((g) => ({
                      ...g,
                      blocks: g.blocks.map((b, i) =>
                        i === idx ? { ...b, roomTypeId: e.target.value } : b
                      ),
                    }))
                  }
                  className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Select room type</option>
                  {roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Rooms"
                type="number"
                min="1"
                value={String(block.roomsBlocked)}
                onChange={(e) =>
                  setGroup((g) => ({
                    ...g,
                    blocks: g.blocks.map((b, i) =>
                      i === idx ? { ...b, roomsBlocked: e.target.value } : b
                    ),
                  }))
                }
              />
              <Input
                label="Rate (optional)"
                type="number"
                min="0"
                step="0.01"
                value={block.rate}
                onChange={(e) =>
                  setGroup((g) => ({
                    ...g,
                    blocks: g.blocks.map((b, i) => (i === idx ? { ...b, rate: e.target.value } : b)),
                  }))
                }
              />
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={group.blocks.length === 1}
                  onClick={() =>
                    setGroup((g) => ({ ...g, blocks: g.blocks.filter((_, i) => i !== idx) }))
                  }
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setGroup((g) => ({
                ...g,
                blocks: [...g.blocks, { roomTypeId: '', roomsBlocked: 5, rate: '' }],
              }))
            }
          >
            Add block
          </Button>
          <p className="text-xs text-text-muted">
            A group block reserves capacity without individual reservations — pick up rooms from the
            group later.
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {roomTypesLoading ? (
          <p className="text-sm text-text-muted">Loading room types...</p>
        ) : roomTypes.length === 0 ? (
          <p className="text-sm text-text-muted">No room types found for this property.</p>
        ) : (
          <div className="space-y-3">
            {roomTypes.map((room) => (
              <label
                key={room.id}
                className={cn(
                  'flex cursor-pointer items-center gap-4 rounded-xl border p-4 transition-all',
                  roomTypeId === room.id
                    ? 'border-secondary bg-secondary/5 ring-1 ring-secondary'
                    : 'border-border bg-surface hover:bg-surface-elevated'
                )}
              >
                <input
                  type="radio"
                  name="roomType"
                  checked={roomTypeId === room.id}
                  onChange={() => {
                    setRoomTypeId(room.id);
                    setSelectedRoomIds([]);
                  }}
                  className="sr-only"
                />
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-secondary/10">
                  <BedDouble className="h-6 w-6 text-secondary" />
                </div>
                <div className="flex-1">
                  <h4 className="font-semibold text-text-primary">{room.name}</h4>
                  <p className="text-xs text-text-secondary mt-0.5">
                    Base occupancy {room.baseOccupancy} · Max {room.maxOccupancy}
                  </p>
                </div>
                {roomTypeId === room.id && <Check className="h-5 w-5 text-secondary" />}
              </label>
            ))}
          </div>
        )}

        {roomTypeId && (
          <div className="space-y-3 rounded-xl border border-border bg-background p-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-text-primary">Rate plan</label>
              <select
                value={ratePlanId}
                onChange={(e) => setRatePlanIdPick(e.target.value)}
                disabled={plansQuery.isLoading}
                className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {plans.length === 0 && <option value="">No active rate plans</option>}
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {quoteError && <p className="text-xs text-danger">{quoteError}</p>}
            {quoteLoading && <p className="text-xs text-text-muted">Pricing…</p>}
            {quote && (
              <div className="rounded-lg border border-secondary/20 bg-secondary/5 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
                    Server quote
                  </p>
                  <p className="text-lg font-bold text-text-primary">
                    {formatCurrency(quote.total)}
                  </p>
                </div>
                <div className="space-y-0.5">
                  {quote.nightly.map((n) => (
                    <div key={n.date} className="flex justify-between text-xs text-text-secondary">
                      <span>{n.date}</span>
                      <span>{formatCurrency(n.rate)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-muted">
                ROOMS — {selectedRoomIds.length > 1 ? `${selectedRoomIds.length} selected (multi-room)` : 'pick none to assign at check-in'}
              </p>
              {roomsOfType.length === 0 ? (
                <p className="text-xs text-text-muted">No vacant rooms of this type right now.</p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {roomsOfType.map((r) => (
                    <label
                      key={r.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition',
                        selectedRoomIds.includes(r.id)
                          ? 'border-secondary bg-secondary/10 text-text-primary'
                          : 'border-border bg-surface text-text-secondary hover:bg-surface-elevated'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={selectedRoomIds.includes(r.id)}
                        onChange={() => toggleRoom(r.id)}
                        className="h-4 w-4 rounded border-border"
                      />
                      Room {r.number}
                      <span className="ml-auto text-xs text-text-muted">Floor {r.floor ?? '—'}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderGuestStep = () => (
    <div className="space-y-4">
      {selectedGuestEffective && (
        <div className="flex items-center justify-between rounded-lg border border-secondary/30 bg-secondary/5 px-4 py-2.5">
          <span className="text-sm font-medium text-text-primary">
            {selectedGuestEffective.firstName} {selectedGuestEffective.lastName}
            <span className="ml-2 text-xs text-text-muted">{selectedGuestEffective.email}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedGuest(null);
              setPreselectedDismissed(true);
            }}
            className="text-xs text-text-muted hover:text-danger"
          >
            Remove
          </button>
        </div>
      )}

      {!selectedGuestEffective && (
        <>
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-text-primary">Find existing guest</label>
            <input
              value={guestSearch}
              onChange={(e) => {
                setGuestSearch(e.target.value);
                setSelectedGuest(null);
                setPreselectedDismissed(true);
              }}
              placeholder="Search by name..."
              className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          {guestResults.length > 0 && (
            <div className="max-h-44 overflow-y-auto rounded-lg border border-border bg-background">
              {guestResults.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setSelectedGuest(g);
                    setPreselectedDismissed(true);
                    setNewGuest({ firstName: '', lastName: '', email: '', phone: '' });
                  }}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-surface-elevated border-b border-border last:border-b-0"
                >
                  <span className="font-medium text-text-primary">
                    {g.firstName} {g.lastName}
                  </span>
                  <span className="text-xs text-text-muted">{g.email ?? g.phone ?? ''}</span>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-4 rounded-xl border border-border bg-background p-4">
            <p className="text-xs font-medium text-text-muted">OR CREATE A NEW GUEST</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="First Name"
                placeholder="John"
                value={newGuest.firstName}
                onChange={(e) => setNewGuest((g) => ({ ...g, firstName: e.target.value }))}
              />
              <Input
                label="Last Name"
                placeholder="Doe"
                value={newGuest.lastName}
                onChange={(e) => setNewGuest((g) => ({ ...g, lastName: e.target.value }))}
              />
              <Input
                label="Email"
                type="email"
                placeholder="john@email.com"
                value={newGuest.email}
                onChange={(e) => setNewGuest((g) => ({ ...g, email: e.target.value }))}
              />
              <Input
                label="Phone"
                type="tel"
                placeholder="+27 82 000 0000"
                value={newGuest.phone}
                onChange={(e) => setNewGuest((g) => ({ ...g, phone: e.target.value }))}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );

  const renderConfirmStep = () => {
    const guestLabel = selectedGuestEffective
      ? `${selectedGuestEffective.firstName} ${selectedGuestEffective.lastName}`
      : `${newGuest.firstName} ${newGuest.lastName}`.trim();
    if (mode === 'group') {
      return (
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="mb-3 flex items-center justify-between border-b border-border pb-3">
            <h3 className="font-semibold text-text-primary">Group block summary</h3>
            <Users className="h-4 w-4 text-text-muted" />
          </div>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-text-muted">Name</dt>
              <dd className="font-medium text-text-primary">{group.name || '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-text-muted">Dates</dt>
              <dd className="font-medium text-text-primary">
                {dates.arrivalDate} → {dates.departureDate} ({nights} nights)
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-text-muted">Blocks</dt>
              <dd className="font-medium text-text-primary">
                {group.blocks
                  .filter((b) => b.roomTypeId)
                  .map(
                    (b) =>
                      `${b.roomsBlocked}× ${
                        roomTypes.find((rt) => rt.id === b.roomTypeId)?.name ?? b.roomTypeId
                      }`
                  )
                  .join(', ') || '—'}
              </dd>
            </div>
          </dl>
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h3 className="font-semibold text-text-primary">Reservation summary</h3>
          <span className="rounded-full bg-secondary/10 px-3 py-1 text-xs font-medium text-secondary">
            {nights} night{nights !== 1 ? 's' : ''}
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Arrival</dt>
            <dd className="font-medium text-text-primary">{dates.arrivalDate || '—'}</dd>
          </div>
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Departure</dt>
            <dd className="font-medium text-text-primary">{dates.departureDate || '—'}</dd>
          </div>
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Room type</dt>
            <dd className="font-medium text-text-primary">{selectedRoomType?.name || '—'}</dd>
          </div>
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Rate plan</dt>
            <dd className="font-medium text-text-primary">
              {plans.find((p) => p.id === ratePlanId)?.name || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Rooms</dt>
            <dd className="font-medium text-text-primary">
              {selectedRoomIds.length === 0
                ? 'Assign at check-in'
                : selectedRoomIds.length === 1
                  ? `Room ${rooms.find((r) => r.id === selectedRoomIds[0])?.number ?? ''}`
                  : `${selectedRoomIds.length} rooms (multi-room)`}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted text-xs uppercase tracking-wider">Guest</dt>
            <dd className="font-medium text-text-primary">{guestLabel || '—'}</dd>
          </div>
        </dl>
        <div className="border-t border-border pt-3 flex items-center justify-between">
          <span className="text-sm text-text-secondary">Server quote total</span>
          <span className="text-2xl font-bold text-text-primary">
            {quote ? formatCurrency(quote.total) : '—'}
          </span>
        </div>
      </div>
    );
  };

  const renderStepContent = () => {
    switch (currentStep) {
      case 0:
        return renderDatesStep();
      case 1:
        return renderRoomStep();
      case 2:
        return mode === 'group' ? renderConfirmStep() : renderGuestStep();
      case 3:
        return renderConfirmStep();
      default:
        return null;
    }
  };

  const isLastStep = mode === 'group' ? currentStep === 2 : currentStep === STEPS.length - 1;
  const visibleSteps = mode === 'group' ? STEPS.slice(0, 3) : STEPS;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6">
        <button
          onClick={() => navigate('/app/reservations')}
          className="text-sm text-text-secondary hover:text-text-primary"
        >
          ← Back to Reservations
        </button>
        <div className="mt-2 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-text-primary">New Reservation</h1>
          <div className="inline-flex rounded-lg border border-border bg-surface p-1">
            {[
              { key: 'reservation', label: 'Reservation' },
              { key: 'group', label: 'Group block' },
            ].map((m) => (
              <button
                key={m.key}
                onClick={() => {
                  setMode(m.key);
                  setCurrentStep(0);
                  setSubmitError(null);
                }}
                className={cn(
                  'px-3 py-1 rounded-md text-sm font-medium transition',
                  mode === m.key
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-text-muted hover:text-text-primary'
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {propertiesLoading || scopeLoading ? (
        <p className="text-sm text-text-muted">Loading...</p>
      ) : !propertyId ? (
        <div className="rounded-xl border border-warning/20 bg-warning/5 p-6 text-center">
          <p className="text-sm font-medium text-text-primary">No property found</p>
          <p className="mt-1 text-xs text-text-muted">
            Create a property in Settings before taking reservations.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <div className="mb-8 flex items-center px-2">
            {visibleSteps.map((step, idx) => {
              const StepIcon = step.icon;
              const isActive = idx === currentStep;
              const isCompleted = idx < currentStep;
              const isLast = idx === visibleSteps.length - 1;
              return (
                <div key={step.label} className="flex flex-1 items-center">
                  <div className="flex flex-col items-center gap-1.5">
                    <div
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors',
                        isActive && 'border-secondary bg-secondary text-white',
                        isCompleted && 'border-secondary bg-secondary text-white',
                        !isActive && !isCompleted && 'border-border bg-surface text-text-muted'
                      )}
                    >
                      {isCompleted ? <Check className="h-4 w-4" /> : <StepIcon className="h-4 w-4" />}
                    </div>
                    <span
                      className={cn(
                        'text-[10px] font-medium',
                        isActive ? 'text-secondary' : 'text-text-muted'
                      )}
                    >
                      {step.label}
                    </span>
                  </div>
                  {!isLast && (
                    <div
                      className={cn(
                        'mx-1 h-0.5 flex-1 transition-colors',
                        isCompleted ? 'bg-secondary' : 'bg-border'
                      )}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {submitError && (
            <div className="mb-4 rounded-lg border border-danger/20 bg-danger/5 px-4 py-2.5">
              <p className="text-sm text-danger">{submitError}</p>
            </div>
          )}

          <div className="space-y-6">
            <div className="min-h-[280px]">{renderStepContent()}</div>

            <div className="flex items-center justify-between border-t border-border pt-4">
              <Button type="button" variant="ghost" onClick={prevStep} disabled={currentStep === 0}>
                <ChevronLeft className="mr-1 h-4 w-4" /> Back
              </Button>

              {!isLastStep ? (
                <Button
                  type="button"
                  onClick={() => {
                    if (!validateStep(currentStep)) {
                      setSubmitError(
                        currentStep === 1 && mode === 'reservation'
                          ? 'Pick a room type, rate plan and wait for the server quote.'
                          : 'Complete this step before continuing.'
                      );
                      return;
                    }
                    setSubmitError(null);
                    nextStep();
                  }}
                >
                  Next <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  isLoading={submitting}
                  disabled={mode === 'reservation' && !quote}
                  onClick={() => {
                    if (mode === 'group' ? !validateStep(2) : !validateStep(2)) {
                      setSubmitError('Complete this step before creating.');
                      return;
                    }
                    onSubmit();
                  }}
                >
                  <Rocket className="mr-1 h-4 w-4" />
                  {mode === 'group' ? 'Create group block' : 'Create reservation'}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
