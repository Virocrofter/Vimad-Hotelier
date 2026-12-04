/* apps/api/src/common/prisma.ts */
import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';
import { ariAutosyncMiddleware } from '../modules/integrations/ari-autosync.js';
import { env } from './env.js';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const logOptions =
  env.NODE_ENV === 'development' ? (['query', 'error', 'warn'] as const) : (['error'] as const);

const basePrisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: logOptions.map((level) => ({ emit: 'event', level })),
  });

// ARI autosync runs as $use middleware on the single client so it composes
// with the profiler's $use/$on (Prisma 5: $extends and $use/$on are mutually
// exclusive on one client - middleware keeps runtime boot working).
if (process.env.NODE_ENV !== 'test') basePrisma.$use(ariAutosyncMiddleware());
export const prisma = basePrisma;

// Attach query logging with request correlation
if (env.NODE_ENV === 'development') {
  basePrisma.$on('query' as never, (e: { query: string; params: string; duration: number }) => {
    logger.debug(
      {
        prisma: {
          query: e.query,
          params: e.params,
          durationMs: e.duration,
        },
      },
      'Prisma query executed'
    );
  });
}

basePrisma.$on('error' as never, (e: { message: string; code?: string }) => {
  // P2002 = unique-constraint races the app layer handles by design (task dedupe, upserts).
  if (e.code === 'P2002') {
    logger.debug(
      { prismaError: { message: e.message, code: e.code } },
      'Prisma error (handled race)'
    );
    return;
  }
  logger.error({ prismaError: { message: e.message, code: e.code } }, 'Prisma error');
});

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
