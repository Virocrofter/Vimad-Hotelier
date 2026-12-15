import { z } from 'zod';

/**
 * D7: canonical money contract. Amounts are INTEGER MINOR UNITS
 * (e.g. ZAR cents) — fractional major-unit floats are rejected here so the
 * ledger never carries rounding noise.
 */
export const minorUnitAmount = z
  .number()
  .int('amount must be integer minor units')
  .positive('amount must be positive');

/** Format integer minor units as a localized currency string. */
export function formatMoney(minorUnits: number, currency = 'ZAR', locale = 'en-ZA'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(minorUnits / 100);
}
