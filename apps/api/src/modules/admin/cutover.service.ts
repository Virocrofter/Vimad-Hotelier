/* apps/api/src/modules/admin/cutover.service.ts
 * 5-Gate Pilot & Cutover Tracker (Phase 3, 2026-11-28 — blueprint Pillar 4
 * Tab 1). Sign-off state in tenant_cutover (raw JSONB); gates 2 and 3 are
 * auto-verified against live tenant data at read time (same dimensions as
 * /v1/readiness, computed here with batched groupBys — no N+1, no
 * impersonation needed). */
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';

export const GATES = [
  {
    key: 'legal',
    label: 'Legal, SARS VAT & POPIA',
    hint: 'CIPC registration, SARS VAT number, POPIA Information Officer on file.',
  },
  {
    key: 'spaces_rates',
    label: 'Spaces, categories & rates',
    hint: 'Auto-verified: room types, rooms, and rate plans with base rates.',
  },
  {
    key: 'payments_live',
    label: 'Paystack live keys (R10 test)',
    hint: 'Auto-verified: payment rail configured and at least one recorded payment.',
  },
  {
    key: 'legacy_import',
    label: 'Legacy data imported',
    hint: 'NightsBridge / Semper / Excel import committed under a tracked batch.',
  },
  {
    key: 'channel_cutover',
    label: 'Channel parity & sign-off',
    hint: 'Channex ARI parity confirmed; GM signed the cutover sheet.',
  },
] as const;

type GateKey = (typeof GATES)[number]['key'];

const railConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY ?? process.env.PAYSTACK_SECRET);

async function countsFor(tenantIds: string[]) {
  const [props, rts, rms, rps, chs, pays] = await Promise.all([
    prisma.property.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
    prisma.roomType.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
    prisma.room.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
    prisma.ratePlan.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
    prisma.channelConnection.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
    prisma.payment.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds } },
      _count: { tenantId: true },
    }),
  ]);
  const m = (rows: { tenantId: string; _count: { tenantId: number } }[]) =>
    new Map(rows.map((r) => [r.tenantId, r._count.tenantId]));
  const P = m(props),
    T = m(rts),
    R = m(rms),
    RP = m(rps),
    C = m(chs),
    PAY = m(pays);
  return (tenantId: string) => ({
    properties: P.get(tenantId) ?? 0,
    roomTypes: T.get(tenantId) ?? 0,
    rooms: R.get(tenantId) ?? 0,
    ratePlans: RP.get(tenantId) ?? 0,
    channels: C.get(tenantId) ?? 0,
    payments: PAY.get(tenantId) ?? 0,
  });
}

interface TenantCounts {
  properties: number;
  roomTypes: number;
  rooms: number;
  ratePlans: number;
  channels: number;
  payments: number;
}

function liveDoneFor(key: GateKey, c: TenantCounts): boolean {
  if (key === 'spaces_rates') return c.roomTypes > 0 && c.rooms > 0 && c.ratePlans > 0;
  if (key === 'payments_live') return railConfigured && c.payments > 0;
  if (key === 'channel_cutover') return c.channels > 0;
  return false; // legal + legacy are sign-off-only
}

function mergeGates(stored: any[] | null) {
  const byKey = new Map((stored ?? []).map((g: any) => [g.key, g]));
  return GATES.map((g) => {
    const s: any = byKey.get(g.key) ?? {};
    return {
      key: g.key,
      label: g.label,
      hint: g.hint,
      status: s.status ?? 'pending',
      at: s.at ?? null,
      by: s.by ?? null,
      note: s.note ?? null,
    };
  });
}

export async function listCutovers() {
  const tenants = await prisma.tenant.findMany({
    select: { id: true, name: true, plan: true, status: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!tenants.length) return { items: [] };
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "tenantId", gates, "updatedAt"::text AS "updatedAt" FROM "tenant_cutover"`
  )) as any[];
  const storedByTenant = new Map(rows.map((r) => [r.tenantId, r]));
  const counts = await countsFor(tenants.map((t) => t.id));
  return {
    items: tenants.map((t) => {
      const c = counts(t.id);
      const stored = storedByTenant.get(t.id);
      const gates = mergeGates(stored?.gates).map((g) => ({
        ...g,
        liveDone: liveDoneFor(g.key as GateKey, c),
        liveCounts:
          g.key === 'spaces_rates' || g.key === 'payments_live' || g.key === 'channel_cutover'
            ? c
            : undefined,
      }));
      const passed = gates.filter((g) => g.status === 'pass' || g.status === 'skipped').length;
      return {
        tenantId: t.id,
        name: t.name,
        plan: t.plan,
        tenantStatus: t.status,
        gates,
        progressPct: Math.round((passed / GATES.length) * 100),
        updatedAt: stored?.updatedAt ?? null,
      };
    }),
    gateDefs: GATES,
  };
}

export async function setGate(
  tenantId: string,
  key: string,
  patch: { status: string; note?: string; by?: string }
) {
  if (!GATES.some((g) => g.key === key))
    throw new AppError(400, 'Unknown gate: ' + key, 'VALIDATION_ERROR');
  if (!['pending', 'pass', 'blocked', 'skipped'].includes(patch.status)) {
    throw new AppError(400, 'Unknown status: ' + patch.status, 'VALIDATION_ERROR');
  }
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw new AppError(404, 'Tenant not found', 'NOT_FOUND');

  const existing = (await prisma.$queryRawUnsafe(
    `SELECT gates FROM "tenant_cutover" WHERE "tenantId" = $1`,
    tenantId
  )) as any[];
  const arr: any[] = Array.isArray(existing[0]?.gates) ? [...(existing[0].gates as any[])] : [];
  const idx = arr.findIndex((g: any) => g.key === key);
  const entry = {
    key,
    status: patch.status,
    at: new Date().toISOString(),
    by: patch.by ?? null,
    note: patch.note ?? null,
  };
  if (idx >= 0) arr[idx] = entry;
  else arr.push(entry);

  await prisma.$executeRawUnsafe(
    `INSERT INTO "tenant_cutover" ("tenantId", gates, "updatedAt")
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT ("tenantId") DO UPDATE SET gates = $2::jsonb, "updatedAt" = now()`,
    tenantId,
    JSON.stringify(arr)
  );
  return { ok: true, gate: entry };
}
