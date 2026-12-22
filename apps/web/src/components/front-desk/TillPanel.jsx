/* apps/web/src/components/front-desk/TillPanel.jsx — F6-04
 * Cash-and-card panel for the CURRENT open till session: session status,
 * opening float, and today's folio tenders split cash vs card (server sums,
 * minor units). Read-only. */
import { useQuery } from '@tanstack/react-query';
import { formatCurrency } from '@/lib/utils';
import { frontDeskSummary } from '@/api/api-reservations';

export default function TillPanel({ propertyId }) {
  const query = useQuery({
    queryKey: ['till', 'front-desk-summary', propertyId],
    queryFn: () => frontDeskSummary(propertyId),
    enabled: Boolean(propertyId),
  });
  const data = query.data?.data;
  const session = data?.session ?? null;

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-text-primary">Till session</h2>
        <span
          className={
            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ' +
            (session
              ? 'bg-success/15 text-success'
              : 'bg-text-muted/15 text-text-muted')
          }
        >
          {session ? 'Open' : 'No open session'}
        </span>
      </div>
      {query.isLoading ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : !session ? (
        <p className="text-sm text-text-muted">
          No till session is open for this property. Open one from the till to track cash.
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-3 text-sm">
          <div>
            <p className="text-xs uppercase tracking-wide text-text-muted">Float</p>
            <p className="font-medium text-text-primary">
              {formatCurrency((session.openingFloatMinor ?? 0) / 100)}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-text-muted">Cash today</p>
            <p className="font-medium text-text-primary">
              {formatCurrency((data?.todayCashMinor ?? 0) / 100)}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-text-muted">Card today</p>
            <p className="font-medium text-text-primary">
              {formatCurrency((data?.todayCardMinor ?? 0) / 100)}
            </p>
          </div>
        </div>
      )}
      {session && (data?.paymentCount ?? 0) > 0 && (
        <p className="mt-2 text-xs text-text-muted">{data.paymentCount} payment(s) posted today</p>
      )}
    </div>
  );
}
