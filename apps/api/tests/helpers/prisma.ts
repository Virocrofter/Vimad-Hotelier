/* apps/api/tests/helpers/prisma.ts
 * Test database helpers for integration tests.
 *
 * Integration tests are skipped automatically when no database is reachable
 * (e.g. local dev without Postgres), so `npm test` always passes. CI provides
 * TEST_DATABASE_URL and runs them for real.
 */
import { execSync } from 'node:child_process';
import { prisma } from '../../src/common/prisma.js';

/** Returns true when the configured database accepts connections. */
export async function canConnectToDatabase(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

/**
 * Pushes the Prisma schema to the test database (idempotent — no migration
 * history required for ephemeral test DBs).
 */
export function pushTestSchema(): void {
  execSync('npx prisma db push --skip-generate', {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: 'inherit',
  });
}

/**
 * Truncates every table in the public schema EXCEPT the global RBAC matrix
 * (roles / permissions / role_permissions). The matrix is global (tenantId
 * null), expensive to rebuild, and must survive between suites so seeded
 * roles keep resolving — wiping it gave every non-owner user zero perms and
 * 403'd every requirePermission-guarded route (p55 venue tables et al).
 * role_assignments are NOT preserved: they reference users and cascade-empty
 * when users truncate; tests re-create their own assignments.
 */
export async function truncateAllTables(): Promise<void> {
  const tables = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  );
  const KEEP = new Set(['role', 'permission', 'rolepermission']);
  const targets = tables.filter((t) => !KEEP.has(t.tablename.toLowerCase().replace(/_/g, '')));
  if (targets.length === 0) return;
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${targets.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`
  );
  await ensureGlobalRbac();
}

/**
 * Self-heal the global RBAC skeleton after truncates. Fresh CI DBs (or a seed
 * step that silently under-delivers) would otherwise leave every non-owner
 * user with zero permissions and 403 every guarded route (p55/p57 et al).
 * Canonical matrix lives in prisma/seed.ts — this is a minimal test baseline.
 * Idempotent: no-ops when the global Owner role already exists.
 */
export async function ensureGlobalRbac(): Promise<void> {
  const existing = await prisma.role.findFirst({ where: { name: 'Owner', tenantId: null } });
  if (existing) {
    // Roles exist (seeded) — still reconcile Staff: environments that skip the
    // RBAC seed self-heal below, and the baseline must cover property reads
    // (p59 chain arrivals) as well as tickets (p55/p57).
    await reconcileStaffBaseline();
    return;
  }
  const wildcard = await prisma.permission.upsert({
    where: { resource_action: { resource: '*', action: '*' } },
    update: {},
    create: { resource: '*', action: '*', description: 'Wildcard', category: 'system' },
  });
  const owner = await prisma.role.create({
    data: {
      name: 'Owner',
      description: 'Property owner (test baseline)',
      type: 'system',
      isDefault: false,
      isLocked: true,
      tenantId: null,
    },
  });
  await prisma.rolePermission.create({ data: { roleId: owner.id, permissionId: wildcard.id } });
  const staff = await prisma.role.create({
    data: {
      name: 'Staff',
      description: 'Front of house (test baseline)',
      type: 'system',
      isDefault: true,
      isLocked: true,
      tenantId: null,
    },
  });
  const staffPerms = STAFF_BASELINE;
  for (const key of staffPerms) {
    const [resource, action] = key.split(':');
    const perm = await prisma.permission.upsert({
      where: { resource_action: { resource, action } },
      update: {},
      create: { resource, action, description: key, category: 'test-baseline' },
    });
    await prisma.rolePermission.create({ data: { roleId: staff.id, permissionId: perm.id } });
  }
}

const STAFF_BASELINE = [
  'property:read', // chains scope + shared arrivals (p59)
  'ticket:read',
  'ticket:update',
  'ticket:manage', // fnb tables create (p55)
  'task:read',
  'task:update',
  'housekeeping:read',
  'guest:read',
  'folio:read',
  'reservation:view',
];

/** Upsert the Staff baseline permission rows onto the global Staff role. */
async function reconcileStaffBaseline(): Promise<void> {
  const staff = await prisma.role.findFirst({ where: { name: 'Staff', tenantId: null } });
  if (!staff) return;
  for (const key of STAFF_BASELINE) {
    const [resource, action] = key.split(':');
    const perm = await prisma.permission.upsert({
      where: { resource_action: { resource, action } },
      update: {},
      create: { resource, action, description: key, category: 'test-baseline' },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: staff.id, permissionId: perm.id } },
      update: {},
      create: { roleId: staff.id, permissionId: perm.id },
    });
  }
}

/**
 * Grants a user wildcard permissions by wiring a '*:*' permission through a
 * tenant role + role assignment (mirrors what seedPermissionsAndRoles does
 * for admins, without needing the seed data).
 */
export async function grantAllPermissions(userId: string, tenantId: string): Promise<void> {
  const permission = await prisma.permission.upsert({
    where: { resource_action: { resource: '*', action: '*' } },
    update: {},
    create: { resource: '*', action: '*', description: 'Wildcard (test)', category: 'test' },
  });

  const role = await prisma.role.create({
    data: { name: 'test-admin', type: 'custom', tenantId },
  });

  await prisma.rolePermission.create({
    data: { roleId: role.id, permissionId: permission.id },
  });

  await prisma.roleAssignment.create({
    data: { userId, roleId: role.id, assignedBy: userId },
  });
}
