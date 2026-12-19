/* F4-04 2b-1 — New Guest dialog (A2 §5.1).
 * Fields mirror POST /v1/guests guestCreateSchema exactly (guests.service.ts).
 * Marketing-consent checkbox DEFERRED to 2c: the write (GuestConsent via
 * /v1/marketing/consents) does not exist yet — a consent toggle that writes
 * nothing would be a dead control. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { useToast } from '@/components/ui/toast-context';
import { guestUrl } from '@/lib/dashLinks';
import type { ActionDialogProps } from '@/lib/actionRegistry';

const guestSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  email: z.string().email('Enter a valid email').optional().or(z.literal('')),
  phone: z.string().optional(),
  nationality: z.string().optional(),
});

type GuestFormValues = z.infer<typeof guestSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';

export default function NewGuestDialog({ open, onClose }: ActionDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GuestFormValues>({
    resolver: zodResolver(guestSchema),
    defaultValues: { firstName: '', lastName: '', email: '', phone: '', nationality: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    const payload = {
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email?.trim() || undefined,
      phone: values.phone?.trim() || undefined,
      nationality: values.nationality?.trim() || undefined,
    };
    try {
      const res = await apiPost<{ data?: { id?: string } }>('/guests', payload);
      await queryClient.invalidateQueries({
        predicate: (q) => JSON.stringify(q.queryKey).toLowerCase().includes('guest'),
      });
      addToast('Guest created', 'success');
      const id = res?.data?.id;
      reset();
      onClose();
      if (id) navigate(guestUrl(id));
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to create guest');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add guest"
      description="Create a guest profile. No ID document is captured here."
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
            form="new-guest-form"
            disabled={isSubmitting}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Creating…' : 'Create guest'}
          </button>
        </>
      }
    >
      <form id="new-guest-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">First name *</span>
            <input {...register('firstName')} className={inputClass} autoFocus />
            {errors.firstName && (
              <span className="mt-1 block text-xs text-danger">{errors.firstName.message}</span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Last name *</span>
            <input {...register('lastName')} className={inputClass} />
            {errors.lastName && (
              <span className="mt-1 block text-xs text-danger">{errors.lastName.message}</span>
            )}
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Email</span>
          <input type="email" {...register('email')} className={inputClass} />
          {errors.email && (
            <span className="mt-1 block text-xs text-danger">{errors.email.message}</span>
          )}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Phone</span>
            <input {...register('phone')} className={inputClass} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Nationality</span>
            <input {...register('nationality')} className={inputClass} />
          </label>
        </div>
      </form>
    </Dialog>
  );
}
