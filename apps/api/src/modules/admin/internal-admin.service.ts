/* apps/api/src/modules/admin/internal-admin.service.ts
 * InternalAdminUser + ImpersonationSession (Phase 3a, 2026-11-28).
 * Control-plane identities separate from hotel-staff accounts.
 * Bootstrap rule: while the table is EMPTY, the first env-allowed email
 * self-provisions as FOUNDER — the founder can never lock himself out.
 * Once the table holds any row, the table wins (env list stops granting).
 * TOTP enrolment + full audit-log integration land in Phase 3b. */
import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import { base32Encode, verifyTotp } from '../auth/auth.service.js';
import { prisma } from '../../common/prisma.js';
import { env } from '../../common/env.js';
import { AppError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';

export interface InternalAdmin {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
  totpEnabled: boolean;
  allowedIps: unknown;
  isActive: boolean;
  provisionedFromEnv: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export function platformAdminEmails(): string[] {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function envAllows(email: string): boolean {
  return platformAdminEmails().includes(email.toLowerCase());
}

function mapRow(r: any): InternalAdmin {
  return {
    ...r,
    totpEnabled: Boolean(r.totpEnabled),
    isActive: Boolean(r.isActive),
    provisionedFromEnv: Boolean(r.provisionedFromEnv),
  };
}

const SELECT_COLS = `id, email, "fullName", role, "totpEnabled", "allowedIps",
  "isActive", "provisionedFromEnv", "lastLoginAt"::text AS "lastLoginAt",
  "createdAt"::text AS "createdAt"`;

export async function getInternalAdminByEmail(email: string): Promise<InternalAdmin | null> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${SELECT_COLS} FROM "internal_admin_users" WHERE lower(email) = lower($1) LIMIT 1`,
    email
  )) as any[];
  return rows[0] ? mapRow(rows[0]) : null;
}

async function countInternalAdmins(): Promise<number> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM "internal_admin_users"`
  )) as any[];
  return rows[0]?.n ?? 0;
}

export async function provisionFounderFromEnv(email: string): Promise<InternalAdmin> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "internal_admin_users" (id, email, "fullName", role, "provisionedFromEnv")
     VALUES (gen_random_uuid()::text, $1, $1, 'FOUNDER', true)
     ON CONFLICT (lower(email)) DO NOTHING`,
    email.toLowerCase()
  );
  const row = await getInternalAdminByEmail(email);
  if (!row) throw new Error('failed to provision internal admin: ' + email);
  logger.info({ email: row.email }, 'internal admin self-provisioned (FOUNDER)');
  return row;
}

/* The access decision behind requireAdminRole. */
export async function resolveAdminAccess(email: string): Promise<InternalAdmin | null> {
  const existing = await getInternalAdminByEmail(email);
  if (existing) return existing.isActive ? existing : null;
  if (envAllows(email) && (await countInternalAdmins()) === 0) {
    return provisionFounderFromEnv(email);
  }
  return null;
}

export async function listInternalAdmins(): Promise<InternalAdmin[]> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${SELECT_COLS} FROM "internal_admin_users" ORDER BY "createdAt" ASC`
  )) as any[];
  return rows.map(mapRow);
}

