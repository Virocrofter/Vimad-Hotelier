/* src/app/guest-portal/support/tickets/page.tsx */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Ticket, Plus, Search, Send, X, Loader2 } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Button } from '../../../../components/ui/button';
import { TicketCard, TicketDetail } from '../components';
import { ticketStatusMeta } from '../data';
import { getGuestToken } from '../../../../hooks/guestPortalApi';
import { guestSupportApi } from '../../../../hooks/guestSupportApi';

const CATEGORY_LABELS: Record<string, string> = {
  general: 'General',
  billing: 'Billing',
  housekeeping: 'Housekeeping',
  maintenance: 'Maintenance',
  technology: 'Technology',
  room_service: 'Room Service',
  concierge: 'Concierge',
};

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/* Map API tickets onto the shape the shared components already render. */
function toCard(t: any) {
  return {
    id: t.number ?? t.id,
    _id: t.id,
    subject: t.subject,
    category: CATEGORY_LABELS[t.category] ?? t.category,
    status: t.status,
    priority: t.priority,
    createdAt: fmtDate(t.createdAt),
    lastUpdated: timeAgo(t.lastMessageAt ?? t.updatedAt),
    lastMessage: t.lastMessage ?? t.description ?? '',
    messages: [],
  };
}

function toDetail(t: any) {
  return {
    ...toCard(t),
    messages: (t.messages ?? [])
      .filter((m: any) => !m.isInternal)
      .map((m: any) => ({
        sender: m.authorType === 'guest' ? 'guest' : 'staff',
        text: m.body,
        time: fmtDate(m.createdAt),
      })),
  };
}

