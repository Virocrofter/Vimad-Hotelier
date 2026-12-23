/* src/app/guest-portal/StayBanner.jsx — F7-02: hero on the stay-phase API.
 * Primary source is GET /v1/guest-portal/stay/:token (F7-01 phase block):
 * the server-derived phase drives the headline, and the server
 * primaryAction.label renders as-is. Offers stay on the banner endpoint
 * (spec §2d — composed, not dropped, no backend field added). Money formats
 * from balanceMinor via lib/money (never toFixed). Key material never lives
 * here — the digital_key CTA only navigates to /keys, which owns the fetch. */
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { getGuestToken, guestPortalApi } from '../../hooks/guestPortalApi';
import { formatMoneyMinor } from '../../lib/money';

const CTA_ROUTE = {
  start_checkin: '/guest-portal/check-in',
  digital_key: '/guest-portal/keys',
  express_checkout: '/guest-portal/check-out',
};

const STATE_TONE = {
  pre_arrival: 'border-info/40 bg-info/5',
  arrived_dirty: 'border-warning/40 bg-warning/5',
  in_house: 'border-accent/40 bg-accent/5',
  departure: 'border-border bg-background-secondary',
};

const TERMINAL_STATUS_LABEL = {
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function headlineFor(stay) {
  switch (stay.phase) {
    case 'pre_arrival':
      return `See you on ${stay.arrivalDate}`;
    case 'arrived_dirty':
      return 'Welcome — your room is being prepared';
    case 'in_house':
      return stay.roomNumber && stay.roomNumber !== 'Unassigned'
        ? `Room ${stay.roomNumber} is ready`
        : 'Your room is ready';
    case 'departure':
      return stay.balanceMinor > 0
        ? 'Time to go — settle your folio'
        : 'Time to go — thank you for staying with us';
    default:
      return 'Welcome';
  }
}

export default function StayBanner({ stay, offers: offersProp }) {
  const navigate = useNavigate();
  const token = getGuestToken();

  // Offers (spec §2d): banner endpoint is the only carrier. The caller may
  // inject offers (tests / future server merge); otherwise fetch them here.
  const offersQuery = useQuery({
    queryKey: ['guest-banner-offers', token],
    queryFn: () => guestPortalApi.banner(token).then((b) => b?.offers ?? []),
    enabled: offersProp === undefined && Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
  const offers = offersProp ?? offersQuery.data ?? [];

  if (!stay) {
    return (
      <div className="rounded-lg border border-border p-4 flex items-center gap-2 text-text-muted">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="text-sm">Preparing your stay…</span>
      </div>
    );
  }

  // D2: cancelled/no_show surface the raw status honestly — no phase CTA.
  const terminalLabel = TERMINAL_STATUS_LABEL[stay.status];
  if (terminalLabel) {
    return (
      <div className="rounded-lg border border-border bg-background-secondary p-5">
        <p className="text-lg font-semibold text-text-primary">{terminalLabel}</p>
        <p className="text-sm text-text-secondary mt-1">
          Reservation {stay.confirmationNumber}
          {stay.property?.phone ? ` · contact ${stay.property.phone}` : ''}
        </p>
      </div>
    );
  }

  const route = CTA_ROUTE[stay.primaryAction?.action];
  const clickable = Boolean(route);

  return (
    <div className={`rounded-lg border p-5 ${STATE_TONE[stay.phase] ?? 'border-border'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-text-primary">{headlineFor(stay)}</p>
          {stay.phase === 'departure' && stay.balanceMinor > 0 && (
            <p className="text-sm text-text-secondary mt-1">
              Outstanding balance: {formatMoneyMinor(stay.balanceMinor, stay.currency ?? 'ZAR')}
            </p>
          )}
        </div>
        <button
          onClick={() => clickable && navigate(route)}
          disabled={!clickable}
          className={`rounded-md px-4 py-2 text-sm font-medium ${
            clickable
              ? 'bg-primary text-primary-foreground hover:opacity-90'
              : 'bg-background-secondary text-text-muted cursor-default'
          }`}
        >
          {stay.primaryAction?.label ?? '—'}
        </button>
      </div>

      {offers.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {offers.map((o) => (
            <span
              key={o.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-3 py-1 text-xs text-text-secondary"
            >
              <Sparkles className="h-3 w-3 text-accent" />
              {o.name} · {formatMoneyMinor(Math.round(Number(o.price) * 100), stay.currency ?? 'ZAR')}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
