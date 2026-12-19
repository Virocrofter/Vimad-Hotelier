import { describe, expect, it } from 'vitest';
import {
  assertSameCurrency,
  formatMoneyParts,
  minorUnitAmount,
  signedMinorUnitAmount,
} from './money.js';

describe('money contract (A2 §2.6)', () => {
  it('minorUnitAmount accepts positive integers only', () => {
    expect(minorUnitAmount.safeParse(123).success).toBe(true);
    expect(minorUnitAmount.safeParse(0).success).toBe(false);
    expect(minorUnitAmount.safeParse(-5).success).toBe(false);
    expect(minorUnitAmount.safeParse(12.3).success).toBe(false);
  });

  it('signedMinorUnitAmount accepts any integer sign', () => {
    expect(signedMinorUnitAmount.safeParse(-123).success).toBe(true);
    expect(signedMinorUnitAmount.safeParse(0).success).toBe(true);
    expect(signedMinorUnitAmount.safeParse(123).success).toBe(true);
    expect(signedMinorUnitAmount.safeParse(1.5).success).toBe(false);
  });

  it('formatMoneyParts renders ZAR parts with grouping and sign', () => {
    const p = formatMoneyParts(123456, 'ZAR', 'en-ZA');
    expect(p.symbol).toBe('R');
    expect(p.sign).toBe('');
    expect(p.integer.replace(/\D/g, '')).toBe('1234');
    expect(p.fraction).toBe('56');
    expect(formatMoneyParts(-9900, 'ZAR', 'en-ZA').sign).toBe('-');
    expect(formatMoneyParts(500, 'ZAR', 'en-ZA', { explicitSign: true }).sign).toBe('+');
  });

  it('assertSameCurrency throws on mismatch only', () => {
    expect(() => assertSameCurrency('ZAR', 'USD')).toThrow(/currency mismatch/);
    expect(() => assertSameCurrency('ZAR', 'ZAR')).not.toThrow();
  });
});