export async function setInternalAdminActive(id: string, isActive: boolean): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE "internal_admin_users" SET "isActive" = $2 WHERE id = $1`,
    id,
    isActive
  );
}

/* ─── Impersonation sessions (blueprint guardrails: ticket#, 60-min TTL) ─── */

export interface ImpersonationSession {
  id: string;
  adminEmail: string;
  tenantId: string;
  mode: string;
  ticket: string;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  ipAddress: string | null;
}

const SESSION_TTL_MINUTES = 60;
const SESSION_COLS = `id, "adminEmail", "tenantId", mode, ticket,
  "startedAt"::text AS "startedAt", "expiresAt"::text AS "expiresAt",
  "endedAt"::text AS "endedAt", "ipAddress"`;

export async function startImpersonation(input: {
  adminEmail: string;
  tenantId: string;
  mode: 'READ_ONLY' | 'FULL_WRITE';
  ticket: string;
  ip: string | null;
}): Promise<ImpersonationSession> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: input.tenantId },
    select: { id: true },
  });
  if (!tenant) throw new Error('tenant not found: ' + input.tenantId);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MINUTES * 60_000);
  const rows = (await prisma.$queryRawUnsafe(
    `INSERT INTO "impersonation_sessions"
       (id, "adminEmail", "tenantId", mode, ticket, "startedAt", "expiresAt", "ipAddress")
     VALUES (gen_random_uuid()::text, $1, $2, $3, $4, now(), $5, $6)
     RETURNING ${SESSION_COLS}`,
    input.adminEmail.toLowerCase(),
    input.tenantId,
    input.mode,
    input.ticket,
    expiresAt,
    input.ip
  )) as any[];
  logger.warn(
    { admin: input.adminEmail, tenantId: input.tenantId, mode: input.mode, ticket: input.ticket },
    'impersonation started'
  );
  // Blueprint: impersonation is ALWAYS audited (append-only chain applies).
  try {
    const actor = await prisma.user.findFirst({
      where: { email: input.adminEmail },
      orderBy: { createdAt: 'asc' },
    });
    await prisma.auditLog.create({
      data: {
        action: 'impersonation.start',
        tenant: { connect: { id: input.tenantId } },
        entity: 'impersonation_session',
        entityId: rows[0].id,
        userId: actor?.id ?? null,
        ipAddress: input.ip,
        metadata: {
          admin: input.adminEmail,
          tenantId: input.tenantId,
          mode: input.mode,
          ticket: input.ticket,
        },
      },
    });
  } catch {
    /* audit failure never blocks the session */
  }
  return rows[0];
}

export async function endImpersonation(
  id: string,
  adminEmail: string,
  isFounder: boolean
): Promise<ImpersonationSession | null> {
  const rows = (await prisma.$queryRawUnsafe(
    `UPDATE "impersonation_sessions" SET "endedAt" = now()
     WHERE id = $1 AND "endedAt" IS NULL AND ($2 OR lower("adminEmail") = lower($3))
     RETURNING ${SESSION_COLS}`,
    id,
    isFounder,
    adminEmail
  )) as any[];
  if (rows[0]) {
    try {
      await prisma.auditLog.create({
        data: {
          action: 'impersonation.end',
          tenant: { connect: { id: rows[0].tenantId } },
          entity: 'impersonation_session',
          entityId: rows[0].id,
          metadata: { admin: adminEmail, isFounder },
        },
      });
    } catch {
      /* audit failure never blocks */
    }
  }
  return rows[0] ?? null;
}

export async function activeImpersonations(adminEmail?: string): Promise<ImpersonationSession[]> {
  return (await prisma.$queryRawUnsafe(
    `SELECT ${SESSION_COLS}
     FROM "impersonation_sessions"
     WHERE "endedAt" IS NULL AND "expiresAt" > now()
       ${adminEmail ? 'AND lower("adminEmail") = lower($1)' : ''}
     ORDER BY "startedAt" DESC LIMIT 100`,
    ...(adminEmail ? [adminEmail] : [])
  )) as any[];
}

/* Token exchange: a FOUNDER holding an active session swaps it for a
 * short-lived impersonation JWT scoped to the target tenant. Extra claims
 * (impersonatedBy/mode/ticket) ride along for audit + the UI banner; the
 * app scopes by tenantId claim. TTL = the session's remaining minutes. */
export async function enterImpersonation(id: string, adminEmail: string) {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT id, "tenantId", mode, ticket, "expiresAt"::text AS "expiresAt"
     FROM "impersonation_sessions"
     WHERE id = $1 AND lower("adminEmail") = lower($2)
       AND "endedAt" IS NULL AND "expiresAt" > now()
     LIMIT 1`,
    id,
    adminEmail
  )) as any[];
  const session = rows[0];
  if (!session) {
    throw new AppError(403, 'No active impersonation session for this id', 'FORBIDDEN');
  }
  const user = await prisma.user.findFirst({
    where: { email: adminEmail },
    orderBy: { createdAt: 'asc' },
  });
  if (!user) {
    throw new AppError(
      400,
      'No app user matches this admin email — log in once first',
      'BAD_REQUEST'
    );
  }
  const ttlSeconds = Math.max(
    60,
    Math.floor((new Date(session.expiresAt).getTime() - Date.now()) / 1000)
  );
  const token = jwt.sign(
    {
      userId: user.id,
      tenantId: session.tenantId,
      email: adminEmail,
      role: user.role ?? 'owner',
      impersonatedBy: adminEmail,
      impersonationMode: session.mode,
      ticket: session.ticket,
    },
    env.JWT_SECRET,
    { expiresIn: ttlSeconds }
  );
  logger.warn(
    { admin: adminEmail, tenantId: session.tenantId, mode: session.mode, ttlSeconds },
    'impersonation token issued'
  );
  return {
    token,
    sessionId: session.id,
    tenantId: session.tenantId,
    mode: session.mode,
    expiresAt: session.expiresAt,
  };
}

/* ─── Phase 3b: internal-admin TOTP (RFC 6238 via auth.service helpers) ─── */

export async function beginInternalTotp(email: string) {
  const admin = await getInternalAdminByEmail(email);
  if (!admin || !admin.isActive) throw new AppError(400, 'Unknown admin', 'BAD_REQUEST');
  const secret = base32Encode(randomBytes(20));
  await prisma.$executeRawUnsafe(
    `UPDATE "internal_admin_users" SET "totpPendingSecret" = $2 WHERE lower(email) = lower($1)`,
    email,
    secret
  );
  return {
    secret,
    otpauthUrl: `otpauth://totp/Vimad%20Admin:${encodeURIComponent(email)}?secret=${secret}&issuer=Vimad`,
  };
}

export async function confirmInternalTotp(email: string, code: string) {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "totpPendingSecret" FROM "internal_admin_users" WHERE lower(email) = lower($1) LIMIT 1`,
    email
  )) as any[];
  const pending = rows[0]?.totpPendingSecret;
  if (!pending) throw new AppError(400, 'Run 2FA setup first', 'VALIDATION_ERROR');
  if (!verifyTotp(pending, code)) throw new AppError(400, 'Invalid code', 'INVALID_CODE');
  await prisma.$executeRawUnsafe(
    `UPDATE "internal_admin_users"
     SET "totpSecret" = "totpPendingSecret", "totpEnabled" = true, "totpPendingSecret" = NULL
     WHERE lower(email) = lower($1)`,
    email
  );
  return { enabled: true };
}

export async function disableInternalTotp(email: string, code: string) {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "totpSecret", "totpEnabled" FROM "internal_admin_users" WHERE lower(email) = lower($1) LIMIT 1`,
    email
  )) as any[];
  const r = rows[0];
  if (!r?.totpEnabled || !r?.totpSecret) {
    throw new AppError(400, '2FA not enabled', 'VALIDATION_ERROR');
  }
  if (!verifyTotp(r.totpSecret, code)) throw new AppError(400, 'Invalid code', 'INVALID_CODE');
  await prisma.$executeRawUnsafe(
    `UPDATE "internal_admin_users"
     SET "totpSecret" = NULL, "totpEnabled" = false, "totpPendingSecret" = NULL
     WHERE lower(email) = lower($1)`,
    email
  );
  return { enabled: false };
}
