import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import {
  bpsOf,
  loadTenantMeta,
  num,
  previousRange,
  rangeInclusiveDays,
  roundAverage,
  runMetricValue,
  toExclusiveISO,
  type ReportRange,
} from './shared';

// Insights summary KPIs (07-reporting §2 M1–M8/M14/M19/M20, §3.1). One
// definition per metric lives in metrics.ts (R1 catalogue); this loader
// runs the catalogue fragments for M1/M2/M5/M7/M8/M19/M20 when present
// and overlays them on ONE aggregate statement that carries the counts
// the fragments do not return (M3/M4, visit count, refunds). When a
// fragment is missing the aggregate's own column IS the same blueprint
// definition, so dashboard and CSV agree either way (R1).
//
// MV vs live (decision): base tables for the whole range, via the
// fragments (assumed base-table per the pinned contract) or the
// aggregate fallback. The MVs would lag today by up to the refresh
// cadence; §5's "MV + live today" split only pays off at volumes the
// indexed base aggregates already serve for KPI ranges. Series loaders
// take the MV path for long ranges instead (series.ts).
//
// Gross (M7) predicate is `finalised_at is not null`, NOT
// status='finalised': a refunded visit's status moves to
// partially_refunded/refunded, and excluding it would rewrite the
// original period's gross (R2). Refunds land in their own period (M8).
// M7/M8 catalogue fragments count ever-finalised statuses
// ('finalised','partially_refunded','refunded') like mv_visits_daily
// (reconciled at Phase 10 proof; fallback aggregate uses the same
// finalised_at-not-null predicate).

export interface KpiSummary {
  // M7 booked revenue (minor), M8 = M7 - refunds in period.
  revenueMinor: number;
  refundsMinor: number;
  netRevenueMinor: number;
  // M1 bookings (created_at in period, rescheduled excluded).
  bookings: number;
  // M2 completed by start_at; M3 cancelled; M4 no-shows.
  completed: number;
  cancelled: number;
  noShows: number;
  // M5 no-show rate bps (denominator M2+M4 — cancellations excluded, R6)
  // and M6 cancellation rate bps (M3 / (M2+M3+M4)).
  noShowRateBps: number;
  cancellationRateBps: number;
  // M19 new clients (first appointment start in period); M20 returning.
  newClients: number;
  returningClients: number;
  // Finalised visits in period + M14 average visit value (rounded).
  visitCount: number;
  averageVisitValueMinor: number;
}

export interface KpiResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  kpi: KpiSummary;
  previous: KpiSummary;
}

interface AggregateRow {
  gross_text: string;
  refunds_text: string;
  visit_count: number;
  bookings: number;
  completed: number;
  cancelled: number;
  no_shows: number;
  new_clients: number;
  returning_clients: number;
}

