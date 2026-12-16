/* M05a — per-worker test database isolation.
 *
 * Vitest workers share one Postgres, so each suite's truncateAllTables wiped
 * other workers' rows (and parallel truncates deadlocked — 40P01, 2026-12-15).
 * Fix: every worker gets its own database (<base>_w<poolId>) and Redis logical
 * db, created + schema-pushed on first use. This file runs before any prisma
 * import (vitest applies config env, then setupFiles, then test modules), so
 * common/prisma.js picks up the rewritten DATABASE_URL at construction.
 *
 * Guard: unit-only runs (turbo test:unit — no ephemeral Postgres in that job)
 * skip provisioning entirely when the database is unreachable. Integration
 * suites still fail loudly via canConnectToDatabase when no DB exists.
 */
import { execSync } from 'node:child_process';

const poolId = process.env.VITEST_POOL_ID;

if (poolId) {
  const base = new URL(process.env.DATABASE_URL!);
  const workerDb = `${base.pathname.replace(/\//g, '')}_w${poolId}`;
  const adminUrl = new URL(base.toString());
  adminUrl.pathname = '/postgres'; // maintenance db for CREATE DATABASE
  base.pathname = `/${workerDb}`;

  const { PrismaClient } = await import('@prisma/client');
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  let reachable = true;
  try {
    await admin.$queryRaw`SELECT 1`;
  } catch {
    reachable = false;
  }

  if (!reachable) {
    // Unit-only run — nothing to provision; unit suites mock prisma entirely.
    console.log(`[per-worker-db] pool ${poolId}: database unreachable — unit-only run, skipping`);
  } else {
    process.env.DATABASE_URL = base.toString();

    // Redis logical db per worker — unconditional default so local and CI
    // behave identically: common/queue.ts falls back to redis://localhost:6379
    // (db 0, shared) when REDIS_URL is unset, which is how jobs leaked across
    // workers and got processed against the wrong database (p3 W1 theft).
    const redisBase = process.env.REDIS_URL || 'redis://localhost:6379';
    const redis = new URL(redisBase);
    redis.pathname = `/${poolId}`;
    process.env.REDIS_URL = redis.toString();

    try {
      await admin.$executeRawUnsafe(`CREATE DATABASE "${workerDb}"`);
    } catch {
      // already exists — fine, idempotent
    }

    execSync('npx prisma db push --skip-generate', { stdio: 'ignore' });

    // Schema alone is not enough: suites resolve permissions through the
    // global Owner role + RBAC matrix that only the seed creates. The marker
    // must be something ONLY the real seed creates — the RBAC self-heal also
    // makes an Owner role (partial perms), which poisoned the first marker.
    // FORCE_RESEED=1 re-applies an extended seed to already-provisioned DBs.
    const worker = new PrismaClient({ datasources: { db: { url: base.toString() } } });
    try {
      const demoOwner = await worker.user.findFirst({ where: { email: 'owner@demo.com' } });
      if (!demoOwner || process.env.FORCE_RESEED)
        execSync('npx prisma db seed', { stdio: 'ignore' });
    } finally {
      await worker.$disconnect();
    }
  }
  await admin.$disconnect();
}
