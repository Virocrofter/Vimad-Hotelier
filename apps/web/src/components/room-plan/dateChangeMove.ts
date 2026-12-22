/* apps/web/src/components/room-plan/dateChangeMove.ts — F6-03 C-007.
 * Date edits move through the F6-02 server quote (red-first: dateChangeMove.test.ts).
 * QUOTE_STALE retries the commit exactly once with error.details.freshQuote;
 * any other error rethrows. The client never computes move totals. */
import {
  commitReservationDateChange,
  quoteReservationDateChange,
} from '../../api/api-reservations';

type QuoteFn = typeof quoteReservationDateChange;
type CommitFn = typeof commitReservationDateChange;

interface ErrorLike {
  code?: string;
  details?: { freshQuote?: { quoteId: string; version: number } };
}

function extractStale(err: unknown): { quoteId: string; version: number } | null {
  const e = err as ErrorLike | null;
  if (e?.code === 'QUOTE_STALE' && e?.details?.freshQuote) return e.details.freshQuote;
  return null;
}

export async function quoteCommitDateChange(
  reservationId: string,
  dates: { arrivalDate: string; departureDate: string },
  quoteFn: QuoteFn = quoteReservationDateChange,
  commitFn: CommitFn = commitReservationDateChange
): Promise<unknown> {
  const quote = await quoteFn(reservationId, dates);
  try {
    return await commitFn(reservationId, { quoteId: quote.quoteId, version: quote.version });
  } catch (err) {
    const fresh = extractStale(err);
    if (!fresh) throw err;
    return commitFn(reservationId, { quoteId: fresh.quoteId, version: fresh.version });
  }
}
