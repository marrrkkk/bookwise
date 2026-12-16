// Pure integer rounding for money (04-architecture/06-payments §1.2).
// Amounts are integer minor units; products are bigint so bps x minor
// can never drift through binary floats. Formatting stays in
// lib/format/money.ts — this module only produces the integers.

export const BPS_PER_WHOLE = 10000;

const BPS_DENOMINATOR = 10000n;

/**
 * Half-up integer division. Denominator must be positive (RangeError).
 * Negative numerators round symmetrically by magnitude (half away
 * from zero), so callers pass magnitudes: money amounts here are
 * non-negative, and signed lines (deposit_applied) are excluded from
 * bases by callers before any division.
 */
export function roundHalfUpDiv(
  numerator: bigint,
  denominator: bigint,
): bigint {
  if (denominator <= 0n) {
    throw new RangeError('roundHalfUpDiv: denominator must be positive');
  }
  if (numerator < 0n) {
    return -roundHalfUpDiv(-numerator, denominator);
  }
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

/**
 * Basis-point share of a minor-unit amount, half-up:
 * round(amountMinor x bps / 10000) via bigint. Non-integer inputs
 * throw (BigInt conversion) — there is no float path into money.
 */
export function mulBps(amountMinor: number, bps: number): number {
  const product = BigInt(amountMinor) * BigInt(bps);
  return Number(roundHalfUpDiv(product, BPS_DENOMINATOR));
}

/** Alias for mulBps (bps still means basis points, 10000 = 100%). */
export function percentOf(amountMinor: number, bps: number): number {
  return mulBps(amountMinor, bps);
}
