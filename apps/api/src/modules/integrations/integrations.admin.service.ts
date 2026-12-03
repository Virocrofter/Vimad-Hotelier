/* apps/api/src/modules/integrations/integrations.admin.service.ts — D2
 * marketplace backend: tenant-scoped integration installations over a lean
 * API catalog. Sync v1 records observability (lastSyncAt/Status); real
 * provider pings ride future per-provider adapters. */

export const INTEGRATION_CATALOG = [
  { key: 'slack', name: 'Slack', category: 'Communication', availability: 'connected' },
  {
    key: 'whatsapp-business',
    name: 'WhatsApp Business',
    category: 'Communication',
    availability: 'connected',
  },
  { key: 'xero', name: 'Xero', category: 'Accounting & Finance', availability: 'connected' },
  {
    key: 'sage-pastel',
    name: 'Sage Pastel',
    category: 'Accounting & Finance',
    availability: 'planned',
  },
  { key: 'paystack', name: 'Paystack', category: 'Payments', availability: 'connected' },
  { key: 'stripe', name: 'Stripe', category: 'Payments', availability: 'planned' },
  { key: 'google-ads', name: 'Google Ads', category: 'Marketing & CRM', availability: 'planned' },
  { key: 'mailchimp', name: 'Mailchimp', category: 'Marketing & CRM', availability: 'connected' },
  {
    key: 'channex',
    name: 'Channex',
    category: 'Distribution & Channels',
    availability: 'connected',
  },
  {
    key: 'booking-com',
    name: 'Booking.com',
    category: 'Distribution & Channels',
    availability: 'planned',
  },
  { key: 'expedia', name: 'Expedia', category: 'Distribution & Channels', availability: 'planned' },
  { key: 'netsuite', name: 'NetSuite', category: 'Data & Analytics', availability: 'planned' },
] as const;

import { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import {
  channexGetProperty,
  channexListRatePlans,
  channexListRoomTypes,
  type ChannexConfig,
} from '../../common/channex.js';

const toPublic = (row: {
  id: string;
  catalogKey: string;
  displayName: string | null;
  config: unknown;
  status: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  createdAt: Date;
}) => ({
  id: row.id,
  provider: row.catalogKey,
  displayName: row.displayName,
  config: row.config ?? {},
  status: row.status,
  lastSyncAt: row.lastSyncAt,
  lastSyncStatus: row.lastSyncStatus,
  lastSyncError: row.lastSyncError,
  createdAt: row.createdAt,
});

export async function listProviders(tenantId: string) {
  const installs = await prisma.integrationInstallation.findMany({ where: { tenantId } });
  const byKey = new Map(installs.map((i) => [i.catalogKey, i]));
  return INTEGRATION_CATALOG.map((c) => ({
    ...c,
    connected: byKey.get(c.key)?.status === 'connected' ? toPublic(byKey.get(c.key)!) : null,
  }));
}

export async function listConnected(tenantId: string) {
  const rows = await prisma.integrationInstallation.findMany({
    where: { tenantId, status: 'connected' },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toPublic);
}

export async function stats(tenantId: string) {
  const [connected, total] = await Promise.all([
    prisma.integrationInstallation.count({ where: { tenantId, status: 'connected' } }),
    prisma.integrationInstallation.count({ where: { tenantId } }),
  ]);
  return { connected, total, available: INTEGRATION_CATALOG.length };
}

export async function connect(
  tenantId: string,
  actorId: string,
  input: {
    provider: string;
    credentials?: Record<string, unknown>;
    config?: Record<string, unknown>;
  }
) {
  const catalogEntry = INTEGRATION_CATALOG.find((c) => c.key === input.provider);
  if (!catalogEntry) throw new AppError(404, 'Unknown integration provider', 'NOT_FOUND');
  const existing = await prisma.integrationInstallation.findFirst({
    where: { tenantId, catalogKey: input.provider },
  });
  const data = {
    credentials: (input.credentials ?? undefined) as object | undefined,
    config: (input.config ?? undefined) as object | undefined,
    status: 'connected',
    lastSyncAt: new Date(),
    lastSyncStatus: 'ok',
    lastSyncError: null,
  };
  const row = existing
    ? await prisma.integrationInstallation.update({ where: { id: existing.id }, data })
    : await prisma.integrationInstallation.create({
        data: {
          tenantId,
          catalogKey: input.provider,
          displayName: catalogEntry.name,
          connectedById: actorId,
          ...data,
        },
      });
  return toPublic(row);
}

export async function disconnect(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: { status: 'disconnected', lastSyncError: null },
  });
  return toPublic(updated);
}

