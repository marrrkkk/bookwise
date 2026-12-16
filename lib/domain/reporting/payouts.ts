import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import {
  loadTenantMeta,
  num,
  rangeInclusiveDays,
  toExclusiveISO,
  type ReportRange,
} from './shared';

// Payout reconciliation (§3.7, M29): succeeded payments grouped by
// provider_payout_id (plus the unpaid null group), gross minor summed,
// never averaged away. The expected payout amount has no payouts
// table in Phase 10 — payouts.sync (payments/ops.ts) audits
// `payout.mismatch` rows {payoutId, expected, found} to audit_log
// when its Σ attached payments disagrees with the Stripe payout.
// This loader reads the LATEST such audit per payout id:
//   audit present, expected != grouped gross -> 'mismatch'
//     (differenceMinor = expected - gross, signed as labelled)
//   audit present, expected == gross        -> 'matched'
//   payout id set, no audit                 -> 'unverified'
//     (labelled "Awaiting payout record")
//   no payout id                            -> 'unpaid'
// Caveat inherited from ops.ts (money-15): Stripe payout amounts are
// net of fees, so a live expected rarely equals Σ gross payments —
// the audit record is the Phase 10 source of truth until a fee-aware
// leg lands. Payments bucket by succeeded_at (created_at fallback)
// in the tenant timezone; a location filter joins visits/appointments
// for the location, mirroring the shift report.

export type PayoutGroupStatus =
  | 'unpaid'
  | 'unverified'
  | 'matched'
  | 'mismatch';

export interface PayoutGroupRow {
  payoutId: string | null;
  label: string;
  currency: string;
  grossMinor: number;
  count: number;
  status: PayoutGroupStatus;
  expectedMinor: number | null;
  differenceMinor: number | null;
}

export interface PayoutReportResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  groups: PayoutGroupRow[];
}

interface GroupRow {
  provider_payout_id: string | null;
  currency: string;
  gross_text: string;
  n: number;
}

interface MismatchAuditRow {
  payout_id: string;
  expected_text: string | null;
}

export async function getPayoutReport(
  ctx: TenantContext,
  range: ReportRange,
): Promise<PayoutReportResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);
  const locationId = range.locationId ?? null;

  const groupRows = (await ctx.db.execute(sql`
    select p.provider_payout_id as provider_payout_id,
           p.currency::text as currency,
           coalesce(sum(p.amount_minor), 0)::text as gross_text,
           count(*)::int as n
      from public.payments p
      left join public.visits v
        on v.id = p.visit_id and v.tenant_id = p.tenant_id
      left join public.appointments a
        on a.id = p.appointment_id and a.tenant_id = p.tenant_id
     where p.tenant_id = ${ctx.tenantId}
       and p.status = 'succeeded'
       and (coalesce(p.succeeded_at, p.created_at) at time zone ${meta.timezone})::date >= ${range.fromISO}::date
       and (coalesce(p.succeeded_at, p.created_at) at time zone ${meta.timezone})::date < ${toExcl}::date
       and (${locationId}::uuid is null
            or coalesce(v.location_id, a.location_id) = ${locationId})
     group by p.provider_payout_id, p.currency
     order by p.provider_payout_id nulls last, p.currency asc
  `)) as unknown as GroupRow[];

  // Latest mismatch audit per payout (sync writes one per disagreeing
  // payout per run; the newest stamp wins).
  const auditRows = (await ctx.db.execute(sql`
    select metadata ->> 'payoutId' as payout_id,
           metadata ->> 'expected' as expected_text
      from public.audit_log
     where tenant_id = ${ctx.tenantId}
       and action = 'payout.mismatch'
       and metadata ->> 'payoutId' is not null
     order by created_at desc
  `)) as unknown as MismatchAuditRow[];
  const expectedByPayout = new Map<string, number>();
  for (const row of auditRows) {
    if (!expectedByPayout.has(row.payout_id)) {
      expectedByPayout.set(row.payout_id, num(row.expected_text));
    }
  }

  const groups: PayoutGroupRow[] = groupRows.map((row) => {
    const grossMinor = num(row.gross_text);
    const payoutId = row.provider_payout_id;
    if (!payoutId) {
      return {
        payoutId: null,
        label: 'Unpaid out',
        currency: row.currency.trim(),
        grossMinor,
        count: num(row.n),
        status: 'unpaid' as const,
        expectedMinor: null,
        differenceMinor: null,
      };
    }
    const expected = expectedByPayout.get(payoutId);
    if (expected === undefined) {
      return {
        payoutId,
        label: 'Awaiting payout record',
        currency: row.currency.trim(),
        grossMinor,
        count: num(row.n),
        status: 'unverified' as const,
        expectedMinor: null,
        differenceMinor: null,
      };
    }
    const differenceMinor = expected - grossMinor;
    return {
      payoutId,
      label: payoutId,
      currency: row.currency.trim(),
      grossMinor,
      count: num(row.n),
      status: (differenceMinor === 0
        ? 'matched'
        : 'mismatch') as PayoutGroupStatus,
      expectedMinor: expected,
      differenceMinor,
    };
  });

  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    groups,
  };
}
