import { describe, expect, it } from 'vitest';
import {
  allocateDiscount,
  type DiscountInput,
} from '../../lib/domain/money/discount';
import {
  mulBps,
  percentOf,
  roundHalfUpDiv,
} from '../../lib/domain/money/round';
import { computeTax } from '../../lib/domain/money/tax';
import {
  computeVisitTotals,
  type LineForTotals,
  type TipInput,
} from '../../lib/domain/money/totals';

// lib/domain/money (Phase 9 M2): integer-minor arithmetic only.
// Matrix §5 money-01..04 (+ money-05 via lint) and P9 tip leg.

function makeRandInt(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound: number) => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return bound <= 0 ? 0 : state % bound;
  };
}

function pick<T>(
  randInt: (bound: number) => number,
  values: readonly T[],
): T {
  return values[randInt(values.length)] as T;
}

function sumMinor(values: readonly number[]): number {
  return values.reduce((sumMinor, valueMinor) => sumMinor + valueMinor, 0);
}

describe('money-01 property (10,000 seeded cases)', () => {
  it('Σlines − discount + tip + exclusive tax == total, exactly', () => {
    const randInt = makeRandInt(2654435769);
    const taxRates = [0, 500, 825, 2000] as const;
    const kinds = ['service', 'addon', 'manual', 'other'] as const;
    for (let caseIndex = 0; caseIndex < 10000; caseIndex += 1) {
      const lines: LineForTotals[] = [];
      const lineCount = randInt(6);
      for (let i = 0; i < lineCount; i += 1) {
        const line: LineForTotals = {
          kind: pick(randInt, kinds),
          amountMinor: randInt(100001),
        };
        if (randInt(3) !== 0) {
          line.taxRateBps = pick(randInt, taxRates);
        }
        lines.push(line);
      }
      const eligibleBaseMinor = sumMinor(
        lines.map((line) => line.amountMinor),
      );
      if (eligibleBaseMinor > 0 && randInt(3) === 0) {
        lines.push({
          kind: 'deposit_applied',
          amountMinor: -(randInt(eligibleBaseMinor) + 1),
        });
      }
      let discount: DiscountInput | null = null;
      const discountRoll = randInt(3);
      if (discountRoll === 1) {
        discount = { kind: 'percent', bps: randInt(10001) };
      } else if (discountRoll === 2) {
        discount = { kind: 'fixed', amountMinor: randInt(150001) };
      }
      let tip: TipInput | null = null;
      const tipRoll = randInt(4);
      if (tipRoll === 1 || tipRoll === 3) {
        tip = { kind: 'percent', bps: randInt(3001) };
      } else if (tipRoll === 2) {
        tip = { kind: 'fixed', amountMinor: randInt(5001) };
      }
      const taxInclusive = randInt(2) === 1;
      const totals = computeVisitTotals({
        lines,
        discount,
        tip,
        tipOnTotal: randInt(2) === 1,
        defaultTaxRateBps: pick(randInt, taxRates),
        taxInclusive,
      });
      const sumLinesMinor = sumMinor(
        lines.map((line) => line.amountMinor),
      );
      expect(totals.subtotalMinor).toBe(sumLinesMinor);
      expect(sumMinor(totals.lineAllocations)).toBe(totals.discountMinor);
      expect(sumMinor(totals.lineTaxes)).toBe(totals.taxMinor);
      expect(totals.totalMinor).toBe(
        sumLinesMinor -
          totals.discountMinor +
          totals.tipMinor +
          (taxInclusive ? 0 : totals.taxMinor),
      );
      expect(totals.discountMinor).toBeGreaterThanOrEqual(0);
      expect(totals.taxMinor).toBeGreaterThanOrEqual(0);
      expect(totals.tipMinor).toBeGreaterThanOrEqual(0);
      lines.forEach((line, index) => {
        expect(totals.lineAllocations[index]).toBeGreaterThanOrEqual(0);
        expect(totals.lineTaxes[index]).toBeGreaterThanOrEqual(0);
        if (line.kind === 'deposit_applied' || line.amountMinor <= 0) {
          expect(totals.lineAllocations[index]).toBe(0);
          expect(totals.lineTaxes[index]).toBe(0);
        } else {
          expect(totals.lineAllocations[index]).toBeLessThanOrEqual(
            line.amountMinor,
          );
        }
      });
    }
  });
});

