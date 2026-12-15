/* src/app/guest-portal/reviews/history/page.jsx */
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Star, MessageSquare, Loader2, AlertTriangle } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { ReviewCard } from '../components';
import { getGuestToken, guestPortalApi } from '../../../../hooks/guestPortalApi';

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/* Map the API review onto the shape ReviewCard renders. */
function toCard(r, propertyName) {
  return {
    id: r.id,
    author: 'You',
    rating: r.rating ?? 0,
    date: fmtDate(r.createdAt),
    property: propertyName ?? r.propertyName ?? '',
    stayDate: r.stayDate ?? '',
    comment: r.comment ?? r.body ?? '',
    verified: true,
    categories: r.categories ?? null,
    photos: r.photos ?? [],
    helpfulCount: r.helpfulCount ?? 0,
    status: r.status ?? r.moderationStatus ?? 'submitted',
  };
}

const STATUS_LABELS = {
  published: 'Published',
  pending: 'Awaiting moderation',
  approved: 'Published',
  rejected: 'Not published',
  submitted: 'Submitted',
};

export default function ReviewHistoryPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [propertyName, setPropertyName] = useState('');

  useEffect(() => {
    const token = getGuestToken();
    if (!token) {
      Promise.resolve().then(() => {
        setError('Sign in to see your review.');
        setLoading(false);
      });
      return;
    }
    (async () => {
      try {
        const stay = await guestPortalApi.stay(token).catch(() => null);
        setPropertyName(stay?.propertyName ?? '');
        const data = await guestPortalApi.myReview(token);
        const mine = data?.review ?? data ?? null;
        setReview(mine && (mine.rating ?? mine.comment) ? mine : null);
      } catch (e) {
        setError(e?.message ?? 'Could not load your review.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate('/guest-portal')}
          className="p-2 -ml-2 rounded-lg hover:bg-surface-elevated"
        >
          <ChevronLeft className="h-5 w-5 text-text-secondary" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-text-primary">My Review</h1>
          <p className="text-sm text-text-secondary">
            {loading ? 'Loading…' : review ? '1 review submitted' : 'No review yet'}
          </p>
        </div>
      </div>

      {loading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-secondary" />
        </div>
      )}

      {!loading && error && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface p-4">
          <AlertTriangle className="h-4 w-4 text-text-muted mt-0.5" />
          <p className="text-sm text-text-secondary">{error}</p>
        </div>
      )}

      {!loading && !error && !review && (
        <div className="text-center py-12 space-y-4">
          <MessageSquare className="mx-auto h-10 w-10 text-text-muted" />
          <div>
            <p className="text-sm text-text-muted">
              You haven’t submitted a review for this stay yet.
            </p>
            <Button className="mt-4" onClick={() => navigate('/guest-portal/reviews')}>
              <Star className="mr-1.5 h-4 w-4" /> Leave a Review
            </Button>
          </div>
        </div>
      )}

      {!loading && review && (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-2">
            <p className="text-xs text-text-muted">
              Status:{' '}
              <span className="font-medium text-text-primary">
                {STATUS_LABELS[review.status] ?? review.status}
              </span>
            </p>
            <button
              onClick={() => navigate('/guest-portal/reviews')}
              className="text-xs text-secondary hover:underline"
            >
              Edit review
            </button>
          </div>
          <ReviewCard review={toCard(review, propertyName)} />
        </div>
      )}
    </div>
  );
}
