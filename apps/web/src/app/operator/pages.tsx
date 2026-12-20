import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

function ShellPanel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface p-6 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
        Operator shell · Round 10A pending
      </p>
      <h1 className="mt-2 text-2xl font-semibold text-text-primary">{title}</h1>
      <p className="mt-2 max-w-2xl text-sm text-text-secondary">{description}</p>
      {children}
    </section>
  );
}

function Placeholder({ title, area }: { title: string; area: string }) {
  return (
    <ShellPanel
      title={title}
      description={`${area} arrives with the full Round 10A operator build. This shell provides access boundaries and navigation only; it does not perform quotes, holds, bookings, uploads or payments.`}
    >
      <Link
        to="/operator"
        className="mt-5 inline-flex min-h-[44px] items-center text-sm font-medium text-secondary underline"
      >
        Back to Availability
      </Link>
    </ShellPanel>
  );
}

export function AvailabilityPage() {
  return (
    <ShellPanel
      title="Availability"
      description="Contract-rate availability, allotments and option holds are Round 10A scope. No inventory is quoted or reserved from this shell preview."
    />
  );
}

export function QuotePage() {
  return <Placeholder title="New quote" area="Server-priced contract quotes" />;
}
export function OptionsPage() {
  return <Placeholder title="My options" area="Provisional option holds" />;
}
export function BookingsPage() {
  return <Placeholder title="Bookings" area="Operator booking management" />;
}
export function RoomingListsPage() {
  return <Placeholder title="Rooming lists" area="Rooming-list preview and upload" />;
}
export function StatementsPage() {
  return <Placeholder title="Statements" area="Statements and payment settlement" />;
}
export function DocumentsPage() {
  return <Placeholder title="Documents" area="Contracts, vouchers and pro-forma documents" />;
}
export function UsersPage() {
  return <Placeholder title="Users" area="Operator user invitations and roles" />;
}
export function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <Placeholder
      title={`Booking ${id || 'detail'}`}
      area="Booking detail, amendments and vouchers"
    />
  );
}
