import { allocateDiscount, type DiscountInput } from './discount';
import { mulBps } from './round';
import { computeTax } from './tax';

// Visit totals (04-architecture/06-payments §5, 07-workflows/03
// §4.2-4.3). Pure: the client preview and the server finalisation
// recompute through this one function (money-01/10).
//
// Semantics:
// - subtotalMinor is the sum of ALL lines, including a negative
//   deposit_applied line. (visits.subtotal_minor's DB trigger
//   excludes deposit_applied lines — M5 persistence reconciles
//   the two shapes; see the Phase 9 M2 report.)
// - Discount and tax apply only to eligible lines: positive
//   amountMinor and kind !== 'deposit_applied'. Other negative
//   credit lines (package/gift, Phase 11) likewise stay out of
//   the bases and only reduce the subtotal.
// - Tax is computed per (rateBps, inclusive) group on the group's
//   discounted base — the per-rate generalisation of "tax on the
//   total taxable base" — then summed. lineTaxes allocates each
//   group's tax back across its lines pro-rata to discounted
//   amounts, so lineTaxes always sums to taxMinor (valid rates).
// - Tip is never taxed. Its percent base is the discounted NET
//   charges (pre-tax subtotal after discount, deposit excluded),
//   or that base plus the tax when tipOnTotal is set. For
//   inclusive groups the charges are gross, so the net base is
//   the discounted charges minus the inclusive tax portion.
// - totalMinor adds only exclusive tax: inclusive tax is already
//   inside the line amounts, so adding it would double-count.
//   Hence Σlines − discount + tip + exclusiveTax == total.

export interface LineForTotals {
  kind: string;
  amountMinor: number;
  taxRateBps?: number;
  // Per-line inclusive override (tax_rates.is_inclusive is per
  // rate); falls back to the call's taxInclusive when absent.
  taxInclusive?: boolean;
}

export type TipInput =
  { kind: 'percent'; bps: number } | { kind: 'fixed'; amountMinor: number };

export interface ComputeVisitTotalsInput {
  lines: readonly LineForTotals[];
  discount?: DiscountInput | null;
  // Phase 9 M5 additive: discount_codes.applies_to='services' restricts
  // the discount base/allocation to these line kinds. Tax and tip
  // eligibility are unchanged. Absent = every eligible line (legacy).
  discountEligibleKinds?: readonly string[];
  tip: TipInput | null;
  tipOnTotal: boolean;
  defaultTaxRateBps: number;
  taxInclusive: boolean;
}

export interface VisitTotals {
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  tipMinor: number;
  totalMinor: number;
  lineAllocations: number[];
  lineTaxes: number[];
}

interface TaxGroup {
  rateBps: number;
  inclusive: boolean;
  lineIndices: number[];
  discountedAmountsMinor: number[];
}

function sumMinor(values: readonly number[]): number {
  return values.reduce((sumMinor, valueMinor) => sumMinor + valueMinor, 0);
}

export function computeVisitTotals(
  input: ComputeVisitTotalsInput,
): VisitTotals {
  const subtotalMinor = sumMinor(input.lines.map((line) => line.amountMinor));
  const eligible = input.lines.map(
    (line) => line.amountMinor > 0 && line.kind !== 'deposit_applied',
  );
  const eligibleLines = input.lines
    .filter((_, index) => eligible[index])
    .map((line) => ({ amountMinor: line.amountMinor }));
  const discountEligible = input.lines.map(
    (line, index) =>
      eligible[index] === true &&
      (input.discountEligibleKinds === undefined ||
        input.discountEligibleKinds.includes(line.kind)),
  );
  const discountLines = input.lines
    .filter((_, index) => discountEligible[index])
    .map((line) => ({ amountMinor: line.amountMinor }));
  const eligibleAllocations = input.discount
    ? allocateDiscount(discountLines, input.discount)
    : discountLines.map(() => 0);

  const lineAllocations = input.lines.map(() => 0);
  let eligibleCursor = 0;
  input.lines.forEach((_, index) => {
    if (discountEligible[index]) {
      lineAllocations[index] = eligibleAllocations[eligibleCursor] ?? 0;
      eligibleCursor += 1;
    }
  });
  const discountMinor = sumMinor(eligibleAllocations);
  const discountedChargesMinor =
    sumMinor(eligibleLines.map((line) => line.amountMinor)) - discountMinor;

  const groups = new Map<string, TaxGroup>();
  input.lines.forEach((line, index) => {
    if (!eligible[index]) return;
    const rateBps = line.taxRateBps ?? input.defaultTaxRateBps;
    const inclusive = line.taxInclusive ?? input.taxInclusive;
    const key = `${rateBps}|${inclusive ? 'inclusive' : 'exclusive'}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        rateBps,
        inclusive,
        lineIndices: [],
        discountedAmountsMinor: [],
      };
      groups.set(key, group);
    }
    group.lineIndices.push(index);
    group.discountedAmountsMinor.push(
      line.amountMinor - (lineAllocations[index] ?? 0),
    );
  });

  const lineTaxes = input.lines.map(() => 0);
  let taxMinor = 0;
  let inclusiveTaxMinor = 0;
  for (const group of groups.values()) {
    const breakdown = computeTax({
      taxableBaseMinor: sumMinor(group.discountedAmountsMinor),
      rateBps: group.rateBps,
      inclusive: group.inclusive,
    });
    taxMinor += breakdown.taxMinor;
    if (group.inclusive) {
      inclusiveTaxMinor += breakdown.taxMinor;
    }
    const groupTaxAllocations = allocateDiscount(
      group.discountedAmountsMinor.map((amountMinor) => ({ amountMinor })),
      { kind: 'fixed', amountMinor: breakdown.taxMinor },
    );
    group.lineIndices.forEach((lineIndex, position) => {
      lineTaxes[lineIndex] = groupTaxAllocations[position] ?? 0;
    });
  }
  const exclusiveTaxMinor = taxMinor - inclusiveTaxMinor;
  const netDiscountedChargesMinor = discountedChargesMinor - inclusiveTaxMinor;

  let tipMinor = 0;
  const tip = input.tip;
  if (tip?.kind === 'fixed') {
    tipMinor = Math.max(0, tip.amountMinor);
  } else if (tip?.kind === 'percent') {
    const tipBaseMinor = input.tipOnTotal
      ? netDiscountedChargesMinor + taxMinor
      : netDiscountedChargesMinor;
    tipMinor = mulBps(tipBaseMinor, tip.bps);
  }

  const totalMinor =
    subtotalMinor - discountMinor + exclusiveTaxMinor + tipMinor;
  return {
    subtotalMinor,
    discountMinor,
    taxMinor,
    tipMinor,
    totalMinor,
    lineAllocations,
    lineTaxes,
  };
}
