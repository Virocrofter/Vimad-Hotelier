/* F4-04 2c — generic staff send. Every successful channel returns the
 * canonical Inbox thread; WhatsApp consent is enforced again on the server. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiGet, apiPost, ApiError } from '@/api/client';
import { toast } from '@/hooks/use-toast';
import { usePropertyStore } from '@/stores/propertyStore';
import { LINKS } from '@/lib/dashLinks';
import type { ActionDialogProps } from '@/lib/actionRegistry';

const messageSchema = z.object({
  channel: z.enum(['in-app', 'email', 'whatsapp']),
  template: z.string().min(1),
  body: z.string().trim().min(1, 'Message is required').max(2000),
});
type MessageFormValues = z.infer<typeof messageSchema>;

interface GuestRow {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
}
interface ReservationRow {
  id: string;
  confirmationNumber: string;
  status: string;
  guest: GuestRow;
}
interface Recipient {
  id: string;
  label: string;
  secondary: string;
}

const TEMPLATES: Record<string, { label: string; body: string }> = {
  custom: { label: 'Custom message', body: '' },
  'room-ready': {
    label: 'Room ready',
    body: 'Good news — your room is ready. Please come to reception whenever you are ready to collect your key.',
  },
  arrival: {
    label: 'Arrival information',
    body: 'We look forward to welcoming you. Please contact us if your arrival time changes or you need help with directions.',
  },
  'thank-you': {
    label: 'Thank you',
    body: 'Thank you for staying with us. It was a pleasure to host you, and we hope to welcome you again.',
  },
};

function listRows<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'items', 'reservations', 'guests']) {
    const value = (payload as Record<string, unknown>)[key];
    if (value !== undefined) {
      const rows = listRows<T>(value);
      if (rows.length || Array.isArray(value)) return rows;
    }
  }
  return [];
}

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';
const selectClass = `${inputClass} appearance-none`;

export default function GuestMessageDialog({ open, onClose, onCloseAutoFocus }: ActionDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const propertyId = usePropertyStore((state) => state.currentPropertyId);
  const [mode, setMode] = useState<'guest' | 'reservation'>('reservation');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Recipient[]>([]);
  const [selected, setSelected] = useState<Recipient | null>(null);
  const [searching, setSearching] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<MessageFormValues>({
    resolver: zodResolver(messageSchema),
    defaultValues: { channel: 'in-app', template: 'custom', body: '' },
  });
  const channel = watch('channel');

  useEffect(() => {
    setSelected(null);
    setResults([]);
    setQuery('');
  }, [mode, propertyId]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        if (mode === 'guest') {
          const response = await apiGet('/guests', { search: query.trim(), pageSize: 8 });
          const rows = listRows<GuestRow>(response).map((guest) => ({
            id: guest.id,
            label: `${guest.firstName} ${guest.lastName}`,
            secondary: guest.email ?? guest.phone ?? 'Guest profile',
          }));
          if (!cancelled) setResults(rows);
        } else {
          const response = await apiGet('/reservations', {
            search: query.trim(),
            propertyId: propertyId ?? undefined,
            pageSize: 8,
          });
          const rows = listRows<ReservationRow>(response).map((reservation) => ({
            id: reservation.id,
            label:
              `${reservation.guest?.firstName ?? ''} ${reservation.guest?.lastName ?? ''}`.trim(),
            secondary: `${reservation.confirmationNumber} · ${reservation.status.replace('_', ' ')}`,
          }));
          if (!cancelled) setResults(rows);
        }
      } catch (error) {
        if (!cancelled) {
          setResults([]);
          setServerError(error instanceof ApiError ? error.message : 'Recipient lookup failed');
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, mode, propertyId]);

  const applyTemplate = (key: string) => {
    setValue('template', key, { shouldValidate: true });
    setValue('body', TEMPLATES[key]?.body ?? '', { shouldValidate: true });
  };

  const onSubmit = handleSubmit(async (values) => {
    if (!selected) return;
    setServerError(null);
    try {
      const response = await apiPost<{
        data?: { thread?: { id?: string }; idempotent?: boolean };
      }>('/comms/send', {
        ...(mode === 'guest' ? { guestId: selected.id } : { reservationId: selected.id }),
        channel: values.channel,
        template: values.template,
        body: values.body.trim(),
        clientId: crypto.randomUUID(),
      });
      await queryClient.invalidateQueries({
        predicate: (queryKey) => {
          const key = JSON.stringify(queryKey.queryKey).toLowerCase();
          return key.includes('comms') || key.includes('inbox');
        },
      });
      const threadId = response?.data?.thread?.id;
      toast({
        title: response?.data?.idempotent ? 'Message already sent' : 'Message sent',
      });
      reset();
      setSelected(null);
      setResults([]);
      setQuery('');
      onClose();
      if (threadId) navigate(`${LINKS.comms}?thread=${encodeURIComponent(threadId)}`);
      else navigate(LINKS.comms);
    } catch (error) {
      setServerError(error instanceof ApiError ? error.message : 'Failed to send message');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title="Message guest"
      description="Send through the canonical guest thread and return to that conversation in the Inbox."
      size="default"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="guest-message-form"
            disabled={isSubmitting || !selected}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Sending…' : 'Send message'}
          </button>
        </>
      }
    >
      <form id="guest-message-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        <div>
          <div className="mb-2 flex rounded-md border border-border p-1">
            {(['reservation', 'guest'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={`flex-1 rounded px-3 py-1.5 text-sm ${
                  mode === value ? 'bg-surface-elevated text-text-primary' : 'text-text-muted'
                }`}
              >
                By {value}
              </button>
            ))}
          </div>
          {selected ? (
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
              <span>
                <span className="block text-text-primary">{selected.label}</span>
                <span className="block text-xs text-text-muted">{selected.secondary}</span>
              </span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs text-text-muted hover:text-text-primary"
              >
                Change
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setServerError(null);
                }}
                className={inputClass}
                placeholder={`Search by ${mode === 'guest' ? 'guest name, email or phone' : 'guest or confirmation number'}`}
                autoComplete="off"
              />
              {query.trim().length >= 2 && (
                <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-auto rounded-md border border-border bg-surface shadow-lg">
                  {searching && <p className="px-3 py-2 text-xs text-text-muted">Searching…</p>}
                  {!searching && results.length === 0 && (
                    <p className="px-3 py-2 text-xs text-text-muted">No matching {mode} found</p>
                  )}
                  {!searching &&
                    results.map((recipient) => (
                      <button
                        key={recipient.id}
                        type="button"
                        onClick={() => {
                          setSelected(recipient);
                          setResults([]);
                        }}
                        className="block w-full px-3 py-2 text-left hover:bg-surface-elevated"
                      >
                        <span className="block text-sm text-text-primary">{recipient.label}</span>
                        <span className="block text-xs text-text-muted">{recipient.secondary}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Channel *</span>
            <select {...register('channel')} className={selectClass}>
              <option value="in-app">In-app</option>
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Template *</span>
            <select
              {...register('template')}
              onChange={(event) => applyTemplate(event.target.value)}
              className={selectClass}
            >
              {Object.entries(TEMPLATES).map(([key, template]) => (
                <option key={key} value={key}>
                  {template.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {channel === 'whatsapp' && (
          <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
            Sending requires current marketing/WhatsApp consent and an E.164 guest phone number.
          </p>
        )}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Message *</span>
          <textarea {...register('body')} className={inputClass} rows={5} />
          {errors.body && (
            <span className="mt-1 block text-xs text-danger">{errors.body.message}</span>
          )}
        </label>
      </form>
    </Dialog>
  );
}