export default function TicketsPage() {
  const navigate = useNavigate();
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<any | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTicket, setNewTicket] = useState({
    subject: '',
    category: 'general',
    priority: 'medium',
    message: '',
  });

  const load = useCallback(async () => {
    try {
      const data = await guestSupportApi.list();
      setTickets((data ?? []).map(toCard));
      setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load tickets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!getGuestToken()) {
      setError('Sign in to view your support tickets.');
      setLoading(false);
      return;
    }
    load();
  }, [load]);

  const openTicket = async (ticket: any) => {
    setSelected(ticket);
    setDetail(null);
    try {
      const data = await guestSupportApi.get(ticket._id);
      setDetail(toDetail(data));
    } catch {
      setDetail(ticket);
    }
  };

  const handleCreateTicket = async () => {
    try {
      await guestSupportApi.create({
        subject: newTicket.subject.trim(),
        message: newTicket.message.trim(),
        category: newTicket.category,
        priority: newTicket.priority,
      });
      setShowCreateModal(false);
      setNewTicket({ subject: '', category: 'general', priority: 'medium', message: '' });
      await load();
    } catch (e: any) {
      setError(e?.message ?? 'Could not create the ticket.');
    }
  };

  const handleReply = async (_ticketId: string, text: string) => {
    if (!selected) return;
    try {
      await guestSupportApi.reply(selected._id, text);
      const data = await guestSupportApi.get(selected._id);
      setDetail(toDetail(data));
      await load();
    } catch (e: any) {
      setError(e?.message ?? 'Could not send the reply.');
    }
  };

  const filteredTickets = tickets
    .filter((t) => filter === 'all' || t.status === filter)
    .filter(
      (t) =>
        !searchQuery ||
        t.subject.toLowerCase().includes(searchQuery.toLowerCase()) ||
        String(t.id).toLowerCase().includes(searchQuery.toLowerCase())
    );

  if (selected) {
    return (
      <div className="max-w-2xl mx-auto">
        {detail ? (
          <TicketDetail
            ticket={detail}
            onClose={() => {
              setSelected(null);
              setDetail(null);
            }}
            onReply={handleReply}
          />
        ) : (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-secondary" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate('/guest-portal/support')}
          className="p-2 -ml-2 rounded-lg hover:bg-surface-elevated"
        >
          <ChevronLeft className="h-5 w-5 text-text-secondary" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-text-primary">Support Tickets</h1>
          <p className="text-sm text-text-secondary">{tickets.length} total tickets</p>
        </div>
        <Button size="sm" onClick={() => setShowCreateModal(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> New Ticket
        </Button>
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
          <input
            type="text"
            placeholder="Search tickets..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-surface pl-10 pr-4 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
          />
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none"
        >
          <option value="all">All Status</option>
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="waiting_guest">Waiting on You</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </select>
      </div>

      <div className="grid grid-cols-4 gap-2">
        {['all', 'open', 'in_progress', 'resolved'].map((status) => {
          const count =
            status === 'all' ? tickets.length : tickets.filter((t) => t.status === status).length;
          const meta = (ticketStatusMeta as any)[status] ?? {
            label: 'All',
            color: 'text-text-primary',
            dot: 'bg-text-muted',
          };
          return (
            <button
              key={status}
              onClick={() => setFilter(status)}
              className={cn(
                'rounded-lg border px-3 py-2 text-center transition-colors',
                filter === status
                  ? 'border-secondary bg-secondary/5'
                  : 'border-border bg-surface hover:bg-surface-elevated'
              )}
            >
              <p
                className={cn(
                  'text-lg font-bold',
                  filter === status ? 'text-secondary' : 'text-text-primary'
                )}
              >
                {count}
              </p>
              <p className="text-[10px] text-text-muted">{meta.label}</p>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-secondary" />
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTickets.map((ticket) => (
            <TicketCard key={ticket._id} ticket={ticket} onClick={() => openTicket(ticket)} />
          ))}
          {filteredTickets.length === 0 && (
            <div className="text-center py-12">
              <Ticket className="mx-auto h-10 w-10 text-text-muted mb-3" />
              <p className="text-sm text-text-muted">No tickets found</p>
            </div>
          )}
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setShowCreateModal(false)}
          />
          <div className="relative w-full max-w-lg rounded-xl border border-border bg-background shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-primary">Create Support Ticket</h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg hover:bg-surface-elevated"
              >
                <X className="h-5 w-5 text-text-muted" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-text-secondary uppercase tracking-wider">
                  Subject
                </label>
                <input
                  type="text"
                  value={newTicket.subject}
                  onChange={(e) => setNewTicket((prev) => ({ ...prev, subject: e.target.value }))}
                  placeholder="Brief description of your issue"
                  className="mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-text-secondary uppercase tracking-wider">
                    Category
                  </label>
                  <select
                    value={newTicket.category}
                    onChange={(e) =>
                      setNewTicket((prev) => ({ ...prev, category: e.target.value }))
                    }
                    className="mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none"
                  >
                    <option value="general">General</option>
                    <option value="billing">Billing</option>
                    <option value="housekeeping">Housekeeping</option>
                    <option value="maintenance">Maintenance</option>
                    <option value="technology">Technology</option>
                    <option value="room_service">Room Service</option>
                    <option value="concierge">Concierge</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-text-secondary uppercase tracking-wider">
                    Priority
                  </label>
                  <select
                    value={newTicket.priority}
                    onChange={(e) =>
                      setNewTicket((prev) => ({ ...prev, priority: e.target.value }))
                    }
                    className="mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-text-secondary uppercase tracking-wider">
                  Message
                </label>
                <textarea
                  value={newTicket.message}
                  onChange={(e) => setNewTicket((prev) => ({ ...prev, message: e.target.value }))}
                  placeholder="Describe your issue in detail..."
                  rows={4}
                  className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary resize-none"
                />
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setShowCreateModal(false)}
              >
                Cancel
              </Button>
              <Button
                className="flex-1"
                disabled={!newTicket.subject.trim() || !newTicket.message.trim()}
                onClick={handleCreateTicket}
              >
                <Send className="mr-1.5 h-4 w-4" /> Submit Ticket
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
