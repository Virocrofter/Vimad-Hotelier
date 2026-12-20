import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Money } from '../../../../components/patterns/Money';
import BusinessSnapshot from '../../../../components/patterns/BusinessSnapshot';
import { ActivityFeed, RecentReservations, RevenueChart } from '../components';
import CrmPulse from '../CrmPulse';
import { getPrimaryAction } from './models';
import type { DashboardRoleView } from '../../../../lib/roleView';
import type { DashboardBundle } from './types';

export function DashboardHeader({
  view,
  bundle,
}: {
  view: DashboardRoleView;
  bundle: DashboardBundle;
}) {
  const primary = getPrimaryAction(view, bundle);
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-text-primary">Today at {bundle.propertyName}</h1>
        <p className="mt-1 text-sm text-text-secondary">
          Business date {bundle.businessDate || 'loading'} ·{' '}
          {view === 'housekeeping' ? 'Rooms and tasks first' : 'One operational overview'}
        </p>
      </div>
      <Link
        to={primary.href}
        className="inline-flex min-h-[44px] items-center rounded-lg bg-secondary px-4 text-sm font-medium text-secondary-foreground"
      >
        {primary.label}
      </Link>
    </header>
  );
}

export function ActivitySection({ bundle }: { bundle: DashboardBundle }) {
  return (
    <section aria-label="Activity" className="rounded-xl border border-border bg-surface p-4">
      <h2 className="mb-3 text-base font-semibold text-text-primary">Recent activity</h2>
      <ActivityFeed items={bundle.activity ?? []} loading={bundle.loading?.stats} />
    </section>
  );
}

export function BusinessContent({
  bundle,
  includeCrm = false,
}: {
  bundle: DashboardBundle;
  includeCrm?: boolean;
}) {
  return (
    <>
      {bundle.permissions.folios || bundle.permissions.reports ? (
        <RevenueChart
          data={bundle.stats?.revenueByDay ?? []}
          currency={bundle.currency}
          loading={bundle.loading?.stats}
        />
      ) : null}
      {bundle.permissions.folios && (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: 'ADR', minor: Math.round((bundle.stats?.adr ?? 0) * 100) },
            { label: 'RevPAR', minor: Math.round((bundle.stats?.revpar ?? 0) * 100) },
            {
              label: 'Month-to-date revenue',
              minor: Math.round((bundle.stats?.monthToDateRevenue ?? 0) * 100),
            },
          ].map((metric) => (
            <Link
              key={metric.label}
              to="/app/reports"
              className="rounded-lg bg-surface-elevated p-3"
            >
              <p className="text-xs text-text-secondary">{metric.label}</p>
              <p className="tnum mt-1 text-sm font-semibold text-text-primary">
                <Money amountMinor={metric.minor} currency={bundle.currency} />
              </p>
            </Link>
          ))}
        </div>
      )}
      {bundle.permissions.reservations && (
        <RecentReservations
          reservations={bundle.stats?.recentReservations ?? []}
          currency={bundle.currency}
          loading={bundle.loading?.stats}
        />
      )}
      {includeCrm && bundle.permissions.crm ? <CrmPulse /> : null}
    </>
  );
}

export function SnapshotBox({ children, open = false }: { children: ReactNode; open?: boolean }) {
  return <BusinessSnapshot open={open}>{children}</BusinessSnapshot>;
}
