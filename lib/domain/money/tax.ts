import { BPS_PER_WHOLE, mulBps, roundHalfUpDiv } from './round';

// Tax on a taxable base (04-architecture/06-payments §1.2: computed
// on the total taxable base, half-up). Exclusive: the base is net
// and tax is added. Inclusive: the base already contains the tax
// (gross), so the tax portion is extracted — net is the discounted
// share gross x 10000 / (10000 + bps), rounded half-up, and the tax
// is the remainder of the gross. Prices are non-negative here;
// callers pass discounted group bases, never signed lines.

export interface ComputeTaxInput {
  taxableBaseMinor: number;
  rateBps: number;
  inclusive: boolean;
}

export interface TaxBreakdown {
  taxMinor: number;
  netMinor: number;
  grossMinor: number;
}

export function computeTax(input: ComputeTaxInput): TaxBreakdown {
  const { taxableBaseMinor, rateBps, inclusive } = input;
  if (!inclusive) {
    const taxMinor = mulBps(taxableBaseMinor, rateBps);
    return {
      taxMinor,
      netMinor: taxableBaseMinor,
      grossMinor: taxableBaseMinor + taxMinor,
    };
  }
  const netMinor = Number(
    roundHalfUpDiv(
      BigInt(taxableBaseMinor) * BigInt(BPS_PER_WHOLE),
      BigInt(BPS_PER_WHOLE + rateBps),
    ),
  );
  return {
    taxMinor: taxableBaseMinor - netMinor,
    netMinor,
    grossMinor: taxableBaseMinor,
  };
}
