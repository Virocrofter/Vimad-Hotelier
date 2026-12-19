/* F4-04 2b-2 — Charge to room (A2 §5.1, Round 3A A5 rules).
 * Mirrors POST /v1/folios/charge-to-room: checked-in reservation required
 * (server enforces, 409 NOT_IN_HOUSE), description, positive WHOLE-Rand
 * amount — the route rejects non-integer major units; cent-level charges
 * stay on the reservation folio until 2c lands minor units (backend-map). */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { useToast } from '@/components/ui/toast-context';
import type { ActionDialogProps } from '@/lib/actionRegistry';
import { InHouseReservationSelect, type InHouseReservation } from './InHouseReservationSelect';

const chargeSchema = z.object({
  reservationId: z.string().min(1, 'Pick an in-house guest'),
  description: z.string().min(1, 'Description is required').max(200),
  rands: z
    .number({ message: 'Enter an amount' })
    .positive('Amount must be positive')
    .refine((v) => Number.isInteger(v), {
      message: 'Whole Rand only via quick charge — use the folio for cents',
    }),
});

type ChargeFormValues = z.infer<typeof chargeSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';

export default function RoomChargeDialog({ open, onClose }: ActionDialogProps) {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const [picked, setPicked] = useState<InHouseReservation | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ChargeFormValues>({
    resolver: zodResolver(chargeSchema),
    defaultValues: { reservationId: '', description: '', rands: 0 },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await apiPost('/folios/charge-to-room', {
        reservationId: values.reservationId,
        description: values.description.trim(),
        amount: values.rands,
      });
      await queryClient.invalidateQueries({
        predicate: (q) => JSON.stringify(q.queryKey).toLowerCase().includes('folio'),
      });
      addToast('Charge posted to room', 'success');
      reset();
      setPicked(null);
      onClose();
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to post charge');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Charge to room"
      description="Posts an incidental to the in-house guest's folio."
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
            form="room-charge-form"
            disabled={isSubmitting}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Posting…' : 'Post charge'}
          </button>
        </>
      }
    >
      <form id="room-charge-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        <div>
          <span className="mb-1 block text-xs font-medium text-text-muted">In-house guest *</span>
          <InHouseReservationSelect
            value={picked}
            onChange={(r) => {
              setPicked(r);
              setValue('reservationId', r?.id ?? '', { shouldValidate: true });
            }}
          />
          {errors.reservationId && (
            <span className="mt-1 block text-xs text-danger">{errors.reservationId.message}</span>
          )}
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Description *</span>
          <input {...register('description')} className={inputClass} autoFocus />
          {errors.description && (
            <span className="mt-1 block text-xs text-danger">{errors.description.message}</span>
          )}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">
            Amount (R, whole) *
          </span>
          <input
            type="number"
            step="1"
            min="1"
            {...register('rands', { valueAsNumber: true })}
            className={inputClass}
          />
          {errors.rands && (
            <span className="mt-1 block text-xs text-danger">{errors.rands.message}</span>
          )}
        </label>
      </form>
    </Dialog>
  );
}
