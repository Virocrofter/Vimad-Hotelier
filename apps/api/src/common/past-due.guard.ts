/* apps/api/src/common/past-due.guard.ts
 * Dunning enforcement (Phase 3, 2026-11-29): tenants flipped to 'past_due'
 * (dunning day-21) stay READ-ONLY-plus: viewing, exports, guest check-out and
 * PAYING the invoice all keep working; every other mutation on /v1 is
 * blocked with 402 until settled. Self-verifies the JWT (ordering vs
 * authMiddleware irrelevant), impersonation sessions bypass, tenant status
 * cached 60s. */
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { logger } from './logger.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOW = [
  /check-?out/i,
  /export/i,
  /invoice/i,
  /paystack|ozow|yoco|payment/i,
  /flags|feature-flags/i,
  /auth\//i,
  /public/i,
  /webhooks?\//i, // inbound provider callbacks (signature-verified upstream)
];

const cache = new Map<string, { at: number; status: string }>();
const TTL = 60_000;

export async function pastDueGuard(req: Request, res: Response, next: NextFunction) {
  try {
    if (SAFE_METHODS.has(req.method)) return next();
    if (ALLOW.some((re) => re.test(req.path))) return next();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return next(); // auth middleware 401s appropriately
    let payload: any;
    try {
      payload = jwt.verify(token, env.JWT_SECRET);
    } catch {
      return next(); // invalid/expired tokens are auth's problem
    }
    if (payload?.impersonatedBy) return next(); // founder support sessions bypass
    const tenantId: string | undefined = payload?.tenantId;
    if (!tenantId) return next();
    const hit = cache.get(tenantId);
    let status = hit && Date.now() - hit.at < TTL ? hit.status : '';
    if (!status) {
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT status FROM tenants WHERE id = $1 LIMIT 1`,
        tenantId
      )) as any[];
      status = rows[0]?.status ?? 'active';
      cache.set(tenantId, { at: Date.now(), status });
    }
    if (status !== 'past_due') return next();
    logger.warn({ tenantId, path: req.path }, 'past_due tenant blocked from mutation');
    res.status(402).json({
      error: 'Account in billing grace',
      code: 'PAST_DUE',
      message:
        'Your account is in read-only grace while an invoice is overdue. Viewing, exports and guest check-out remain available; new bookings are blocked until the invoice is settled.',
    });
    return;
  } catch (err) {
    next(err);
    return;
  }
}
