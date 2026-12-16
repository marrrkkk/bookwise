import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import {
  loadTenantMeta,
  num,
  plainDate,
  rangeInclusiveDays,
  todayInZone,
  toExclusiveISO,
  type PrivilegedRunner,
  type ReportDbContext,
  type ReportRange,
} from './shared';

// Revenue time series (§3.2): buckets in the tenant timezone
// (`date_trunc(granularity, finalised_at at tz)`), optionally split by
// service (visit_lines snapshot description, kind service/addon —
// sums to M9, not M7), staff, or location. Gross uses the same
// `finalised_at is not null` predicate as the KPI loader (R2).
//
// MV vs live (decision): ranges up to MV_SERIES_THRESHOLD_DAYS run on
// base tables (always current, today included). Longer ranges read
// mv_visits_daily (R1, blueprint-verbatim columns) for the days before
// today and merge a live base-table slice for today onwards, because
// the MV lags its 5-minute refresh. The service split has no MV
// dimension, so it always runs on base tables (documented exception).
// MV-leg points carry refundsMinor/netMinor = null (the MV has no
// refunds dimension; the revenue report owns net for long ranges).
// 0043 revokes mv_visits_daily from the app role (privileged only):
// the MV slice runs through options.runPrivileged when supplied —
// handlers always supply it; without it a >threshold non-service
// range throws instead of silently returning a partial series.

export const MV_SERIES_THRESHOLD_DAYS = 92;

export type RevenueSplitBy = 'none' | 'service' | 'staff' | 'location';
export type SeriesGranularity = 'day' | 'week' | 'month';

export interface RevenueSeriesPoint {
  bucketISO: string;
  // Split label: snapshot service description, staff display name, or
  // location name; null on the unsplit series.
  label: string | null;
  totalMinor: number;
  visits: number;
  refundsMinor: number | null;
  netMinor: number | null;
}

export interface RevenueSeriesResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  granularity: SeriesGranularity;
  splitBy: RevenueSplitBy;
  source: 'visits' | 'mv_visits_daily' | 'mixed';
  points: RevenueSeriesPoint[];
}

interface SliceOptions {
  granularity: SeriesGranularity;
  splitBy: RevenueSplitBy;
  fromISO: string;
  // Exclusive plain-date bound for the slice.
  toExclusiveISO: string;
}

interface BucketRow {
  bucket_text: string;
  label: string | null;
  dim_id: string | null;
  total_text: string;
  visits: number;
  refunds_text: string | null;
}

