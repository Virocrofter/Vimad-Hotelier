/* F4-04 2c — New Guest dialog. Basic identity fields plus an optional
 * atomic, append-only marketing/email consent write and friendly duplicates. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { toast } from '@/hooks/use-toast';
import { guestUrl } from '@/lib/dashLinks';
import type { ActionDialogProps } from '@/lib/actionRegistry';

const guestSchema = z
  .object({
    firstName: z.string().min(1, 'First name is required'),
    lastName: z.string().min(1, 'Last name is required'),
    email: z.string().email('Enter a valid email').optional().or(z.literal('')),
    phone: z.string().optional(),
    nationality: z.string().optional(),
    marketingConsent: z.boolean(),
  })
  .refine((values) => !values.marketingConsent || Boolean(values.email?.trim()), {
    message: 'Add an email address to record email marketing consent',
    path: ['marketingConsent'],
  });

type GuestFormValues = z.infer<typeof guestSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';

export default function NewGuestDialog({ open, onClose, onCloseAutoFocus }: ActionDialogProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GuestFormValues>({
    resolver: zodResolver(guestSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      nationality: '',
      marketingConsent: false,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    const payload = {
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email?.trim() || undefined,
      phone: values.phone?.trim() || undefined,
      nationality: values.nationality?.trim() || undefined,
      marketingConsent: values.marketingConsent,
    };
    try {
      const res = await apiPost<{ data?: { id?: string } }>('/guests', payload);
      await queryClient.invalidateQueries({
        predicate: (q) => JSON.stringify(q.queryKey).toLowerCase().includes('guest'),
      });
      toast({ title: 'Guest created' });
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
      onCloseAutoFocus={onCloseAutoFocus}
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
        <label className="flex items-start gap-3 rounded-md border border-border p-3">
          <input type="checkbox" {...register('marketingConsent')} className="mt-1" />
          <span>
            <span className="block text-sm text-text-primary">Email marketing consent</span>
            <span className="block text-xs text-text-muted">
              Records an append-only marketing/email grant. Leave unchecked for no consent record.
            </span>
          </span>
        </label>
        {errors.marketingConsent && (
          <span className="block text-xs text-danger">{errors.marketingConsent.message}</span>
        )}
      </form>
    </Dialog>
  );
}
