import { mulBps } from './round';

// Discount allocation (04-architecture/06-payments §1.2): allocated
// proportionally across lines so allocations always sum exactly to
// the discount total. Blueprint wording is "the remainder assigned
// to the largest line"; implemented here as the largest-remainder
// method — floor each pro-rata share, then hand the leftover pennies
// one each to the largest fractional remainders (ties: weight
// descending, then lowest index). The largest line therefore wins
// ties, but leftover pennies are not all dumped on one line.
//
// Percent totals are computed once on the whole base (mulBps on the
// sum, not per line) for the same reason tax is computed on the
// total taxable base: per-line rounding would drift the total.
// Fixed totals are capped at the base, and no allocation ever
// exceeds its line amount (water-fill below).

export type DiscountInput =
  | { kind: 'percent'; bps: number }
  | { kind: 'fixed'; amountMinor: number };

export interface DiscountLine {
  amountMinor: number;
}

interface Share {
  index: number;
  weightMinor: number;
  floorMinor: number;
  remainderMinor: bigint;
}

function largestRemainderShares(
  totalMinor: number,
  weightsMinor: readonly number[],
): Share[] {
  const baseMinor = weightsMinor.reduce(
    (sumMinor, weightMinor) => sumMinor + weightMinor,
    0,
  );
  if (totalMinor <= 0 || baseMinor <= 0) {
    return weightsMinor.map((weightMinor, index) => ({
      index,
      weightMinor,
      floorMinor: 0,
      remainderMinor: 0n,
    }));
  }
  const denominator = BigInt(baseMinor);
  const shares = weightsMinor.map((weightMinor, index) => {
    const numerator = BigInt(totalMinor) * BigInt(weightMinor);
    return {
      index,
      weightMinor,
      floorMinor: Number(numerator / denominator),
      remainderMinor: numerator % denominator,
    };
  });
  let leftoverMinor =
    totalMinor -
    shares.reduce((sumMinor, share) => sumMinor + share.floorMinor, 0);
  const ranked = [...shares].sort((a, b) => {
    if (a.remainderMinor !== b.remainderMinor) {
      return a.remainderMinor > b.remainderMinor ? -1 : 1;
    }
    if (a.weightMinor !== b.weightMinor) {
      return b.weightMinor - a.weightMinor;
    }
    return a.index - b.index;
  });
  for (const entry of ranked) {
    if (leftoverMinor <= 0) break;
    entry.floorMinor += 1;
    leftoverMinor -= 1;
  }
  return shares;
}

// Water-fill: if a pro-rata share would exceed its line (capacity),
// fix that line at its capacity and redistribute the remainder over
// the still-open lines. With the caller capping the total at the
// base this can only trigger at exact equality, but the loop keeps
// the per-line cap true by construction for any total.
function allocateCapped(
  totalMinor: number,
  capacitiesMinor: readonly number[],
): number[] {
  const allocationsMinor = capacitiesMinor.map(() => 0);
  let pendingMinor = totalMinor;
  let openIndices: number[] = [];
  capacitiesMinor.forEach((capacityMinor, index) => {
    if (capacityMinor > 0) openIndices.push(index);
  });
  while (pendingMinor > 0 && openIndices.length > 0) {
    const openWeightsMinor = openIndices.map(
      (index) => capacitiesMinor[index] ?? 0,
    );
    const openBaseMinor = openWeightsMinor.reduce(
      (sumMinor, weightMinor) => sumMinor + weightMinor,
      0,
    );
    if (pendingMinor >= openBaseMinor) {
      openIndices.forEach((index, position) => {
        allocationsMinor[index] = openWeightsMinor[position] ?? 0;
      });
      pendingMinor -= openBaseMinor;
      break;
    }
    const shares = largestRemainderShares(pendingMinor, openWeightsMinor);
    const cappedPositions = new Set<number>();
    shares.forEach((share, position) => {
      if (share.floorMinor > (openWeightsMinor[position] ?? 0)) {
        cappedPositions.add(position);
      }
    });
    if (cappedPositions.size === 0) {
      openIndices.forEach((index, position) => {
        allocationsMinor[index] = shares[position]?.floorMinor ?? 0;
      });
      pendingMinor = 0;
    } else {
      openIndices.forEach((index, position) => {
        if (cappedPositions.has(position)) {
          const capacityMinor = openWeightsMinor[position] ?? 0;
          allocationsMinor[index] = capacityMinor;
          pendingMinor -= capacityMinor;
        }
      });
      openIndices = openIndices.filter(
        (_, position) => !cappedPositions.has(position),
      );
    }
  }
  return allocationsMinor;
}

/**
 * Pro-rata discount allocations, aligned with `lines` and summing
 * exactly to the effective discount total: the percent total (or
 * the fixed amount) capped at the sum of positive line amounts.
 * Non-positive lines (e.g. a negative deposit_applied line passed
 * in by a caller) receive 0 and contribute nothing to the base;
 * zero base yields all zeros, and empty input yields [].
 * bps is expected in 0..10000 and fixed amounts >= 0 (schema
 * checks); out-of-range values are clamped so the sum invariant
 * above always holds.
 */
export function allocateDiscount(
  lines: readonly DiscountLine[],
  discount: DiscountInput,
): number[] {
  const capacitiesMinor = lines.map((line) =>
    line.amountMinor > 0 ? line.amountMinor : 0,
  );
  const baseMinor = capacitiesMinor.reduce(
    (sumMinor, capacityMinor) => sumMinor + capacityMinor,
    0,
  );
  if (lines.length === 0 || baseMinor === 0) {
    return lines.map(() => 0);
  }
  const requestedMinor =
    discount.kind === 'percent'
      ? mulBps(baseMinor, discount.bps)
      : discount.amountMinor;
  const totalMinor = Math.min(Math.max(requestedMinor, 0), baseMinor);
  return allocateCapped(totalMinor, capacitiesMinor);
}
