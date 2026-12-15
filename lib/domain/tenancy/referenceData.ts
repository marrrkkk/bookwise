import { sql } from 'drizzle-orm';
import type { Tx } from './context';

// Seeded reference-data readers for the create-workspace form (P8):
// tenant creation must only offer time zones / currencies that exist
// (createTenant re-validates inside its transaction). The caller owns
// the transaction (the (app) page passes the privileged tx — a signed
// -in user with no tenant has no withTenant context yet; see the
// eslint carve-out + lib/db/privileged.ts sanctioned-use list).

export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
}

export interface ReferenceData {
  timeZones: string[];
  currencies: CurrencyOption[];
}

export async function listTimeZones(executor: Tx): Promise<string[]> {
  const rows = (await executor.execute(sql`
    select name from public.time_zones order by name
  `)) as unknown as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

export async function listCurrencies(
  executor: Tx,
): Promise<CurrencyOption[]> {
  const rows = (await executor.execute(sql`
    select code::text as code, name, symbol
      from public.currencies
     order by code
  `)) as unknown as Array<{ code: string; name: string; symbol: string }>;
  // char(3) can pad short codes; codes are 3 letters by check constraint.
  return rows.map((row) => ({
    code: row.code.trim(),
    name: row.name,
    symbol: row.symbol,
  }));
}

export async function listReferenceData(
  executor: Tx,
): Promise<ReferenceData> {
  return {
    timeZones: await listTimeZones(executor),
    currencies: await listCurrencies(executor),
  };
}
