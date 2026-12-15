// Money formatting (MASTERPROMPT §3.3: formatting ONLY lives here;
// money arithmetic lives in lib/domain/money, Phase 9). Minimal
// Phase-4 surface: minor-unit integers -> display strings, built by
// string slicing (no arithmetic on the money value, no float
// division). Currency exponents: the tenant's currency exponent is
// the source of truth server-side (currencies table); this map
// covers the common zero/three-decimal codes for display, defaulting
// to 2. Callers who know the exponent (from the loader) pass it in.

const ZERO_EXPONENT = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);
const THREE_EXPONENT = new Set([
  'BHD',
  'IQD',
  'JOD',
  'KWD',
  'LYD',
  'OMR',
  'TND',
]);

export function currencyExponent(currency: string, exponent?: number): number {
  if (exponent !== undefined) {
    return exponent;
  }
  const code = currency.toUpperCase();
  if (ZERO_EXPONENT.has(code)) {
    return 0;
  }
  if (THREE_EXPONENT.has(code)) {
    return 3;
  }
  return 2;
}

function splitMinor(
  minorUnits: number,
  exponent: number,
): { negative: boolean; whole: string; fraction: string } {
  const negative = minorUnits < 0;
  const digits = String(Math.abs(Math.trunc(minorUnits))).padStart(
    exponent + 1,
    '0',
  );
  if (exponent === 0) {
    return { negative, whole: digits, fraction: '' };
  }
  return {
    negative,
    whole: digits.slice(0, digits.length - exponent),
    fraction: digits.slice(digits.length - exponent),
  };
}

/** Major-unit decimal string for a form field ("45.00", JPY "1500"). */
export function toMajorString(
  minorUnits: number,
  currency: string,
  exponent?: number,
): string {
  const exp = currencyExponent(currency, exponent);
  const { negative, whole, fraction } = splitMinor(minorUnits, exp);
  const sign = negative ? '-' : '';
  return fraction === '' ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/** Display string via Intl currency formatting ("$45.00", "¥1,500"). */
export function formatMoney(
  minorUnits: number,
  currency: string,
  exponent?: number,
): string {
  const exp = currencyExponent(currency, exponent);
  const { negative, whole, fraction } = splitMinor(minorUnits, exp);
  const sign = negative ? '-' : '';
  if (!/^[A-Z]{3}$/.test(currency.toUpperCase())) {
    return fraction === '' ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
  }
  const displayValue = Number(
    fraction === '' ? `${sign}${whole}` : `${sign}${whole}.${fraction}`,
  );
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  }).format(displayValue);
}
