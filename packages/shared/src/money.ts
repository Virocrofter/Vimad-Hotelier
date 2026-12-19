import { z } from 'zod';

/**
 * D7: canonical money contract. Amounts are INTEGER MINOR UNITS
 * (e.g. ZAR cents) — fractional major-unit floats are rejected here so the
 * ledger never carries rounding noise.
 *
 * A2 §2.6 additions: signedMinorUnitAmount, formatMoneyParts, assertSameCurrency.
 * NOTE: formatMoneyParts assumes 2-decimal currencies (ZAR/USD). Zero-decimal
 * currencies (JPY) need a currency-exponent table before multi-currency ships
 * (10G decision: ZAR-only at launch).
 */
export const minorUnitAmount = z
  .number()
  .int('amount must be integer minor units')
  .positive('amount must be positive');

/**
 * A2 §2.6: signed minor units — refunds, credits and adjustments
 * carry negative amounts; the ledger's unsigned guard stays for intake.
 */
export const signedMinorUnitAmount = z.number().int('amount must be integer minor units');

/**
 * A2 §2.6: parts for aligned rendering — tables right-align integer and
 * fraction via tabular numerals, sign rides separately. `integer` keeps the
 * locale group separators (e.g. "1 234"); strip with /\D/g for raw digits.
 */
export interface MoneyParts {
  sign: '' | '-' | '+';
  symbol: string;
  integer: string;
  fraction: string;
}

export function formatMoneyParts(
  minorUnits: number,
  currency = 'ZAR',
  locale = 'en-ZA',
  opts: { explicitSign?: boolean } = {}
): MoneyParts {
  if (!Number.isInteger(minorUnits)) {
    throw new Error('formatMoneyParts: amount must be integer minor units');
  }
  const negative = minorUnits < 0;
  const abs = Math.abs(minorUnits);
  const parts = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).formatToParts(abs / 100);
  const symbol = parts.find((p) => p.type === 'currency')?.value ?? currency;
  const integer = parts
    .filter((p) => p.type === 'integer' || p.type === 'group')
    .map((p) => p.value)
    .join('');
  const fraction =
    parts.find((p) => p.type === 'fraction')?.value ?? String(abs % 100).padStart(2, '0');
  const sign: MoneyParts['sign'] = negative ? '-' : opts.explicitSign ? '+' : '';
  return { sign, symbol, integer, fraction };
}

/** A2 §2.6: multi-currency guard — a folio never mixes ledgers. */
export function assertSameCurrency(a: string, b: string): void {
  if (a !== b) {
    throw new Error(`currency mismatch: ${a} !== ${b}`);
  }
}

/** Format integer minor units as a localized currency string. */
export function formatMoney(minorUnits: number, currency = 'ZAR', locale = 'en-ZA'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(minorUnits / 100);
}