/* Channex adapter: pull the key/property off the installation row. */
function channexConfigOf(row: { credentials: unknown; config: unknown }): ChannexConfig {
  const creds = (row.credentials ?? {}) as Record<string, unknown>;
  const conf = (row.config ?? {}) as Record<string, unknown>;
  const apiKey = typeof creds.apiKey === 'string' ? creds.apiKey : '';
  const propertyId = typeof conf.propertyId === 'string' ? conf.propertyId : '';
  if (!apiKey || !propertyId) {
    throw new AppError(
      409,
      'Channex needs credentials.apiKey and config.propertyId',
      'NOT_CONFIGURED'
    );
  }
  return {
    apiKey,
    propertyId,
    ...(typeof conf.baseUrl === 'string' ? { baseUrl: conf.baseUrl } : {}),
  };
}

export async function sync(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey === 'channex' && row.status === 'connected') {
    // Mapping reconciliation: what Channex knows vs what this tenant has.
    // ARI pushes land in the next slice once inventory internals are wired.
    try {
      const cfg = channexConfigOf(row);
      const property = await channexGetProperty(cfg);
      const [cxTypes, cxPlans] = await Promise.all([
        channexListRoomTypes(cfg),
        channexListRatePlans(cfg),
      ]);
      const ourTypes = await prisma.roomType.count({ where: { tenantId } });
      const error =
        cxTypes.length === 0
          ? `Connected to "${property.name ?? property.id}" but no room types exist there yet — create room types (and rate plans) in Channex, then set mappings`
          : null;
      const updated = await prisma.integrationInstallation.update({
        where: { id },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: 'ok',
          lastSyncError: error,
        },
      });
      return {
        ...toPublic(updated),
        reconciliation: {
          channexRoomTypes: cxTypes.length,
          channexRatePlans: cxPlans.length,
          vimadRoomTypes: ourTypes,
        },
      };
    } catch (e) {
      const updated = await prisma.integrationInstallation.update({
        where: { id },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: 'failed',
          lastSyncError: e instanceof Error ? e.message : String(e),
        },
      });
      return toPublic(updated);
    }
  }
  // v1 for other providers: record the sync attempt observably.
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: row.status === 'connected' ? 'ok' : 'unavailable',
      lastSyncError: null,
    },
  });
  return toPublic(updated);
}

export async function test(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  if (row.catalogKey === 'channex') {
    // First real provider ping: the property must be readable with this key.
    let status = 'ok';
    let error: string | null = null;
    try {
      await channexGetProperty(channexConfigOf(row));
    } catch (e) {
      status = 'failed';
      error = e instanceof Error ? e.message : String(e);
    }
    const updated = await prisma.integrationInstallation.update({
      where: { id },
      data: { lastSyncAt: new Date(), lastSyncStatus: status, lastSyncError: error },
    });
    return toPublic(updated);
  }
  const hasAnyConfig = Boolean(row.credentials) || Boolean(row.config);
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      lastSyncAt: new Date(),
      lastSyncStatus: hasAnyConfig ? 'ok' : 'unverified',
      lastSyncError: hasAnyConfig ? null : 'No credentials or config on file',
    },
  });
  return toPublic(updated);
}

export async function updateConfig(
  tenantId: string,
  id: string,
  patch: { config?: Record<string, unknown> }
) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: { config: (patch.config ?? undefined) as object | undefined },
  });
  return toPublic(updated);
}

/* Rotate: invalidate stored credentials and mark the connection unverified.
 * Re-entry happens through the normal Connect flow (which overwrites). */
export async function rotateCredentials(tenantId: string, id: string) {
  const row = await prisma.integrationInstallation.findFirst({ where: { id, tenantId } });
  if (!row) throw new AppError(404, 'Integration not found', 'NOT_FOUND');
  const updated = await prisma.integrationInstallation.update({
    where: { id },
    data: {
      credentials: Prisma.DbNull, // Json null (undefined would be a no-op)
      lastSyncStatus: 'unverified',
      lastSyncError: 'Credentials rotated — re-enter via Connect',
    },
  });
  return { ...toPublic(updated), rotated: true };
}