describe('money-02 discount allocation', () => {
  it('percent total on the whole base, remainder to largest share', () => {
    // Base 606 at 10% -> total 61 (60.6 half-up). Floors 10/20/30
    // leave 1 penny; largest fractional remainder is line 3.
    const allocations = allocateDiscount(
      [
        { amountMinor: 101 },
        { amountMinor: 202 },
        { amountMinor: 303 },
      ],
      { kind: 'percent', bps: 1000 },
    );
    expect(allocations).toEqual([10, 20, 31]);
    expect(sumMinor(allocations)).toBe(61);
  });

  it('exact shares stay exact', () => {
    expect(
      allocateDiscount(
        [{ amountMinor: 100 }, { amountMinor: 100 }, { amountMinor: 100 }],
        { kind: 'percent', bps: 1000 },
      ),
    ).toEqual([10, 10, 10]);
    expect(
      allocateDiscount([{ amountMinor: 10000 }], {
        kind: 'percent',
        bps: 1500,
      }),
    ).toEqual([1500]);
  });

  it('tie on remainder goes to the earlier (equal-largest) line', () => {
    expect(
      allocateDiscount(
        [{ amountMinor: 100 }, { amountMinor: 100 }],
        { kind: 'fixed', amountMinor: 1 },
      ),
    ).toEqual([1, 0]);
  });

  it('fixed larger than one line apportions pro-rata', () => {
    // Shares of 5000 over base 10100: 49.50.. and 4950.49..; the
    // leftover penny goes to line 1 (larger fractional remainder).
    const allocations = allocateDiscount(
      [{ amountMinor: 100 }, { amountMinor: 10000 }],
      { kind: 'fixed', amountMinor: 5000 },
    );
    expect(allocations).toEqual([50, 4950]);
    expect(sumMinor(allocations)).toBe(5000);
  });

  it('fixed larger than the subtotal caps at the subtotal', () => {
    expect(
      allocateDiscount(
        [{ amountMinor: 100 }, { amountMinor: 200 }],
        { kind: 'fixed', amountMinor: 1000 },
      ),
    ).toEqual([100, 200]);
  });

  it('zero base, empty lines and non-positive lines allocate zero', () => {
    expect(allocateDiscount([], { kind: 'percent', bps: 1000 })).toEqual([]);
    expect(
      allocateDiscount([{ amountMinor: 0 }, { amountMinor: 0 }], {
        kind: 'fixed',
        amountMinor: 100,
      }),
    ).toEqual([0, 0]);
    expect(
      allocateDiscount(
        [{ amountMinor: -2000 }, { amountMinor: 10000 }],
        { kind: 'fixed', amountMinor: 1000 },
      ),
    ).toEqual([0, 1000]);
  });

  it('allocations sum to the effective total over seeded cases', () => {
    const randInt = makeRandInt(97);
    for (let caseIndex = 0; caseIndex < 2000; caseIndex += 1) {
      const lines: { amountMinor: number }[] = [];
      const lineCount = 1 + randInt(5);
      for (let i = 0; i < lineCount; i += 1) {
        lines.push({ amountMinor: randInt(100001) });
      }
      const baseMinor = sumMinor(lines.map((line) => line.amountMinor));
      const discount: DiscountInput =
        randInt(2) === 0
          ? { kind: 'percent', bps: randInt(10001) }
          : { kind: 'fixed', amountMinor: randInt(150001) };
      const expectedMinor =
        discount.kind === 'percent'
          ? mulBps(baseMinor, discount.bps)
          : Math.min(discount.amountMinor, baseMinor);
      const allocations = allocateDiscount(lines, discount);
      expect(allocations).toHaveLength(lines.length);
      expect(sumMinor(allocations)).toBe(expectedMinor);
      allocations.forEach((allocationMinor, index) => {
        expect(allocationMinor).toBeGreaterThanOrEqual(0);
        expect(allocationMinor).toBeLessThanOrEqual(
          lines[index]?.amountMinor ?? 0,
        );
      });
    }
  });
});

