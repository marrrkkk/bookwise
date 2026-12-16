import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import {
  bpsOf,
  loadTenantMeta,
  num,
  rangeInclusiveDays,
  roundAverage,
  toExclusiveISO,
  type ReportRange,
} from './shared';

// Revenue report (§3.2, M7–M14): gross (M7, finalised_at not null —
// see insights.ts R2 note), refunds in period (M8 = M7 − refunds),
// fees income (M10: succeeded fee payments), tax/tips/discounts
// (M11–M13 from visit snapshots), average visit value (M14), and the
// by-service (M9, visit_lines snapshot description), by-staff and
// by-location splits. All bucketing is the tenant timezone; a
// location range filters every leg (refunds/fees via their
// visit/appointment location, mirroring the shift report).
// Base tables throughout (the MV path lives in series.ts only).

export interface RevenueSplitRow {
  label: string;
  totalMinor: number;
  visits: number;
}

export interface RevenueReportResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  grossMinor: number;
  refundsMinor: number;
  netMinor: number;
  visitCount: number;
  averageVisitValueMinor: number;
  taxMinor: number;
  tipMinor: number;
  discountMinor: number;
  feesIncomeMinor: number;
  byService: RevenueSplitRow[];
  byStaff: RevenueSplitRow[];
  byLocation: RevenueSplitRow[];
}

interface TotalsRow {
  gross_text: string;
  visit_count: number;
  tax_text: string;
  tip_text: string;
  discount_text: string;
}

interface SplitRow {
  label: string | null;
  total_text: string;
  visits: number;
}

export async function getRevenueReport(
  ctx: TenantContext,
  range: ReportRange,
): Promise<RevenueReportResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);
  const locationId = range.locationId ?? null;
  const tz = meta.timezone;

  const totalsRows = (await ctx.db.execute(sql`
    select coalesce(sum(v.total_minor), 0)::text as gross_text,
           count(*)::int as visit_count,
           coalesce(sum(v.tax_minor), 0)::text as tax_text,
           coalesce(sum(v.tip_minor), 0)::text as tip_text,
           coalesce(sum(v.discount_minor), 0)::text as discount_text
      from public.visits v
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
  `)) as unknown as TotalsRow[];
  const totals = totalsRows[0];
  const grossMinor = num(totals?.gross_text);
  const visitCount = num(totals?.visit_count);

  const refundFeeRows = (await ctx.db.execute(sql`
    select
      (select coalesce(sum(r.amount_minor), 0)::text
         from public.refunds r
         join public.payments p
           on p.id = r.payment_id and p.tenant_id = r.tenant_id
         join public.visits v
           on v.id = p.visit_id and v.tenant_id = r.tenant_id
        where r.tenant_id = ${ctx.tenantId}
          and r.status = 'succeeded'
          and (coalesce(r.succeeded_at, r.created_at) at time zone ${tz})::date >= ${range.fromISO}::date
          and (coalesce(r.succeeded_at, r.created_at) at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or v.location_id = ${locationId})) as refunds_text,
      (select coalesce(sum(p.amount_minor), 0)::text
         from public.payments p
         left join public.visits v
           on v.id = p.visit_id and v.tenant_id = p.tenant_id
         left join public.appointments a
           on a.id = p.appointment_id and a.tenant_id = p.tenant_id
        where p.tenant_id = ${ctx.tenantId}
          and p.status = 'succeeded'
          and p.kind in ('no_show_fee', 'late_cancellation_fee')
          and (coalesce(p.succeeded_at, p.created_at) at time zone ${tz})::date >= ${range.fromISO}::date
          and (coalesce(p.succeeded_at, p.created_at) at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null
               or coalesce(v.location_id, a.location_id) = ${locationId})) as fees_text
  `)) as unknown as Array<{ refunds_text: string; fees_text: string }>;
  const refundsMinor = num(refundFeeRows[0]?.refunds_text);

  const byServiceRows = (await ctx.db.execute(sql`
    select vl.description as label,
           coalesce(sum(vl.amount_minor), 0)::text as total_text,
           count(distinct v.id)::int as visits
      from public.visit_lines vl
      join public.visits v
        on v.id = vl.visit_id and v.tenant_id = vl.tenant_id
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and vl.kind in ('service', 'addon')
       and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by vl.description
     order by sum(vl.amount_minor) desc, vl.description asc
  `)) as unknown as SplitRow[];

  const byStaffRows = (await ctx.db.execute(sql`
    select m.display_name as label,
           coalesce(sum(v.total_minor), 0)::text as total_text,
           count(*)::int as visits
      from public.visits v
      left join public.staff_profiles sp
        on sp.id = v.staff_profile_id and sp.tenant_id = v.tenant_id
      left join public.members m
        on m.id = sp.member_id and m.tenant_id = v.tenant_id
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by m.display_name
     order by sum(v.total_minor) desc, m.display_name asc nulls last
  `)) as unknown as SplitRow[];

  const byLocationRows = (await ctx.db.execute(sql`
    select l.name as label,
           coalesce(sum(v.total_minor), 0)::text as total_text,
           count(*)::int as visits
      from public.visits v
      left join public.locations l
        on l.id = v.location_id and l.tenant_id = v.tenant_id
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by l.name
     order by sum(v.total_minor) desc, l.name asc nulls last
  `)) as unknown as SplitRow[];

  const toSplits = (rows: SplitRow[], fallback: string): RevenueSplitRow[] =>
    rows.map((row) => ({
      label: row.label ?? fallback,
      totalMinor: num(row.total_text),
      visits: num(row.visits),
    }));

  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    grossMinor,
    refundsMinor,
    netMinor: grossMinor - refundsMinor,
    visitCount,
    averageVisitValueMinor: roundAverage(grossMinor, visitCount),
    taxMinor: num(totals?.tax_text),
    tipMinor: num(totals?.tip_text),
    discountMinor: num(totals?.discount_text),
    feesIncomeMinor: num(refundFeeRows[0]?.fees_text),
    byService: toSplits(byServiceRows, 'Untitled service'),
    byStaff: toSplits(byStaffRows, 'Unassigned'),
    byLocation: toSplits(byLocationRows, 'No location'),
  };
}

// Kept for callers that render a share column from the same integers
// (percent computed once, at the end — reporting §1.3).
export function revenueShareBps(partMinor: number, grossMinor: number): number {
  return bpsOf(partMinor, grossMinor);
}
