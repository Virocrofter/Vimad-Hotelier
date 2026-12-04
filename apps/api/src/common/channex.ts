/* apps/api/src/common/channex.ts — Channex channel manager client.
 * First real provider adapter behind the integrations marketplace.
 * Credentials live on the IntegrationInstallation row (credentials.apiKey);
 * config carries { propertyId, baseUrl? }. Staging vs production is just a
 * different baseUrl — point config.baseUrl at the staging API while testing.
 */
const DEFAULT_BASE = 'https://staging.channex.io/api/v1';

export interface ChannexConfig {
  apiKey: string;
  propertyId: string;
  baseUrl?: string;
}

function base(cfg: ChannexConfig): string {
  return (cfg.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
}

async function channexFetch<T>(cfg: ChannexConfig, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base(cfg)}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'user-api-key': cfg.apiKey,
      ...init?.headers,
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body === null || typeof body !== 'object') {
    const err = new Error(
      (body as any)?.error?.message ??
        (body as any)?.message ??
        `Channex request failed (${res.status})`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return body as T;
}

/* ── Connection test: property must exist and be readable with this key ── */
export async function channexGetProperty(
  cfg: ChannexConfig
): Promise<{ id: string; name?: string }> {
  const out = await channexFetch<{ data?: { id: string; attributes?: { name?: string } } }>(
    cfg,
    `/properties/${encodeURIComponent(cfg.propertyId)}`
  );
  const attrs = ((out.data as any)?.attributes ?? {}) as Record<string, unknown>;
  const id = (attrs.id as string) ?? (out.data as any)?.id;
  if (!id) throw new Error('Unexpected Channex response (check baseUrl)');
  // Channex names properties 'title'; fall back to 'name' for tolerance.
  return { id, name: (attrs.title as string) ?? (attrs.name as string) };
}

/* ── Mapping reconciliation: what Channex knows about this property ── */
export async function channexListRoomTypes(
  cfg: ChannexConfig
): Promise<{ id: string; name: string }[]> {
  const out = await channexFetch<{
    data?: { id: string; attributes?: { id?: string; name?: string; title?: string } }[];
  }>(cfg, `/room_types?filter[property_id]=${encodeURIComponent(cfg.propertyId)}`);
  return (out.data ?? []).map((r) => ({
    id: r.attributes?.id ?? r.id,
    name: r.attributes?.title ?? r.attributes?.name ?? r.id,
  }));
}

export async function channexListRatePlans(
  cfg: ChannexConfig
): Promise<{ id: string; name: string; roomTypeId?: string }[]> {
  const out = await channexFetch<{
    data?: {
      id: string;
      attributes?: { id?: string; name?: string; title?: string };
      relationships?: { room_type?: { data?: { id?: string } } };
    }[];
  }>(cfg, `/rate_plans?filter[property_id]=${encodeURIComponent(cfg.propertyId)}`);
  return (out.data ?? []).map((r) => ({
    id: r.attributes?.id ?? r.id,
    name: r.attributes?.title ?? r.attributes?.name ?? r.id,
    roomTypeId: (r as { relationships?: { room_type?: { data?: { id?: string } } } }).relationships
      ?.room_type?.data?.id,
  }));
}

/* ARI push. Channex expects availability and rates/restrictions as two
 * separate POST messages (per the Channex PMS guide):
 *   POST /availability  {values: [{property_id, room_type_id, date, availability}]}
 *   POST /restrictions  {values: [{rate_plan_id, date, rate, ...}]} — also carries
 *                         min-stay/stop-sell; rates require a Channex rate plan id.
 * Rate limits: 10 availability + 10 restrictions requests/min/property. */
export async function channexPushAri(
  cfg: ChannexConfig,
  updates: {
    roomTypeId: string;
    date: string;
    availability: number;
    rate?: number;
    ratePlanId?: string;
  }[]
): Promise<{ pushed: number }> {
  const availabilityValues = updates.map((u) => ({
    property_id: cfg.propertyId,
    room_type_id: u.roomTypeId,
    date: u.date,
    availability: u.availability,
  }));
  const out = await channexFetch<{ meta?: { total?: number } }>(cfg, '/availability', {
    method: 'POST',
    body: JSON.stringify({ values: availabilityValues }),
  });
  let pushed = out.meta?.total ?? availabilityValues.length;

  const rateValues = updates
    .filter((u) => u.rate !== undefined && u.ratePlanId)
    .map((u) => ({
      property_id: cfg.propertyId,
      rate_plan_id: u.ratePlanId as string,
      date: u.date,
      rate: u.rate as number,
    }));
  if (rateValues.length > 0) {
    const out2 = await channexFetch<{ meta?: { total?: number } }>(cfg, '/restrictions', {
      method: 'POST',
      body: JSON.stringify({ values: rateValues }),
    });
    pushed += out2.meta?.total ?? rateValues.length;
  }

  return { pushed };
}

export interface ChannexBooking {
  id: string;
  uniqueId: string;
  otaReservationCode?: string;
  otaName?: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  amount?: string;
  currency?: string;
  notes?: string | null;
  occupancy?: { adults?: number; children?: number; infants?: number };
  customer?: { name?: string; surname?: string; mail?: string; phone?: string };
  rooms?: { roomTypeId?: string; ratePlanId?: string; amount?: string }[];
}

/* Certified booking pull: the revisions feed (Channex docs forbid the
 * /bookings list for PMS integrations — feed + ack is mandatory for
 * certification). Revision attributes ARE the booking payload. Unacked
 * revisions are re-served after ~30 minutes, so ack only after the DB
 * write lands. */
export interface ChannexRevision {
  revisionId: string;
  bookingId: string;
  uniqueId: string;
  otaReservationCode?: string;
  otaName?: string;
  status: string;
  arrivalDate: string;
  departureDate: string;
  amount?: string;
  currency?: string;
  notes?: string | null;
  occupancy?: { adults?: number; children?: number; infants?: number };
  customer?: { name?: string; surname?: string; mail?: string; phone?: string };
  rooms?: { roomTypeId?: string; ratePlanId?: string; amount?: string }[];
}

export async function channexBookingFeed(
  cfg: ChannexConfig,
  opts?: { limit?: number }
): Promise<{ revisions: ChannexRevision[]; total: number }> {
  const limit = opts?.limit ?? 100;
  const out: ChannexRevision[] = [];
  let page = 1;
  let total = Number.POSITIVE_INFINITY;
  while (out.length < total) {
    const q = new URLSearchParams({
      'filter[property_id]': cfg.propertyId,
      limit: String(limit),
      page: String(page),
    });
    const res = await channexFetch<{
      meta?: { total?: number };
      data?: { id: string; attributes?: Record<string, unknown> }[];
    }>(cfg, `/booking_revisions/feed?${q.toString()}`);
    total = res.meta?.total ?? res.data?.length ?? 0;
    for (const r of res.data ?? []) {
      const a = (r.attributes ?? {}) as Record<string, unknown>;
      const roomsRaw = Array.isArray(a.rooms) ? (a.rooms as Record<string, unknown>[]) : [];
      out.push({
        revisionId: r.id,
        bookingId: String(a.booking_id ?? a.id ?? r.id),
        uniqueId: String(a.unique_id ?? a.ota_reservation_code ?? a.booking_id ?? r.id),
        otaReservationCode: a.ota_reservation_code as string | undefined,
        otaName: a.ota_name as string | undefined,
        status: String(a.status ?? 'new'),
        arrivalDate: String(a.arrival_date ?? ''),
        departureDate: String(a.departure_date ?? ''),
        amount: a.amount as string | undefined,
        currency: a.currency as string | undefined,
        notes: (a.notes as string | null | undefined) ?? null,
        occupancy: a.occupancy as ChannexRevision['occupancy'],
        customer: a.customer as ChannexRevision['customer'],
        rooms: roomsRaw.map((rm) => ({
          roomTypeId: rm.room_type_id as string | undefined,
          ratePlanId: rm.rate_plan_id as string | undefined,
          amount: rm.amount as string | undefined,
        })),
      });
    }
    if ((res.data ?? []).length < limit) break;
    page += 1;
    if (page > 100) break;
  }
  return { revisions: out, total: out.length };
}

/* Ack after the Vimad write lands; acked revisions leave the feed and their
 * guest PII is masked in later responses. */
export async function channexAckRevision(cfg: ChannexConfig, revisionId: string): Promise<void> {
  await channexFetch(cfg, `/booking_revisions/${encodeURIComponent(revisionId)}/ack`, {
    method: 'POST',
  });
}

/* Room type / rate plan creation — pushes an unmapped Vimad room type to
 * Channex so it can be distributed. Shapes verified from
 * openapi.channex.io (RoomTypes.RoomTypeCreate / RatePlans.RatePlanCreate). */
export interface ChannexRoomTypeInput {
  title: string;
  countOfRooms: number;
  occAdults: number;
  occChildren: number;
  occInfants: number;
}

export async function channexCreateRoomType(
  cfg: ChannexConfig,
  input: ChannexRoomTypeInput
): Promise<string> {
  const out = await channexFetch<{ data?: { id?: string } }>(cfg, '/room_types', {
    method: 'POST',
    body: JSON.stringify({
      room_type: {
        title: input.title,
        count_of_rooms: input.countOfRooms,
        occ_adults: input.occAdults,
        occ_children: input.occChildren,
        occ_infants: input.occInfants,
        property_id: cfg.propertyId,
      },
    }),
  });
  const id = out.data?.id;
  if (!id) throw new Error('Channex room type create returned no id');
  return id;
}

export async function channexCreateRatePlan(
  cfg: ChannexConfig,
  input: { title: string; roomTypeId: string; options: { occupancy: number; rate: number }[] }
): Promise<string> {
  const out = await channexFetch<{ data?: { id?: string } }>(cfg, '/rate_plans', {
    method: 'POST',
    body: JSON.stringify({
      rate_plan: {
        title: input.title,
        property_id: cfg.propertyId,
        room_type_id: input.roomTypeId,
        options: input.options.map((o) => ({
          occupancy: o.occupancy,
          rate: o.rate,
          is_primary: true,
        })),
      },
    }),
  });
  const id = out.data?.id;
  if (!id) throw new Error('Channex rate plan create returned no id');
  return id;
}