describe('money-03 tax inclusive vs exclusive', () => {
  it('same net, same tax, same gross in both modes', () => {
    const cases = [
      { baseMinor: 10000, rateBps: 1000, taxMinor: 1000 },
      { baseMinor: 20000, rateBps: 2000, taxMinor: 4000 },
      { baseMinor: 10000, rateBps: 500, taxMinor: 500 },
      { baseMinor: 10000, rateBps: 825, taxMinor: 825 },
      { baseMinor: 4500, rateBps: 1000, taxMinor: 450 },
      { baseMinor: 10000, rateBps: 0, taxMinor: 0 },
    ] as const;
    for (const testCase of cases) {
      const grossMinor = testCase.baseMinor + testCase.taxMinor;
      expect(
        computeTax({
          taxableBaseMinor: testCase.baseMinor,
          rateBps: testCase.rateBps,
          inclusive: false,
        }),
      ).toEqual({
        taxMinor: testCase.taxMinor,
        netMinor: testCase.baseMinor,
        grossMinor,
      });
      expect(
        computeTax({
          taxableBaseMinor: grossMinor,
          rateBps: testCase.rateBps,
          inclusive: true,
        }),
      ).toEqual({
        taxMinor: testCase.taxMinor,
        netMinor: testCase.baseMinor,
        grossMinor,
      });
      const exclusiveTotals = computeVisitTotals({
        lines: [
          {
            kind: 'service',
            amountMinor: testCase.baseMinor,
            taxRateBps: testCase.rateBps,
          },
        ],
        tip: null,
        tipOnTotal: false,
        defaultTaxRateBps: testCase.rateBps,
        taxInclusive: false,
      });
      const inclusiveTotals = computeVisitTotals({
        lines: [
          {
            kind: 'service',
            amountMinor: grossMinor,
            taxRateBps: testCase.rateBps,
          },
        ],
        tip: null,
        tipOnTotal: false,
        defaultTaxRateBps: testCase.rateBps,
        taxInclusive: true,
      });
      expect(exclusiveTotals.taxMinor).toBe(testCase.taxMinor);
      expect(exclusiveTotals.totalMinor).toBe(grossMinor);
      expect(inclusiveTotals.taxMinor).toBe(testCase.taxMinor);
      expect(inclusiveTotals.totalMinor).toBe(grossMinor);
    }
  });
});

describe('money-04 half-up rounding', () => {
  it('mulBps rounds half up at exactly .5 minor', () => {
    expect(mulBps(1, 5000)).toBe(1);
    expect(mulBps(3, 5000)).toBe(2);
    expect(mulBps(2, 2500)).toBe(1);
    expect(mulBps(5, 3300)).toBe(2);
    expect(mulBps(10000, 825)).toBe(825);
    expect(mulBps(0, 9999)).toBe(0);
    expect(percentOf(5, 3300)).toBe(2);
  });

  it('just below half rounds down', () => {
    expect(mulBps(1, 4999)).toBe(0);
  });

  it('roundHalfUpDiv handles halves, thirds and negatives', () => {
    expect(roundHalfUpDiv(5n, 2n)).toBe(3n);
    expect(roundHalfUpDiv(4n, 2n)).toBe(2n);
    expect(roundHalfUpDiv(1n, 3n)).toBe(0n);
    expect(roundHalfUpDiv(2n, 3n)).toBe(1n);
    expect(roundHalfUpDiv(-5n, 2n)).toBe(-3n);
    expect(() => roundHalfUpDiv(1n, 0n)).toThrow(RangeError);
  });

  it('inclusive tax at the 50.5 net boundary rounds half up', () => {
    // Gross 101 at 100% inclusive: net 50.5 -> 51, tax 50.
    expect(
      computeTax({ taxableBaseMinor: 101, rateBps: 10000, inclusive: true }),
    ).toEqual({ taxMinor: 50, netMinor: 51, grossMinor: 101 });
    expect(
      computeTax({ taxableBaseMinor: 1, rateBps: 5000, inclusive: false }),
    ).toEqual({ taxMinor: 1, netMinor: 1, grossMinor: 2 });
  });
});