// Refunds per bucket/dimension for base-table slices (succeeded_at in
// the tenant timezone; dimension joins visits like the KPI loader).
// Service splits have no refund dimension (lines are gross M9).
async function baseSlice(
  ctx: TenantContext,
  tz: string,
  range: ReportRange,
  opts: SliceOptions,
): Promise<RevenueSeriesPoint[]> {
  const locationId = range.locationId ?? null;
  const gran = opts.granularity;
  const from = opts.fromISO;
  const toExcl = opts.toExclusiveISO;
  let rows: BucketRow[] = [];
  if (opts.splitBy === 'service') {
    const raw = (await ctx.db.execute(sql`
      select date_trunc(${gran}, (v.finalised_at at time zone ${tz}))::date::text as bucket_text,
             vl.description as label,
             vl.service_id::text as dim_id,
             coalesce(sum(vl.amount_minor), 0)::text as total_text,
             count(distinct v.id)::int as visits,
             null as refunds_text
        from public.visit_lines vl
        join public.visits v
          on v.id = vl.visit_id and v.tenant_id = vl.tenant_id
       where v.tenant_id = ${ctx.tenantId}
         and v.finalised_at is not null
         and vl.kind in ('service', 'addon')
         and (v.finalised_at at time zone ${tz})::date >= ${from}::date
         and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
         and (${locationId}::uuid is null or v.location_id = ${locationId})
       group by bucket_text, label, dim_id
       order by bucket_text asc, label asc
    `)) as unknown as BucketRow[];
    // Two service rows sharing one snapshot description merge into the
    // one label the UI shows (rows keep distinct service ids only in
    // dim_id, which the merge drops).
    const merged = new Map<string, RevenueSeriesPoint>();
    for (const row of raw) {
      const key = `${row.bucket_text}|${row.label ?? ''}`;
      const existing = merged.get(key);
      if (existing) {
        existing.totalMinor += num(row.total_text);
        existing.visits += num(row.visits);
      } else {
        merged.set(key, {
          bucketISO: row.bucket_text,
          label: row.label,
          totalMinor: num(row.total_text),
          visits: num(row.visits),
          refundsMinor: null,
          netMinor: null,
        });
      }
    }
    return [...merged.values()].sort((a, b) =>
      a.bucketISO < b.bucketISO
        ? -1
        : a.bucketISO > b.bucketISO
          ? 1
          : (a.label ?? '') < (b.label ?? '')
            ? -1
            : 1,
    );
  }

  const dimSelect =
    opts.splitBy === 'staff'
      ? sql`v.staff_profile_id::text as dim_id,
             m.display_name as label`
      : opts.splitBy === 'location'
        ? sql`v.location_id::text as dim_id,
               l.name as label`
        : sql`null as dim_id, null as label`;
  const dimJoins =
    opts.splitBy === 'staff'
      ? sql`left join public.staff_profiles sp
              on sp.id = v.staff_profile_id and sp.tenant_id = v.tenant_id
            left join public.members m
              on m.id = sp.member_id and m.tenant_id = v.tenant_id`
      : opts.splitBy === 'location'
        ? sql`left join public.locations l
              on l.id = v.location_id and l.tenant_id = v.tenant_id`
        : sql``;
  const dimGroup =
    opts.splitBy === 'none'
      ? sql`bucket_text`
      : sql`bucket_text, dim_id, label`;
  rows = (await ctx.db.execute(sql`
    select date_trunc(${gran}, (v.finalised_at at time zone ${tz}))::date::text as bucket_text,
           ${dimSelect},
           coalesce(sum(v.total_minor), 0)::text as total_text,
           count(*)::int as visits,
           null as refunds_text
      from public.visits v
      ${dimJoins}
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and (v.finalised_at at time zone ${tz})::date >= ${from}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by ${dimGroup}
     order by bucket_text asc, label asc nulls first
  `)) as unknown as BucketRow[];

  // Refunds merged per bucket (+dimension for staff/location slices).
  const refundDimSelect =
    opts.splitBy === 'staff'
      ? sql`v.staff_profile_id::text as dim_id`
      : opts.splitBy === 'location'
        ? sql`v.location_id::text as dim_id`
        : sql`null as dim_id`;
  const refundRows = (await ctx.db.execute(sql`
    select date_trunc(${gran}, (coalesce(r.succeeded_at, r.created_at) at time zone ${tz}))::date::text as bucket_text,
           ${refundDimSelect},
           coalesce(sum(r.amount_minor), 0)::text as refunds_text
      from public.refunds r
      join public.payments p
        on p.id = r.payment_id and p.tenant_id = r.tenant_id
      join public.visits v
        on v.id = p.visit_id and v.tenant_id = r.tenant_id
     where r.tenant_id = ${ctx.tenantId}
       and r.status = 'succeeded'
       and (coalesce(r.succeeded_at, r.created_at) at time zone ${tz})::date >= ${from}::date
       and (coalesce(r.succeeded_at, r.created_at) at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by bucket_text, dim_id
  `)) as unknown as Array<{
    bucket_text: string;
    dim_id: string | null;
    refunds_text: string;
  }>;
  const refundsByKey = new Map<string, number>();
  for (const row of refundRows) {
    refundsByKey.set(
      `${row.bucket_text}|${row.dim_id ?? ''}`,
      num(row.refunds_text),
    );
  }

  return rows.map((row) => {
    const refunds =
      refundsByKey.get(`${row.bucket_text}|${row.dim_id ?? ''}`) ?? 0;
    const total = num(row.total_text);
    return {
      bucketISO: row.bucket_text,
      label: row.label ?? (opts.splitBy === 'staff' ? 'Unassigned' : null),
      totalMinor: total,
      visits: num(row.visits),
      refundsMinor: refunds,
      netMinor: total - refunds,
    };
  });
}

// mv_visits_daily slice (blueprint-verbatim R1 columns) for
// [fromISO, toExclusiveISO). Only called for days before today.
async function mvSlice(
  ctx: ReportDbContext,
  range: ReportRange,
  opts: SliceOptions,
): Promise<RevenueSeriesPoint[]> {
  const locationId = range.locationId ?? null;
  const gran = opts.granularity;
  const dimSelect =
    opts.splitBy === 'staff'
      ? sql`mv.staff_profile_id::text as dim_id,
             m.display_name as label`
      : opts.splitBy === 'location'
        ? sql`mv.location_id::text as dim_id,
               l.name as label`
        : sql`null as dim_id, null as label`;
  const dimJoins =
    opts.splitBy === 'staff'
      ? sql`left join public.staff_profiles sp
              on sp.id = mv.staff_profile_id and sp.tenant_id = mv.tenant_id
            left join public.members m
              on m.id = sp.member_id and m.tenant_id = mv.tenant_id`
      : opts.splitBy === 'location'
        ? sql`left join public.locations l
              on l.id = mv.location_id and l.tenant_id = mv.tenant_id`
        : sql``;
  const dimGroup =
    opts.splitBy === 'none'
      ? sql`bucket_text`
      : sql`bucket_text, dim_id, label`;
  const rows = (await ctx.db.execute(sql`
    select date_trunc(${gran}, mv.on_date::timestamp)::date::text as bucket_text,
           ${dimSelect},
           coalesce(sum(mv.total_minor), 0)::text as total_text,
           coalesce(sum(mv.visits), 0)::int as visits,
           null as refunds_text
      from public.mv_visits_daily mv
      ${dimJoins}
     where mv.tenant_id = ${ctx.tenantId}
       and mv.on_date >= ${opts.fromISO}::date
       and mv.on_date < ${opts.toExclusiveISO}::date
       and (${locationId}::uuid is null or mv.location_id = ${locationId})
     group by ${dimGroup}
     order by bucket_text asc, label asc nulls first
  `)) as unknown as BucketRow[];
  return rows.map((row) => ({
    bucketISO: row.bucket_text,
    label: row.label ?? (opts.splitBy === 'staff' ? 'Unassigned' : null),
    totalMinor: num(row.total_text),
    visits: num(row.visits),
    refundsMinor: null,
    netMinor: null,
  }));
}

