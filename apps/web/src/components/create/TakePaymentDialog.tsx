/* F4-04 2b-2 — Record payment (A2 §5.1, Round 3 kernel only).
 * CARD VIA PAYSTACK HOSTED ONLY — mirrors POST /v1/payments/initialize
 * exactly: email + amountMinor + type + idempotencyKey, optional
 * guest/reservation/folio anchor. Cash/EFT/voucher are coordinated with F9-01:
 * today they would post through the flagged folio bypass, which the
 * backend-map forbids ("payment kernel only; never write the folio
 * directly"). On success the browser leaves for Paystack's hosted page;
 * verification on return is server-side. Demo tenants get an honest
 * PAYMENTS_DEMO_BLOCKED error from the kernel. */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Dialog } from '@/components/ui/dialog';
import { apiPost, ApiError } from '@/api/client';
import { toast } from '@/hooks/use-toast';
import type { ActionDialogProps } from '@/lib/actionRegistry';
import { InHouseReservationSelect, type InHouseReservation } from './InHouseReservationSelect';

const paymentSchema = z.object({
  email: z.string().email('Enter a valid email for the receipt'),
  rands: z
    .number({ message: 'Enter an amount' })
    .positive('Amount must be positive')
    .max(1_000_000, 'Amount exceeds the per-payment limit')
    .refine((v) => Math.round(v * 100) === v * 100, {
      message: 'Maximum two decimal places',
    }),
  type: z.enum(['deposit', 'balance_charge', 'no_show_fee']),
});

type PaymentFormValues = z.infer<typeof paymentSchema>;

const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40';
const selectClass = `${inputClass} appearance-none`;

export default function TakePaymentDialog({ open, onClose, onCloseAutoFocus }: ActionDialogProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [picked, setPicked] = useState<InHouseReservation | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentSchema),
    defaultValues: { email: '', rands: 0, type: 'balance_charge' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      const res = await apiPost<{ data?: { authorizationUrl?: string } }>('/payments/initialize', {
        email: values.email.trim(),
        amountMinor: Math.round(values.rands * 100),
        type: values.type,
        idempotencyKey: crypto.randomUUID(),
        reservationId: picked?.id ?? undefined,
      });
      const url = res?.data?.authorizationUrl;
      if (!url) {
        setServerError('Payment initialized but no checkout URL returned');
        return;
      }
      toast({ title: 'Redirecting to secure checkout…' });
      window.location.href = url;
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Failed to initialize payment');
    } finally {
      reset();
      setPicked(null);
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title="Record payment"
      description="Card payment via Paystack's hosted checkout. The folio is posted only after provider verification."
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
            form="take-payment-form"
            disabled={isSubmitting}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Initializing…' : 'Take payment'}
          </button>
        </>
      }
    >
      <form id="take-payment-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <div role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </div>
        )}
        <div>
          <span className="mb-1 block text-xs font-medium text-text-muted">
            Reservation (optional)
          </span>
          <InHouseReservationSelect
            value={picked}
            onChange={(r) => {
              setPicked(r);
              if (r?.guest?.email) setValue('email', r.guest.email, { shouldValidate: true });
            }}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Receipt email *</span>
            <input type="email" {...register('email')} className={inputClass} />
            {errors.email && (
              <span className="mt-1 block text-xs text-danger">{errors.email.message}</span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-muted">Type</span>
            <select {...register('type')} className={selectClass}>
              <option value="balance_charge">Balance charge</option>
              <option value="deposit">Deposit</option>
              <option value="no_show_fee">No-show fee</option>
            </select>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-muted">Amount (R) *</span>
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
        <p className="text-xs text-text-muted">
          Cash, EFT and voucher tenders land with the F9-01 payment-kernel consolidation — they must
          not bypass the kernel via direct folio writes.
        </p>
      </form>
    </Dialog>
  );
}