describe('computeVisitTotals bases', () => {
  it('taxes the total base per rate group, not per line', () => {
    // Per line: each 1 at 50% would round to 1 (sum 2). On the
    // total base 2 the tax is 1, allocated to the first line.
    const totals = computeVisitTotals({
      lines: [
        { kind: 'service', amountMinor: 1, taxRateBps: 5000 },
        { kind: 'service', amountMinor: 1, taxRateBps: 5000 },
      ],
      tip: null,
      tipOnTotal: false,
      defaultTaxRateBps: 5000,
      taxInclusive: false,
    });
    expect(totals.taxMinor).toBe(1);
    expect(totals.lineTaxes).toEqual([1, 0]);
    expect(totals.totalMinor).toBe(3);
  });

  it('groups mixed rates and applies the default rate', () => {
    const totals = computeVisitTotals({
      lines: [
        { kind: 'service', amountMinor: 10000, taxRateBps: 1000 },
        { kind: 'addon', amountMinor: 10000, taxRateBps: 2000 },
        { kind: 'manual', amountMinor: 10000 },
      ],
      tip: null,
      tipOnTotal: false,
      defaultTaxRateBps: 825,
      taxInclusive: false,
    });
    expect(totals.taxMinor).toBe(3825);
    expect(totals.lineTaxes).toEqual([1000, 2000, 825]);
    expect(totals.totalMinor).toBe(33825);
  });

  it('excludes deposit_applied from discount, tax and tip bases', () => {
    const totals = computeVisitTotals({
      lines: [
        { kind: 'service', amountMinor: 10000, taxRateBps: 1000 },
        { kind: 'deposit_applied', amountMinor: -2000 },
      ],
      discount: { kind: 'fixed', amountMinor: 1000 },
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 1000,
      taxInclusive: false,
    });
    expect(totals.subtotalMinor).toBe(8000);
    expect(totals.lineAllocations).toEqual([1000, 0]);
    expect(totals.lineTaxes).toEqual([900, 0]);
    expect(totals.tipMinor).toBe(1800);
    expect(totals.totalMinor).toBe(9700);
  });

  it('empty visit totals to zero', () => {
    const totals = computeVisitTotals({
      lines: [],
      discount: { kind: 'percent', bps: 1000 },
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 825,
      taxInclusive: false,
    });
    expect(totals).toEqual({
      subtotalMinor: 0,
      discountMinor: 0,
      taxMinor: 0,
      tipMinor: 0,
      totalMinor: 0,
      lineAllocations: [],
      lineTaxes: [],
    });
  });
});

describe('P9 tip is not taxed', () => {
  const serviceLine = {
    kind: 'service',
    amountMinor: 10000,
    taxRateBps: 1000,
  } as const;

  it('percent tip on the pre-tax discounted subtotal', () => {
    // If the tip were taxed, tax would be 1200; it stays 1000.
    const totals = computeVisitTotals({
      lines: [serviceLine],
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 1000,
      taxInclusive: false,
    });
    expect(totals.tipMinor).toBe(2000);
    expect(totals.taxMinor).toBe(1000);
    expect(totals.totalMinor).toBe(13000);
  });

  it('tipOnTotal bases the tip on subtotal + tax', () => {
    const totals = computeVisitTotals({
      lines: [serviceLine],
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: true,
      defaultTaxRateBps: 1000,
      taxInclusive: false,
    });
    expect(totals.tipMinor).toBe(2200);
    expect(totals.taxMinor).toBe(1000);
    expect(totals.totalMinor).toBe(13200);
  });

  it('fixed tip does not enter the tax base', () => {
    const totals = computeVisitTotals({
      lines: [serviceLine],
      tip: { kind: 'fixed', amountMinor: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 1000,
      taxInclusive: false,
    });
    expect(totals.tipMinor).toBe(2000);
    expect(totals.taxMinor).toBe(1000);
    expect(totals.totalMinor).toBe(13000);
  });

  it('percent tip is computed on the discounted subtotal', () => {
    const totals = computeVisitTotals({
      lines: [serviceLine],
      discount: { kind: 'percent', bps: 1000 },
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 1000,
      taxInclusive: false,
    });
    expect(totals.discountMinor).toBe(1000);
    expect(totals.taxMinor).toBe(900);
    expect(totals.tipMinor).toBe(1800);
    expect(totals.totalMinor).toBe(11700);
  });

  it('inclusive: tip on the net amount, tax stays inside the gross', () => {
    const totals = computeVisitTotals({
      lines: [{ kind: 'service', amountMinor: 11000, taxRateBps: 1000 }],
      tip: { kind: 'percent', bps: 2000 },
      tipOnTotal: false,
      defaultTaxRateBps: 1000,
      taxInclusive: true,
    });
    expect(totals.taxMinor).toBe(1000);
    expect(totals.tipMinor).toBe(2000);
    expect(totals.totalMinor).toBe(13000);
  });
});
