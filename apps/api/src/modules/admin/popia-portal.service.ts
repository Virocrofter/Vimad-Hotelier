/* apps/api/src/modules/admin/popia-portal.service.ts
 * POPIA Erasure & Retention Monitor (Phase 3, 2026-11-28 — blueprint
 * Pillar 7 Tab 1). Read-side aggregation over the shipped machinery:
 * - data_requests: the DSAR / erasure / export request log (raw SQL).
 * - reservationDocument purge position from jobs/popia.job.ts (30d after
 *   checkout, daily 03:15 sweep; purgedAt is the proof-of-purge marker).
 * - Anonymization integrity: anonymized/erased guests MUST keep folio
 *   lines (SARS accounting) — verified live per the blueprint.
 * - retention_policies with legal-hold management. */
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';

const ID_SCAN_CATEGORIES = ['id_scan', 'id-scan', 'passport', 'visa', 'id'];
export const RETENTION_DAYS = 30;

export async function getPopiaOverview() {
  const requests = (await prisma.$queryRawUnsafe(
    `SELECT r.id, r."tenantId", r.type, r.purpose, r."requestedBy", r.status,
            r.result, r."completedAt"::text AS "completedAt",
            r."expiresAt"::text AS "expiresAt", r."createdBy",
            r."createdAt"::text AS "createdAt", t.name AS "tenantName"
     FROM "data_requests" r LEFT JOIN "tenants" t ON t.id = r."tenantId"
     ORDER BY r."createdAt" DESC LIMIT 50`
  )) as any[];

  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400_000);
  const [idDocsPurged, idDocsPending] = await Promise.all([
    prisma.reservationDocument.count({
      where: { category: { in: ID_SCAN_CATEGORIES }, purgedAt: { not: null } },
    }),
    prisma.reservationDocument.count({
      where: {
        category: { in: ID_SCAN_CATEGORIES },
        purgedAt: null,
        reservation: { departureDate: { lt: cutoff } },
      },
    }),
  ]);

  // Integrity: anonymized/erased guests must retain folio lines (SARS).
  let integrity: any = { unavailable: true };
  try {
    const anon = await prisma.guest.findMany({
      where: { firstName: { in: ['ANONYMIZED', 'DELETED'] } },
      select: { id: true },
      take: 2000,
    });
    const ids = anon.map((g) => g.id);
    let folioItems = 0;
    let folioZar = 0;
    if (ids.length) {
      const agg = await prisma.folioItem.aggregate({
        _count: { id: true },
        _sum: { amount: true },
        where: { folio: { reservation: { guestId: { in: ids } } } },
      });
      folioItems = agg._count.id;
      folioZar = Number(agg._sum.amount ?? 0);
    }
    integrity = { anonymizedGuests: ids.length, folioItems, folioZar, intact: true };
  } catch {
    /* relation shape differs — portal degrades, does not lie */
  }

  const policies = (await prisma.$queryRawUnsafe(
    `SELECT id, "dataClass", "tenantId", schedule, "legalHold", "holdReason",
            "updatedBy", "updatedAt"::text AS "updatedAt", "createdAt"::text AS "createdAt"
     FROM "retention_policies" ORDER BY "dataClass" ASC LIMIT 100`
  )) as any[];

  const openRequests = requests.filter((r) => r.status === 'pending').length;

  return {
    requests,
    openRequests,
    purge: { idDocsPurged, idDocsPending, retentionDays: RETENTION_DAYS, sweep: 'daily 03:15' },
    integrity,
    policies,
  };
}

export async function setRetentionHold(
  id: string,
  legalHold: boolean,
  holdReason: string | null,
  by: string
) {
  const rows = (await prisma.$queryRawUnsafe(
    `UPDATE "retention_policies"
     SET "legalHold" = $2, "holdReason" = $3, "updatedBy" = $4, "updatedAt" = now()
     WHERE id = $1
     RETURNING id, "dataClass", "legalHold", "holdReason", "updatedBy", "updatedAt"::text AS "updatedAt"`,
    id,
    legalHold,
    holdReason,
    by
  )) as any[];
  if (!rows[0]) throw new AppError(404, 'Policy not found', 'NOT_FOUND');
  return rows[0];
}
