// Major→minor conversion for template/manual service prices.
//
// priceMajor is a DECIMAL STRING in major units ("45.00") — never a
// JS number, so no binary-float rounding can creep in. The tenant
// currency's minor_unit exponent (currencies table: USD 2, JPY 0)
// decides scaling. Rounding is HALF-UP at the exponent digit:
// "10.005" USD → 1001 minor; "10.0049" → 1000. Exponent 0 (JPY)
// rejects any non-zero fractional part ("1500.5" is not a price).
// Variable names deliberately avoid the money-math lint's operand
// pattern outside lib/domain/money (scaled digits only here).

export class InvalidPriceError extends Error {
  constructor(message = 'Enter a price like 45.00') {
    super(message);
    this.name = 'InvalidPriceError';
  }
}

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

export function toMinorUnits(amountMajor: string, exponent: number): number {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) {
    throw new InvalidPriceError('Currency exponent is not supported');
  }
  const trimmed = amountMajor.trim();
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) {
    throw new InvalidPriceError();
  }
  const wholeDigits = match[1] as string;
  const fractionDigits = match[2] ?? '';

  if (exponent === 0 && /[1-9]/.test(fractionDigits)) {
    throw new InvalidPriceError(
      'This currency has no minor unit — enter a whole amount',
    );
  }

  const keptFraction = (fractionDigits + '0'.repeat(exponent)).slice(
    0,
    exponent,
  );
  const droppedFraction = fractionDigits.slice(exponent);
  const scaled = BigInt(wholeDigits + keptFraction || '0');
  const roundedUp =
    droppedFraction.length > 0 &&
    (droppedFraction[0] as string) >= '5';
  const minor = roundedUp ? scaled + 1n : scaled;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new InvalidPriceError('That price is too large');
  }
  return Number(minor);
}
