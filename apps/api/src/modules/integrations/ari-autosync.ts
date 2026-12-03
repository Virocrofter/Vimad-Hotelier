/* ARI autosync: when availability-affecting rows change, debounce-push ARI
 * to the tenant's connected Channex installation. Wired as a Prisma query
 * extension in common/prisma.ts — one hook point, no call-site edits.
 * Fire-and-forget: scheduling or push failures never break the request path. */
import { logger } from '../../common/logger.js';
import type { PrismaClient } from '@prisma/client';

const timers = new Map<string, NodeJS.Timeout>();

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

const WATCHED = [
  'reservation',
  'reservationStay',
  'room',
  'inventoryAllocation',
  'inventoryRestriction',
  'inventoryOverbooking',
] as const;

type AllOps = {
  operation: string;
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
};

function tenantIdFrom(operation: string, args: unknown, result: unknown): string | undefined {
  if (!MUTATIONS.has(operation)) return undefined;
  const r = result as { tenantId?: unknown } | undefined;
  if (typeof r?.tenantId === 'string' && r.tenantId) return r.tenantId;
  const a = (args ?? {}) as { where?: { tenantId?: unknown }; data?: { tenantId?: unknown } };
  const t = a?.where?.tenantId ?? a?.data?.tenantId;
  return typeof t === 'string' && t ? t : undefined;
}

/* Wraps the base client with the autosync hook. $on/$use stay on the base
 * client (Prisma 5 drops them on extended clients), so prisma.ts attaches
 * logging to the base and exports the wrapped one. */
export function withAriAutosync(client: PrismaClient): PrismaClient {
  const query: Record<string, { $allOperations: (o: AllOps) => Promise<unknown> }> = {};
  for (const model of WATCHED) {
    query[model] = {
      async $allOperations({ operation, args, query: run }: AllOps) {
        const result = await run(args);
        const tenantId = tenantIdFrom(operation, args, result);
        if (tenantId) scheduleAriPush(tenantId);
        return result;
      },
    };
  }
  return (client as unknown as { $extends: (ext: unknown) => PrismaClient }).$extends({ query });
}
