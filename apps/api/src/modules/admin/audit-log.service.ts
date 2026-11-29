/* apps/api/src/modules/admin/audit-log.service.ts
 * PMS-grade audit (Phase 3, 2026-11-29). Integrity verification runs the
 * migration's audit_verify_chain() IN the database (same engine that wrote
 * the hashes - no cross-language parity risk). Export streams filtered CSV.
 * Append-only and chaining are enforced by triggers - this file only reads. */
import { prisma } from '../../common/prisma.js';

/* Entity-based scope classification (ground-truthed 2026-11-29 from the
 * live audit_logs vocabulary): these entities are control-plane actions.
 * Everything else (reservation/guest_consent/task/room/inventory/exception/
 * folio_item/payment/night_audit/user) is hotel operations. */
export const CONTROL_PLANE_ENTITIES = [
  'contract',
  'plan',
  'plan_catalog',
  'saas_invoice',
  'impersonation_session',
  'internal_admin_user',
  'tenant',
  'announcement',
  'lead',
  'feature_flag',
  'webhook_dispatch',
  'demo_session',
  'backup_run',
] as const;

export function scopeCondition(scope?: string): string {
  if (scope === 'platform') {
    const list = CONTROL_PLANE_ENTITIES.map((e) => `'${e}'`).join(',');
    return `entity IN (${list})`;
  }
  if (scope === 'hotel') {
    const list = CONTROL_PLANE_ENTITIES.map((e) => `'${e}'`).join(',');
    return `entity NOT IN (${list})`;
  }
  return '';
}

export async function verifyAuditChain(): Promise<{
  verified: boolean;
  checked: number;
  total: number;
  controlPlane: number;
  brokenAt: string | null;
}> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT verified, checked, total, broken_id AS "brokenAt" FROM audit_verify_chain()`
  )) as any[];
  const r = rows[0] ?? { verified: true, checked: 0, total: 0, brokenAt: null };
  const cp = (await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM audit_logs WHERE ${scopeCondition('platform')}`
  )) as any[];
  return {
    verified: Boolean(r.verified),
    checked: r.checked,
    total: r.total,
    controlPlane: cp[0]?.n ?? 0,
    brokenAt: r.brokenAt,
  };
}

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return '"' + s.replace(/"/g, '""') + '"';
};

export async function exportAuditCsv(q: Record<string, string>): Promise<string> {
  const cond: string[] = [];
  const params: any[] = [];
  if (q.userId) {
    params.push(q.userId);
    cond.push(`"userId" = $${params.length}`);
  }
  if (q.category) {
    params.push(q.category);
    cond.push(`entity = $${params.length}`);
  }
  if (q.severity && q.severity !== 'all') {
    params.push(q.severity);
    cond.push(`metadata->>'severity' = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    const p = `$${params.length}`;
    cond.push(`(action ILIKE ${p} OR entity ILIKE ${p} OR "entityId" ILIKE ${p})`);
  }
  if (q.dateFrom) {
    params.push(new Date(q.dateFrom));
    cond.push(`"createdAt" >= $${params.length}`);
  }
  if (q.dateTo) {
    params.push(new Date(q.dateTo + 'T23:59:59.999Z'));
    cond.push(`"createdAt" <= $${params.length}`);
  }
  const scope = scopeCondition(String(q.scope ?? 'all'));
  if (scope) cond.push(scope);
  const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "createdAt"::text AS ts, action, entity, "entityId", "userId",
            "ipAddress", metadata::text AS metadata
     FROM audit_logs ${where} ORDER BY "createdAt" DESC LIMIT 10000`,
    ...params
  )) as any[];

  const head = ['timestamp', 'action', 'entity', 'entityId', 'userId', 'ipAddress', 'metadata'];
  const lines = rows.map((r) =>
    [r.ts, r.action, r.entity, r.entityId, r.userId, r.ipAddress, r.metadata].map(csvCell).join(',')
  );
  return head.map(csvCell).join(',') + '\n' + lines.join('\n') + '\n';
}