// Fallback definitions (metrics.ts fragments preferred when present).
// Day bucketing is `(instant at time zone tenant.tz)::date` in
// [fromISO, toExclusive) — appointment dates use start_at, bookings
// use created_at, visits use finalised_at, refunds use succeeded_at.
async function aggregateForRange(
  ctx: TenantContext,
  meta: { timezone: string },
  range: ReportRange,
): Promise<KpiSummary> {
  const toExcl = toExclusiveISO(range);
  const locationId = range.locationId ?? null;
  const tz = meta.timezone;
  const rows = (await ctx.db.execute(sql`
    select
      (select coalesce(sum(v.total_minor), 0)::text
         from public.visits v
        where v.tenant_id = ${ctx.tenantId}
          and v.finalised_at is not null
          and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or v.location_id = ${locationId})) as gross_text,
      (select count(*)::int
         from public.visits v
        where v.tenant_id = ${ctx.tenantId}
          and v.finalised_at is not null
          and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or v.location_id = ${locationId})) as visit_count,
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
      (select count(*)::int
         from public.appointments a
        where a.tenant_id = ${ctx.tenantId}
          and a.status <> 'rescheduled'
          and (a.created_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (a.created_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or a.location_id = ${locationId})) as bookings,
      (select count(*)::int
         from public.appointments a
        where a.tenant_id = ${ctx.tenantId}
          and a.status = 'completed'
          and (a.start_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (a.start_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or a.location_id = ${locationId})) as completed,
      (select count(*)::int
         from public.appointments a
        where a.tenant_id = ${ctx.tenantId}
          and a.status = 'cancelled'
          and (a.start_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (a.start_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or a.location_id = ${locationId})) as cancelled,
      (select count(*)::int
         from public.appointments a
        where a.tenant_id = ${ctx.tenantId}
          and a.status = 'no_show'
          and (a.start_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (a.start_at at time zone ${tz})::date < ${toExcl}::date
          and (${locationId}::uuid is null or a.location_id = ${locationId})) as no_shows,
      (select count(*)::int
         from (select a.client_id,
                      min(a.start_at) as first_start_at
                 from public.appointments a
                where a.tenant_id = ${ctx.tenantId}
                  and (${locationId}::uuid is null or a.location_id = ${locationId})
                group by a.client_id) firsts
        where (firsts.first_start_at at time zone ${tz})::date >= ${range.fromISO}::date
          and (firsts.first_start_at at time zone ${tz})::date < ${toExcl}::date) as new_clients,
      (select count(*)::int
         from (select a.client_id
                 from public.appointments a
                where a.tenant_id = ${ctx.tenantId}
                  and a.status = 'completed'
                  and (${locationId}::uuid is null or a.location_id = ${locationId})
                group by a.client_id
               having count(*) >= 2
                   and bool_or((a.start_at at time zone ${tz})::date >= ${range.fromISO}::date
                           and (a.start_at at time zone ${tz})::date < ${toExcl}::date)) ret) as returning_clients
  `)) as unknown as AggregateRow[];
  const row = rows[0];
  const grossMinor = num(row?.gross_text);
  const refundsMinor = num(row?.refunds_text);
  const completed = num(row?.completed);
  const noShows = num(row?.no_shows);
  const cancelled = num(row?.cancelled);
  const visitCount = num(row?.visit_count);
  return {
    revenueMinor: grossMinor,
    refundsMinor,
    netRevenueMinor: grossMinor - refundsMinor,
    bookings: num(row?.bookings),
    completed,
    cancelled,
    noShows,
    noShowRateBps: bpsOf(noShows, completed + noShows),
    cancellationRateBps: bpsOf(cancelled, completed + cancelled + noShows),
    newClients: num(row?.new_clients),
    returningClients: num(row?.returning_clients),
    visitCount,
    averageVisitValueMinor: roundAverage(grossMinor, visitCount),
  };
}

// Catalogue overlay: a present fragment is authoritative for its metric
// (single-source rule §1); counts the fragments don't return (M3/M4,
// visit count, refunds behind M8) stay on the aggregate above.
async function kpiForRange(
  ctx: TenantContext,
  meta: { timezone: string },
  range: ReportRange,
): Promise<KpiSummary> {
  const base = await aggregateForRange(ctx, meta, range);
  // Sequential: fragments run on the transaction's one connection.
  const m7 = await runMetricValue(ctx, 'M7', range);
  const m8 = await runMetricValue(ctx, 'M8', range);
  const m1 = await runMetricValue(ctx, 'M1', range);
  const m2 = await runMetricValue(ctx, 'M2', range);
  const m5 = await runMetricValue(ctx, 'M5', range);
  const m19 = await runMetricValue(ctx, 'M19', range);
  const m20 = await runMetricValue(ctx, 'M20', range);
  const kpi: KpiSummary = { ...base };
  if (m7 !== null) {
    kpi.revenueMinor = m7;
  }
  if (m8 !== null) {
    kpi.netRevenueMinor = m8;
    kpi.refundsMinor = kpi.revenueMinor - m8;
  }
  if (m1 !== null) {
    kpi.bookings = m1;
  }
  if (m2 !== null) {
    kpi.completed = m2;
  }
  if (m5 !== null) {
    kpi.noShowRateBps = m5;
  } else {
    // Fragment M2 may have replaced `completed`; recompute the rate
    // off the final counts so M5 stays consistent with M2/M4 shown.
    kpi.noShowRateBps = bpsOf(kpi.noShows, kpi.completed + kpi.noShows);
  }
  if (m19 !== null) {
    kpi.newClients = m19;
  }
  if (m20 !== null) {
    kpi.returningClients = m20;
  }
  kpi.cancellationRateBps = bpsOf(
    kpi.cancelled,
    kpi.completed + kpi.cancelled + kpi.noShows,
  );
  kpi.averageVisitValueMinor = roundAverage(
    kpi.revenueMinor,
    kpi.visitCount,
  );
  return kpi;
}

// §3.1 summary: current period KPIs + the equal-length previous period
// for deltas. Query count: 1 tenant/asOf statement + per period 1
// aggregate + up to 7 one-metric fragments (the catalogue contract is
// one fragment per metric — the documented exception to ≤3 queries).
export async function getKpiSummary(
  ctx: TenantContext,
  range: ReportRange,
): Promise<KpiResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const kpi = await kpiForRange(ctx, meta, range);
  const previous = await kpiForRange(ctx, meta, previousRange(range));
  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    kpi,
    previous,
  };
}
