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
): Promise<{ id: string; name: string }[]> {
  const out = await channexFetch<{
    data?: { id: string; attributes?: { id?: string; name?: string; title?: string } }[];
  }>(cfg, `/rate_plans?filter[property_id]=${encodeURIComponent(cfg.propertyId)}`);
  return (out.data ?? []).map((r) => ({
    id: r.attributes?.id ?? r.id,
    name: r.attributes?.title ?? r.attributes?.name ?? r.id,
  }));
}

/* ── ARI push (wired in the next slice once inventory internals are read) ── */
export async function channexPushAri(
  cfg: ChannexConfig,
  updates: { roomTypeId: string; date: string; availability: number; rate?: number }[]
): Promise<{ pushed: number }> {
  const out = await channexFetch<{ meta?: { total?: number } }>(cfg, '/ari', {
    method: 'PUT',
    body: JSON.stringify({ data: updates }),
  });
  return { pushed: out.meta?.total ?? updates.length };
}
