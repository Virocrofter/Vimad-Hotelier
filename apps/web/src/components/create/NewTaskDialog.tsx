/* F4-04 2b-1 — New Task dialog (A2 §5.1).
 * Mirrors POST /v1/tasks (tasks.routes.ts): propertyId required, department
 * enum, title ≤200, description ≤5000, priority enum.
 * DEFERRED to 2c: due-time field (create schema derives dueAt from slaMinutes
 * only — adding dueAt is a backend change), linked room/guest/reservation
 * pickers (live on the full pages, which remain the deep-link fallback). */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { useToast } from '@/components/ui/toast-context';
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
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
});

type TaskFormValues = z.infer<typeof taskSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';
const selectClass = `${inputClass} appearance-none`;

export default function NewTaskDialog({ open, onClose }: ActionDialogProps) {
  const propertyId = usePropertyStore((s) => s.currentPropertyId);
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: { department: 'housekeeping', title: '', description: '', priority: 'normal' },
  });

  const onSubmit = handleSubmit(async (values) => {
    if (!propertyId) return;
    setServerError(null);
    try {
      await apiPost('/tasks', {
        propertyId,
        department: values.department,
        title: values.title.trim(),
        description: values.description?.trim() || undefined,
        priority: values.priority,
      });
      await queryClient.invalidateQueries({
        predicate: (q) => JSON.stringify(q.queryKey).toLowerCase().includes('task'),
      });
      addToast('Task created', 'success');
      reset();
      onClose();
      window.location.href = LINKS.tasks;
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to create task');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Create task"
      description="Assign work to a department at the current property."
      size="sm"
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
            Select a property (top-left) before creating a task.
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Department</span>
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
            <span className="mb-1 block text-xs font-medium text-text-muted">Priority</span>
            <select {...register('priority')} className={selectClass}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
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
          <textarea {...register('description')} rows={3} className={inputClass} />
          {errors.description && (
            <span className="mt-1 block text-xs text-danger">{errors.description.message}</span>
          )}
        </label>
      </form>
    </Dialog>
  );
}
