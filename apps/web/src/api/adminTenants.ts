// apps/web/src/api/adminTenants.ts
// Control-plane tenant directory client.
// GET /admin/tenants is the single source of truth; normalizeAdminTenant maps
// whatever the service returns onto the view model. If a column renders blank,
// tighten the candidate keys in pick() - one place, no JSX surgery.
import { getApiClient } from './client';

export interface AdminTenant {
  id: string;
  name: string;
  slug: string;
  plan: string;
  status: string;
  userCount: number | null;
  propertyCount: number | null;
  createdAt: string | null;
}

const client = getApiClient();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pick(raw: any, keys: string[]): any {
  for (const k of keys) {
    if (raw[k] !== undefined && raw[k] !== null && raw[k] !== '') return raw[k];
  }
  return undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeAdminTenant(raw: any): AdminTenant {
  // Exact getAdminTenants contract (2026-11-29 verified): no rooms/region/
  // last-active exist server-side - we do not render dead columns.
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? 'Unnamed'),
    slug: String(raw.slug ?? ''),
    plan: String(raw.plan ?? 'unknown'),
    status: String(raw.status ?? 'unknown'),
    userCount: typeof raw.userCount === 'number' ? raw.userCount : null,
    propertyCount: typeof raw.propertyCount === 'number' ? raw.propertyCount : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
  };
}

export async function listAdminTenants(): Promise<AdminTenant[]> {
  const res = (await client.get('/admin/tenants')) as
    { data?: unknown[]; tenants?: unknown[] } | unknown[];
  const rows = Array.isArray(res) ? res : (res?.data ?? res?.tenants ?? []);
  return (rows ?? []).map(normalizeAdminTenant);
}

/* Command Center strip: fleet MRR/movement/hotels/health + dunning position. */
export async function getFleetOpsDaily(): Promise<any> {
  return client.get('/admin/health/ops-daily');
}

/* Internal admin directory (control-plane identities, Phase 3b). */
export async function listInternalAdmins(): Promise<any> {
  return client.get('/admin/internal-admins');
}

export async function setInternalAdminActive(id: string, isActive: boolean): Promise<any> {
  return client.post('/admin/internal-admins/' + encodeURIComponent(id) + '/set-active', {
    isActive,
  });
}

/* Fleet webhook center (Phase 3, blueprint Pillar 5 Tab 2). */
export async function listFleetDeliveries(params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams(params).toString();
  return client.get('/admin/webhooks/deliveries' + (qs ? '?' + qs : ''));
}

export async function getFleetDelivery(id: string): Promise<any> {
  return client.get('/admin/webhooks/deliveries/' + encodeURIComponent(id));
}

export async function replayFleetDelivery(id: string): Promise<any> {
  return client.post('/admin/webhooks/deliveries/' + encodeURIComponent(id) + '/replay', {});
}

export async function getWebhookStats(): Promise<any> {
  return client.get('/admin/webhooks/stats');
}

/* Impersonation (Phase 3b bridge). */
export async function startImpersonation(
  tenantId: string,
  mode: string,
  ticket: string
): Promise<any> {
  return client.post('/admin/impersonation/start', { tenantId, mode, ticket });
}

export async function enterImpersonationSession(id: string): Promise<any> {
  return client.post('/admin/impersonation/' + encodeURIComponent(id) + '/enter', {});
}

/* Internal-admin 2FA (self-service). */
export async function beginInternalTotp(): Promise<any> {
  return client.post('/admin/internal-admins/me/totp/begin', {});
}

export async function confirmInternalTotp(code: string): Promise<any> {
  return client.post('/admin/internal-admins/me/totp/confirm', { code });
}

export async function disableInternalTotp(code: string): Promise<any> {
  return client.post('/admin/internal-admins/me/totp/disable', { code });
}

/* CRM / Durban funnel (Phase 3, blueprint Pillar 6). */
export async function listLeads(params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams(params).toString();
  return client.get('/admin/crm/leads' + (qs ? '?' + qs : ''));
}

export async function updateLead(id: string, patch: Record<string, unknown>): Promise<any> {
  return client.patch('/admin/crm/leads/' + encodeURIComponent(id), patch);
}

export async function convertLead(id: string): Promise<any> {
  return client.post('/admin/crm/leads/' + encodeURIComponent(id) + '/convert', {});
}

/* 5-gate cutover tracker (Phase 3, blueprint Pillar 4). */
export async function listCutovers(): Promise<any> {
  return client.get('/admin/cutover');
}

export async function setCutoverGate(
  tenantId: string,
  key: string,
  patch: Record<string, unknown>
): Promise<any> {
  return client.put(
    '/admin/cutover/' + encodeURIComponent(tenantId) + '/gates/' + encodeURIComponent(key),
    patch
  );
}

/* POPIA erasure & retention monitor (Phase 3, blueprint Pillar 7). */
export async function getPopiaOverview(): Promise<any> {
  return client.get('/admin/popia/overview');
}

export async function setRetentionHold(
  id: string,
  patch: { legalHold: boolean; holdReason?: string | null }
): Promise<any> {
  return client.put('/admin/popia/policies/' + encodeURIComponent(id) + '/hold', patch);
}

/* Command Center feeds (2026-11-29). */
export async function getAdminAlerts(): Promise<any> {
  return client.get('/admin/alerts');
}

export async function getAdminHealthMetrics(): Promise<any> {
  return client.get('/admin/health/metrics');
}

/* Tenant health scores (v2) for directory health-band column. */
export async function getTenantHealthScores(): Promise<any> {
  return client.get('/admin/health/tenants');
}

/* Audit chain integrity (PMS-grade append-only verification). */
export async function getAuditChainVerify(): Promise<any> {
  return client.get('/admin/audit-logs/verify');
}
