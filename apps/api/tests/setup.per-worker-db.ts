/* M05a — per-worker test database isolation.
 *
 * Vitest workers share one Postgres, so each suite's truncateAllTables wiped
 * other workers' rows (and parallel truncates deadlocked — 40P01, 2026-12-15).
 * Fix: every worker gets its own database (<base>_w<poolId>) and Redis logical
 * db, created + schema-pushed on first use. This file runs before any prisma
 * import (vitest applies config env, then setupFiles, then test modules), so
 * common/prisma.js picks up the rewritten DATABASE_URL at construction.
 */
import { execSync } from 'node:child_process';

const poolId = process.env.VITEST_POOL_ID;

if (poolId) {
  const base = new URL(process.env.DATABASE_URL!);
  const workerDb = `${base.pathname.replace(/\//g, '')}_w${poolId}`;
  const adminUrl = new URL(base.toString());
  adminUrl.pathname = '/postgres'; // maintenance db for CREATE DATABASE
  base.pathname = `/${workerDb}`;
  process.env.DATABASE_URL = base.toString();

  // Redis logical db per worker (queues/pubsub cannot cross-talk).
  if (process.env.REDIS_URL?.startsWith('redis')) {
    const redis = new URL(process.env.REDIS_URL);
    redis.pathname = `/${poolId}`;
    process.env.REDIS_URL = redis.toString();
  }

  const { PrismaClient } = await import('@prisma/client');
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${workerDb}"`);
  } catch {
    // already exists — fine, idempotent
  } finally {
    await admin.$disconnect();
  }

  execSync('npx prisma db push --skip-generate', { stdio: 'ignore' });
}
