/* P88 — D7 regression: money amounts are integer minor units at the
 * folio ledger boundary, and the shared money module formats them.
 */
import { describe, it, expect } from 'vitest';
import { chargeSchema, paymentSchema } from '../../src/modules/folios/folios.service.js';
import { minorUnitAmount, formatMoney } from '@unified-pms/shared';

describe('P88 minor-unit money contract (D7)', () => {
  it('S1: fractional charge amounts are rejected', () => {
    expect(
      chargeSchema.safeParse({ type: 'incidental', description: 'x', amount: 100.5 }).success
    ).toBe(false);
  });

  it('S2: fractional payment amounts are rejected', () => {
    expect(paymentSchema.safeParse({ type: 'cash', amount: 99.9 }).success).toBe(false);
  });

  it('S3: negative and zero amounts are rejected', () => {
    expect(
      chargeSchema.safeParse({ type: 'incidental', description: 'x', amount: -5 }).success
    ).toBe(false);
    expect(paymentSchema.safeParse({ type: 'cash', amount: 0 }).success).toBe(false);
  });

  it('S4: integer minor units still accepted', () => {
    expect(
      chargeSchema.safeParse({
        type: 'incidental',
        description: 'minibar',
        amount: 10000,
        quantity: 2,
      }).success
    ).toBe(true);
    expect(paymentSchema.safeParse({ type: 'card', amount: 5000 }).success).toBe(true);
  });

  it('S5: shared money module formats minor units', () => {
    expect(formatMoney(123456, 'USD', 'en-US')).toBe('$1,234.56');
    expect(minorUnitAmount.safeParse(100).success).toBe(true);
    expect(minorUnitAmount.safeParse(100.5).success).toBe(false);
  });
});
