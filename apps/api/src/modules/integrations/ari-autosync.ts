/* ARI autosync: when availability-affecting rows change, debounce-push ARI
 * to the tenant's connected Channex installation. Implemented as Prisma $use
 * middleware so it composes with the profiler's $use/$on on the single
 * client — Prisma 5 extended clients support $extends but NOT $use/$on
 * (learned 2026-12-04: $extends broke the runtime boot path). Fire-and-forget:
 * scheduling or push failures never break the request path. */
import { logger } from '../../common/logger.js';

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function debounceMs(): number {
  const n = Number(process.env.ARI_AUTOSYNC_DEBOUNCE_MS ?? 30_000);
  return Number.isFinite(n) && n >= 0 ? n : 30_000;
}

export function scheduleAriPush(tenantId: string): void {
  if (!tenantId) return;
  const existing = timers.get(tenantId);
  if (existing) clearTimeout(existing);
  const t = setTimeout(() => {
    timers.delete(tenantId);
    void runPush(tenantId).catch(() => {});
  }, debounceMs());
  t.unref?.();
  timers.set(tenantId, t);
}

async function runPush(tenantId: string): Promise<void> {
  try {
    const { prisma } = await import('../../common/prisma.js');
    const install = await prisma.integrationInstallation.findFirst({
      where: { tenantId, catalogKey: 'channex', status: 'connected' },
    });
    if (!install) return;
    const { pushAri } = await import('./integrations.admin.service.js');
    const from = new Date().toISOString().split('T')[0];
    const to = new Date(Date.now() + 30 * 86_400_000).toISOString().split('T')[0];
    await pushAri(tenantId, { id: install.id, dateFrom: from, dateTo: to });
  } catch (err) {
    logger.warn({ err, tenantId }, 'ARI autosync push failed');
    try {
      const { prisma } = await import('../../common/prisma.js');
      await prisma.integrationInstallation.updateMany({
        where: { tenantId, catalogKey: 'channex' },
        data: {
          lastSyncStatus: 'error',
          lastSyncError: String((err as Error)?.message ?? err).slice(0, 500),
        },
      });
    } catch {
      // observability best-effort only
    }
  }
}

const MUTATIONS = new Set([
  'create',
  'update',
  'upsert',
  'delete',
  'createMany',
  'updateMany',
  'deleteMany',
]);

const WATCHED_MODELS = new Set([
  'Reservation',
  'ReservationStay',
  'Room',
  'InventoryAllocation',
  'InventoryRestriction',
  'InventoryOverbooking',
]);

function tenantIdFrom(action: string, args: unknown, result: unknown): string | undefined {
  if (!MUTATIONS.has(action)) return undefined;
  const r = result as { tenantId?: unknown } | undefined;
  if (typeof r?.tenantId === 'string' && r.tenantId) return r.tenantId;
  const a = (args ?? {}) as { where?: { tenantId?: unknown }; data?: { tenantId?: unknown } };
  const t = a?.where?.tenantId ?? a?.data?.tenantId;
  return typeof t === 'string' && t ? t : undefined;
}

/* $use middleware: watches the availability-affecting models and schedules a
 * debounced ARI push per tenant. */
export function ariAutosyncMiddleware(): (
  params: any,
  next: (p: any) => Promise<any>
) => Promise<any> {
  return async (params, next) => {
    const result = await next(params);
    if (typeof params?.model === 'string' && WATCHED_MODELS.has(params.model)) {
      const tenantId = tenantIdFrom(String(params.action), params.args, result);
      if (tenantId) scheduleAriPush(tenantId);
    }
    return result;
  };
}
