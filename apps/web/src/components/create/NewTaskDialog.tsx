/* F4-04 2c — full Global Create task contract. Linked records are optional;
 * the API independently validates tenant and property scope on every ID. */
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

const taskSchema = z.object({
  department: z.enum([
    'housekeeping',
    'front_desk',
    'maintenance',
    'security',
    'management',
    'concierge',
  ]),
  title: z.string().min(1, 'Title is required').max(200, 'Title is too long'),
  description: z.string().max(5000, 'Description is too long').optional(),
  dueAt: z.string().optional(),
  roomId: z.string().optional(),
  reservationId: z.string().optional(),
  guestId: z.string().optional(),
  assigneeId: z.string().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
});

type TaskFormValues = z.infer<typeof taskSchema>;
interface RoomOption {
  id: string;
  number: string;
}
interface GuestOption {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
}
interface ReservationOption {
  id: string;
  confirmationNumber: string;
  status: string;
  guest?: { firstName: string; lastName: string };
}
interface AssigneeOption {
  id: string;
  firstName?: string;
  lastName?: string;
  email: string;
}

function listRows<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'items', 'users', 'rooms', 'reservations', 'guests']) {
    const value = (payload as Record<string, unknown>)[key];
    if (value !== undefined) {
      const rows = listRows<T>(value);
      if (rows.length || Array.isArray(value)) return rows;
    }
  }
  return [];
}

const TEMPLATES = {
  'room-inspection': {
    label: 'Room inspection',
    department: 'housekeeping' as const,
    title: 'Inspect room',
    description: 'Complete the room inspection checklist and report any defects.',
    priority: 'normal' as const,
  },
  'guest-request': {
    label: 'Guest request',
    department: 'front_desk' as const,
    title: 'Follow up guest request',
    description: 'Contact the guest, complete the request and record the outcome.',
    priority: 'high' as const,
  },
  'maintenance-follow-up': {
    label: 'Maintenance follow-up',
    department: 'maintenance' as const,
    title: 'Investigate maintenance issue',
    description: 'Inspect the reported issue, make the area safe and update the task.',
    priority: 'urgent' as const,
  },
};

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';
const selectClass = `${inputClass} appearance-none`;

