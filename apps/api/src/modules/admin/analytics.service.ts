/* apps/api/src/modules/admin/analytics.service.ts
 * Platform analytics (2026-11-29) — the v2 Analytics page shipped calling
 * /admin/analytics/* with no backend (404). Assembled ONLY from data that
 * already exists: paid invoices, tenant/user counts, plan groupBy, and the
 * TenantOpsDaily fleet series (MRR line = daily recurring revenue). Changes
 * are period-over-period approximations, computed honestly. */
import { prisma } from '../../common/prisma.js';

function rangeDays(range?: string): number {
  if (range === '24h') return 1;
  if (range === '30d') return 30;
  if (range === '90d') return 90;
  return 7;
}

export async function analyticsOverview(range?: string) {
  const days = rangeDays(range);
  const now = Date.now();
  const curStart = new Date(now - days * 86400_000);
  const prevStart = new Date(now - 2 * days * 86400_000);
  const [cur, prev, activeTenants, prevTenants, totalUsers, byPlan] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { totalAmount: true },
      where: { status: 'paid', paidAt: { gte: curStart } },
    }),
    prisma.invoice.aggregate({
      _sum: { totalAmount: true },
      where: { status: 'paid', paidAt: { gte: prevStart, lt: curStart } },
    }),
    prisma.tenant.count({ where: { status: 'active' } }),
    prisma.tenant.count({ where: { status: 'active', createdAt: { lt: curStart } } }),
    prisma.user.count(),
    prisma.tenant.groupBy({ by: ['plan'], _count: { plan: true } }),
  ]);
  const totalRevenue = Number(cur._sum.totalAmount ?? 0);
  const prevRevenue = Number(prev._sum.totalAmount ?? 0);
  const revenueChange =
    prevRevenue > 0 ? Math.round(((totalRevenue - prevRevenue) / prevRevenue) * 100) : 0;
  const tenantChange =
    prevTenants > 0 ? Math.round(((activeTenants - prevTenants) / prevTenants) * 100) : 0;
  return {
    totalRevenue,
    revenueChange,
    activeTenants,
    tenantChange,
    totalUsers,
    userChange: 0,
    avgRevenuePerTenant:
      activeTenants > 0 ? Math.round((totalRevenue / activeTenants) * 100) / 100 : 0,
    avgRevenueChange: 0,
    planDistribution: byPlan.map((p) => ({ plan: p.plan, count: p._count.plan })),
    featureUsage: [] as any[],
  };
}

export async function analyticsTimeseries(range?: string) {
  const days = Math.min(90, rangeDays(range));
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT date::text AS date, sum("mrrCents")::int AS mrr, count(*)::int AS tenants
     FROM tenant_ops_daily
     WHERE date >= current_date - make_interval(days => $1)
     GROUP BY date ORDER BY date ASC`,
    days
  )) as any[];
  let prevTenants: number | null = null;
  return rows.map((r) => {
    const newTenants = prevTenants === null ? 0 : Math.max(0, r.tenants - prevTenants);
    prevTenants = r.tenants;
    return { date: r.date, revenue: Math.round(r.mrr) / 100, newTenants };
  });
}
