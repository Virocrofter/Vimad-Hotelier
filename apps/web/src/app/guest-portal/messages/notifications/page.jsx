/* src/app/guest-portal/messages/notifications/page.jsx */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  CreditCard,
  MessageSquare,
  Sparkles,
  CalendarCheck,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Button } from '../../../../components/ui/button';
import { getGuestToken, guestPortalApi } from '../../../../hooks/guestPortalApi';

const CATEGORY_META = {
  support: { icon: MessageSquare, color: 'text-blue-500', bg: 'bg-blue-500/10' },
  chat: { icon: MessageSquare, color: 'text-secondary', bg: 'bg-secondary/10' },
  payment: { icon: CreditCard, color: 'text-emerald-500', bg: 'bg-emerald-500/10' },
  service: { icon: Sparkles, color: 'text-purple-500', bg: 'bg-purple-500/10' },
  booking: { icon: CalendarCheck, color: 'text-amber-500', bg: 'bg-amber-500/10' },
};

function timeAgo(iso) {
  if (!iso) return '';
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    const token = getGuestToken();
    if (!token) {
      setError('Sign in to see your notifications.');
      setLoading(false);
      return;
    }
    try {
      const data = await guestPortalApi.notifications(token);
      setNotifications(data?.notifications ?? []);
    } catch (e) {
      setError(e?.message ?? 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const openItem = async (n) => {
    if (!n.readAt) {
      setNotifications((prev) =>
        prev.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x))
      );
      guestPortalApi.markNotificationRead(getGuestToken(), n.id).catch(() => {});
    }
    if (n.actionUrl) navigate(n.actionUrl);
  };

  const markAllRead = async () => {
    setNotifications((prev) =>
      prev.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() }))
    );
    guestPortalApi.markAllNotificationsRead(getGuestToken()).catch(() => {});
  };

  const filtered = notifications.filter((n) => (filter === 'all' ? true : !n.readAt));
  const unreadCount = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate('/guest-portal/messages')}
          className="p-2 -ml-2 rounded-lg hover:bg-surface-elevated"
        >
          <ChevronLeft className="h-5 w-5 text-text-secondary" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-text-primary">Notifications</h1>
          <p className="text-sm text-text-secondary">{unreadCount} unread</p>
        </div>
        {unreadCount > 0 && (
          <Button size="sm" variant="outline" onClick={markAllRead}>
            <CheckCheck className="mr-1.5 h-4 w-4" /> Mark all read
          </Button>
        )}
      </div>

      <div className="flex gap-2">
        {['all', 'unread'].map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              'rounded-lg px-4 py-2 text-sm font-medium transition-colors',
              filter === f
                ? 'bg-secondary text-white'
                : 'border border-border bg-surface text-text-secondary hover:bg-surface-elevated'
            )}
          >
            {f === 'all' ? 'All' : 'Unread'}
          </button>
        ))}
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

      {!loading && !error && filtered.length === 0 && (
        <div className="text-center py-12 space-y-3">
          <Bell className="mx-auto h-10 w-10 text-text-muted" />
          <p className="text-sm text-text-muted">
            {filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          </p>
          <p className="text-xs text-text-muted">
            Updates about your stay appear here — ticket replies, payments and hotel announcements.
          </p>
        </div>
      )}

      {!loading && (
        <div className="space-y-2">
          {filtered.map((n) => {
            const meta = CATEGORY_META[n.category] ??
              CATEGORY_META[n.type] ?? {
                icon: Bell,
                color: 'text-text-muted',
                bg: 'bg-surface-elevated',
              };
            const Icon = meta.icon;
            return (
              <button
                key={n.id}
                onClick={() => openItem(n)}
                className={cn(
                  'w-full flex items-start gap-3 rounded-xl border p-4 text-left transition-colors',
                  n.readAt
                    ? 'border-border bg-surface hover:bg-surface-elevated'
                    : 'border-secondary/40 bg-secondary/5 hover:bg-secondary/10'
                )}
              >
                <div className={cn('shrink-0 rounded-full p-2', meta.bg)}>
                  <Icon className={cn('h-4 w-4', meta.color)} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={cn(
                        'text-sm truncate',
                        n.readAt ? 'text-text-secondary' : 'font-semibold text-text-primary'
                      )}
                    >
                      {n.title}
                    </p>
                    {!n.readAt && <span className="h-2 w-2 rounded-full bg-secondary shrink-0" />}
                  </div>
                  {n.message && (
                    <p className="text-xs text-text-muted mt-0.5 line-clamp-2">{n.message}</p>
                  )}
                  <p className="text-xs text-text-muted mt-1 flex items-center gap-1">
                    <Check className="h-3 w-3" /> {timeAgo(n.createdAt)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