export default function NewTaskDialog({ open, onClose, onCloseAutoFocus }: ActionDialogProps) {
  const navigate = useNavigate();
  const propertyId = usePropertyStore((state) => state.currentPropertyId);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [optionsWarning, setOptionsWarning] = useState<string | null>(null);
  const [template, setTemplate] = useState('');
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [guests, setGuests] = useState<GuestOption[]>([]);
  const [reservations, setReservations] = useState<ReservationOption[]>([]);
  const [assignees, setAssignees] = useState<AssigneeOption[]>([]);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      department: 'housekeeping',
      title: '',
      description: '',
      dueAt: '',
      roomId: '',
      reservationId: '',
      guestId: '',
      assigneeId: '',
      priority: 'normal',
    },
  });

  useEffect(() => {
    if (!open || !propertyId) return;
    let cancelled = false;
    setOptionsWarning(null);
    setRooms([]);
    setGuests([]);
    setReservations([]);
    setAssignees([]);
    setValue('roomId', '');
    setValue('reservationId', '');
    setValue('guestId', '');
    setValue('assigneeId', '');

    (async () => {
      const results = await Promise.allSettled([
        apiGet('/rooms', { propertyId, pageSize: 100 }),
        apiGet('/reservations', { propertyId, pageSize: 100 }),
        apiGet('/guests', { pageSize: 100 }),
        apiGet('/users', { status: 'active', pageSize: 100 }),
      ]);
      if (cancelled) return;
      const value = <T,>(index: number): T[] =>
        results[index].status === 'fulfilled'
          ? listRows<T>((results[index] as PromiseFulfilledResult<unknown>).value)
          : [];
      setRooms(value<RoomOption>(0));
      setReservations(value<ReservationOption>(1));
      setGuests(value<GuestOption>(2));
      setAssignees(value<AssigneeOption>(3));
      if (results.some((result) => result.status === 'rejected')) {
        setOptionsWarning(
          'Some linked-record lists are unavailable for your role. You can still create the task.'
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, propertyId, setValue]);

  const applyTemplate = (key: string) => {
    setTemplate(key);
    const preset = TEMPLATES[key as keyof typeof TEMPLATES];
    if (!preset) return;
    setValue('department', preset.department, { shouldValidate: true });
    setValue('title', preset.title, { shouldValidate: true });
    setValue('description', preset.description, { shouldValidate: true });
    setValue('priority', preset.priority, { shouldValidate: true });
  };

  const onSubmit = handleSubmit(async (values) => {
    if (!propertyId) return;
    setServerError(null);
    try {
      const response = await apiPost<{ data?: { id?: string } }>('/tasks', {
        propertyId,
        department: values.department,
        title: values.title.trim(),
        description: values.description?.trim() || undefined,
        dueAt: values.dueAt ? new Date(values.dueAt).toISOString() : undefined,
        roomId: values.roomId || undefined,
        reservationId: values.reservationId || undefined,
        guestId: values.guestId || undefined,
        assigneeId: values.assigneeId || undefined,
        priority: values.priority,
      });
      await queryClient.invalidateQueries({
        predicate: (query) => JSON.stringify(query.queryKey).toLowerCase().includes('task'),
      });
      toast({ title: 'Task created' });
      const id = response?.data?.id;
      reset();
      setTemplate('');
      onClose();
      navigate(id ? `${LINKS.tasks}?focus=${encodeURIComponent(id)}` : LINKS.tasks);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to create task');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title="Create task"
      description="Assign work with a due time and canonical room, stay, guest and staff links."
      size="lg"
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
            form="new-task-form"
            disabled={isSubmitting || !propertyId}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Creating…' : 'Create task'}
          </button>
        </>
      }
    >
      <form id="new-task-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        {!propertyId && (
          <div role="alert" className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
            Select a property before creating a task.
          </div>
        )}
        {optionsWarning && <p className="text-xs text-warning">{optionsWarning}</p>}

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Template</span>
            <select
              value={template}
              onChange={(event) => applyTemplate(event.target.value)}
              className={selectClass}
            >
              <option value="">Blank task</option>
              {Object.entries(TEMPLATES).map(([key, preset]) => (
                <option key={key} value={key}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Due time</span>
            <input type="datetime-local" {...register('dueAt')} className={inputClass} />
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Title *</span>
          <input {...register('title')} className={inputClass} autoFocus />
          {errors.title && (
            <span className="mt-1 block text-xs text-danger">{errors.title.message}</span>
          )}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Description</span>
          <textarea {...register('description')} className={inputClass} rows={3} />
          {errors.description && (
            <span className="mt-1 block text-xs text-danger">{errors.description.message}</span>
          )}
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Department *</span>
            <select {...register('department')} className={selectClass}>
              <option value="housekeeping">Housekeeping</option>
              <option value="front_desk">Front desk</option>
              <option value="maintenance">Maintenance</option>
              <option value="security">Security</option>
              <option value="management">Management</option>
              <option value="concierge">Concierge</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Priority *</span>
            <select {...register('priority')} className={selectClass}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Room</span>
            <select {...register('roomId')} className={selectClass}>
              <option value="">No linked room</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  Room {room.number}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Assignee</span>
            <select {...register('assigneeId')} className={selectClass}>
              <option value="">Unassigned</option>
              {assignees.map((assignee) => (
                <option key={assignee.id} value={assignee.id}>
                  {`${assignee.firstName ?? ''} ${assignee.lastName ?? ''}`.trim() ||
                    assignee.email}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Reservation</span>
            <select {...register('reservationId')} className={selectClass}>
              <option value="">No linked reservation</option>
              {reservations.map((reservation) => (
                <option key={reservation.id} value={reservation.id}>
                  {reservation.confirmationNumber} · {reservation.guest?.firstName ?? ''}{' '}
                  {reservation.guest?.lastName ?? ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Guest</span>
            <select {...register('guestId')} className={selectClass}>
              <option value="">No linked guest</option>
              {guests.map((guest) => (
                <option key={guest.id} value={guest.id}>
                  {guest.firstName} {guest.lastName}
                </option>
              ))}
            </select>
          </label>
        </div>
      </form>
    </Dialog>
  );
}
