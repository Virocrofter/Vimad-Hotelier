/* F4-04 2c — Charge to room. The API accepts integer minor units and the
 * canonical postCharge service performs the major-unit ledger conversion. */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { toast } from '@/hooks/use-toast';
import type { ActionDialogProps } from '@/lib/actionRegistry';
import { InHouseReservationSelect, type InHouseReservation } from './InHouseReservationSelect';

const chargeSchema = z.object({
  reservationId: z.string().min(1, 'Pick an in-house guest'),
  description: z.string().min(1, 'Item is required').max(200),
  quantity: z.number().int('Whole quantities only').min(1).max(100),
  rands: z
    .number({ message: 'Enter an amount' })
    .positive('Amount must be positive')
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, {
      message: 'Maximum two decimal places',
    }),
  note: z.string().max(500).optional(),
});

type ChargeFormValues = z.infer<typeof chargeSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';

export default function RoomChargeDialog({ open, onClose, onCloseAutoFocus }: ActionDialogProps) {
  const queryClient = useQueryClient();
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
    defaultValues: { reservationId: '', description: '', quantity: 1, rands: 0, note: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await apiPost('/folios/charge-to-room', {
        reservationId: values.reservationId,
        folioId: picked?.folio?.id ?? undefined,
        description: values.description.trim(),
        amountMinor: Math.round(values.rands * 100),
        currency: 'ZAR',
        quantity: values.quantity,
        note: values.note?.trim() || undefined,
      });
      await queryClient.invalidateQueries({
        predicate: (query) => {
          const key = JSON.stringify(query.queryKey).toLowerCase();
          return key.includes('folio') || key.includes('reservation');
        },
      });
      toast({ title: 'Charge posted to room' });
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
      onCloseAutoFocus={onCloseAutoFocus}
      title="Charge to room"
      description="Posts to an open folio on the checked-in reservation, in the selected property."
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
            onChange={(reservation) => {
              setPicked(reservation);
              setValue('reservationId', reservation?.id ?? '', { shouldValidate: true });
            }}
          />
          {errors.reservationId && (
            <span className="mt-1 block text-xs text-danger">{errors.reservationId.message}</span>
          )}
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Item *</span>
          <input
            {...register('description')}
            className={inputClass}
            autoFocus
            placeholder="Minibar, laundry, spa…"
          />
          {errors.description && (
            <span className="mt-1 block text-xs text-danger">{errors.description.message}</span>
          )}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Quantity *</span>
            <input
              type="number"
              step="1"
              min="1"
              max="100"
              {...register('quantity', { valueAsNumber: true })}
              className={inputClass}
            />
            {errors.quantity && (
              <span className="mt-1 block text-xs text-danger">{errors.quantity.message}</span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">
              Unit amount (R) *
            </span>
            <input
              type="number"
              step="0.01"
              min="0.01"
              {...register('rands', { valueAsNumber: true })}
              className={inputClass}
            />
            {errors.rands && (
              <span className="mt-1 block text-xs text-danger">{errors.rands.message}</span>
            )}
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Note</span>
          <textarea {...register('note')} className={inputClass} rows={2} />
          {errors.note && (
            <span className="mt-1 block text-xs text-danger">{errors.note.message}</span>
          )}
        </label>
      </form>
    </Dialog>
  );
}