function mergePoints(slices: RevenueSeriesPoint[][]): RevenueSeriesPoint[] {
  const merged = new Map<string, RevenueSeriesPoint>();
  for (const slice of slices) {
    for (const point of slice) {
      const key = `${point.bucketISO}|${point.label ?? ''}`;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...point });
        continue;
      }
      existing.totalMinor += point.totalMinor;
      existing.visits += point.visits;
      if (existing.refundsMinor !== null && point.refundsMinor !== null) {
        existing.refundsMinor += point.refundsMinor;
        existing.netMinor = (existing.netMinor ?? 0) + (point.netMinor ?? 0);
      } else {
        existing.refundsMinor = null;
        existing.netMinor = null;
      }
    }
  }
  return [...merged.values()].sort((a, b) =>
    a.bucketISO < b.bucketISO
      ? -1
      : a.bucketISO > b.bucketISO
        ? 1
        : (a.label ?? '') < (b.label ?? '')
          ? -1
          : 1,
  );
}

export async function getRevenueSeries(
  ctx: TenantContext,
  range: ReportRange,
  options?: {
    granularity?: SeriesGranularity;
    splitBy?: RevenueSplitBy;
    runPrivileged?: PrivilegedRunner;
  },
): Promise<RevenueSeriesResult> {
  const days = rangeInclusiveDays(range);
  const granularity = options?.granularity ?? range.granularity ?? 'day';
  const splitBy = options?.splitBy ?? 'none';
  const meta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);

  let points: RevenueSeriesPoint[];
  let source: RevenueSeriesResult['source'];
  if (days <= MV_SERIES_THRESHOLD_DAYS || splitBy === 'service') {
    points = await baseSlice(ctx, meta.timezone, range, {
      granularity,
      splitBy,
      fromISO: range.fromISO,
      toExclusiveISO: toExcl,
    });
    source = 'visits';
  } else {
    const today = todayInZone(meta.asOfISO, meta.timezone);
    const slices: RevenueSeriesPoint[][] = [];
    // MV for [from, min(toExcl, today)); live base slice from today on.
    if (
      Temporal.PlainDate.compare(plainDate(range.fromISO), plainDate(today)) < 0
    ) {
      const mvToExcl =
        Temporal.PlainDate.compare(plainDate(toExcl), plainDate(today)) < 0
          ? toExcl
          : today;
      const mvOpts: SliceOptions = {
        granularity,
        splitBy,
        fromISO: range.fromISO,
        toExclusiveISO: mvToExcl,
      };
      if (options?.runPrivileged) {
        const runPrivileged = options.runPrivileged;
        slices.push(
          await runPrivileged((privilegedCtx) =>
            mvSlice(privilegedCtx, range, mvOpts),
          ),
        );
      } else {
        throw new Error(
          'getRevenueSeries: long ranges need a privileged MV runner (0043 revokes mv_visits_daily from the app role)',
        );
      }
    }
    if (Temporal.PlainDate.compare(plainDate(today), plainDate(toExcl)) < 0) {
      const liveFrom =
        Temporal.PlainDate.compare(plainDate(range.fromISO), plainDate(today)) >
        0
          ? range.fromISO
          : today;
      slices.push(
        await baseSlice(ctx, meta.timezone, range, {
          granularity,
          splitBy,
          fromISO: liveFrom,
          toExclusiveISO: toExcl,
        }),
      );
    }
    points = mergePoints(slices);
    source =
      slices.length > 1
        ? 'mixed'
        : slices.length === 1 && range.fromISO < today
          ? 'mv_visits_daily'
          : 'visits';
  }

  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    granularity,
    splitBy,
    source,
    points,
  };
}
