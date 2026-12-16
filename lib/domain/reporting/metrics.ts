// Reporting metric catalogue (07-workflows/07-reporting.md §1–§2, M1–M30).
// One definition per metric: dashboard, CSV and any future API execute the
// same fragment from METRIC_SQL (Phase 10 Task R2 loaders do exactly that).
//
// Standard parameter set for every fragment (positional, $1..$4):
//   $1 tenant_id    uuid
//   $2 date_from    date, inclusive
//   $3 date_to      date, exclusive
//   $4 location_id  uuid or null (null = all locations)
// Day bucketing is always in the tenant timezone:
//   (event_at at time zone tenants.timezone)::date in [$2, $3)
// Every fragment returns ONE row whose `value` column is the metric value
// (numeric), plus named component columns where a loader needs them
// (counts behind a rate, booked/refund legs of M8, retention horizons...).
// Money values are bigint minor units; no fragment reads a current price,
// name or duration — only snapshot columns (visits totals, visit_lines
// amounts, appointments snapshots) — reporting rule §1.4 / rep-17.
//
// Unit 'percent' means basis points as an integer (10000 = 100%),
// computed from integer counts in SQL and rounded once (half-up via
// numeric round). Percent fragments return null (not 0) on a zero
// denominator so "no data" never renders as "0%".
//
// Documented exceptions to "value is the finished metric":
// - M15/M16: value is MINUTES (the numerator). Available minutes come
//   from the Phase 5 availability materialisation in the TS loader;
//   occupancy/utilisation percent is booked|occupied / available x 10000.
// - M21: value is the 30-day retention rate (bps); 60/90-day rates and
//   cohort counts ride along as extra columns.
// - M23/M24: all-time / as-of metrics — see their definitions for which
//   params apply.
// - M17/M18: funnel events carry no location, so $4 does not apply.
// - M26/M27: deferred to Phase 11 (tables do not exist), value is null.
// - M28: no commission config exists in the shipped schema, value is 0.

export type MetricUnit = 'minor' | 'count' | 'percent' | 'minutes' | 'decimal';

export interface MetricDefinition {
  id: string;
  name: string;
  unit: MetricUnit;
  definition: string;
  deferredNote?: string;
}

export const METRICS: readonly MetricDefinition[] = [
  {
    id: 'M1',
    name: 'Bookings',
    unit: 'count',
    definition:
      'Appointments created in the period (tenant timezone), including walk-ins, excluding rescheduled appointments (moved, not new). By appointments.created_at.',
  },
  {
    id: 'M2',
    name: 'Completed',
    unit: 'count',
    definition:
      'Appointments reaching completed, by start_at in the period (tenant timezone).',
  },
  {
    id: 'M3',
    name: 'Cancellations',
    unit: 'count',
    definition:
      'Appointments reaching cancelled, by start_at in the period (tenant timezone).',
  },
  {
    id: 'M4',
    name: 'No-shows',
    unit: 'count',
    definition:
      'Appointments reaching no_show, by start_at in the period (tenant timezone).',
  },
  {
    id: 'M5',
    name: 'No-show rate',
    unit: 'percent',
    definition:
      'No-shows / (completed + no-shows) x 10000, in basis points; cancellations are excluded from the denominator. Null when the denominator is 0.',
  },
  {
    id: 'M6',
    name: 'Cancellation rate',
    unit: 'percent',
    definition:
      'Cancellations / (completed + cancellations + no-shows) x 10000, in basis points. Null when the denominator is 0.',
  },
  {
    id: 'M7',
    name: 'Booked revenue',
    unit: 'minor',
    definition:
      'Sum of visits.total_minor for finalised visits, by finalised_at in the tenant timezone.',
  },
  {
    id: 'M8',
    name: 'Net revenue',
    unit: 'minor',
    definition:
      'Booked revenue (M7) minus succeeded refunds created in the period (by refunds.created_at, tenant timezone). A refund lands in its own period; the booked period is unchanged.',
  },
  {
    id: 'M9',
    name: 'Service revenue',
    unit: 'minor',
    definition:
      'Sum of visit_lines.amount_minor for service and addon lines on finalised visits, by visits.finalised_at. Snapshot line amounts only.',
  },
  {
    id: 'M10',
    name: 'Fees income',
    unit: 'minor',
    definition:
      'Sum of amount_minor for succeeded no-show and late-cancellation fee payments created in the period (tenant timezone, by payments.created_at).',
  },
  {
    id: 'M11',
    name: 'Tax collected',
    unit: 'minor',
    definition:
      'Sum of visits.tax_minor for finalised visits, by finalised_at in the tenant timezone.',
  },
  {
    id: 'M12',
    name: 'Tips',
    unit: 'minor',
    definition:
      'Sum of visits.tip_minor for finalised visits, by finalised_at in the tenant timezone.',
  },
  {
    id: 'M13',
    name: 'Discounts given',
    unit: 'minor',
    definition:
      'Sum of visits.discount_minor for finalised visits, by finalised_at in the tenant timezone.',
  },
  {
    id: 'M14',
    name: 'Average visit value',
    unit: 'minor',
    definition:
      'Booked revenue (M7) / count of finalised visits in the period, rounded once to minor units. Null when there are no finalised visits.',
  },
  {
    id: 'M15',
    name: 'Occupancy',
    unit: 'minutes',
    definition:
      'Occupancy numerator: sum of duration_minutes of completed appointments, by start_at. The fragment value (booked_minutes) is minutes, not percent: available minutes are computed in the TS loader from the Phase 5 availability materialisation, then occupancy = booked / available x 10000 bps.',
  },
  {
    id: 'M16',
    name: 'Utilisation',
    unit: 'minutes',
    definition:
      'Utilisation numerator: sum of (duration_minutes + buffer_before_minutes + buffer_after_minutes) of completed appointments, by start_at. The fragment value (occupied_minutes) is minutes: the loader divides by available minutes (Phase 5 materialisation) x 10000 bps. Utilisation minus occupancy is exactly the buffer minutes.',
  },
  {
    id: 'M17',
    name: 'Slot fill rate',
    unit: 'percent',
    definition:
      'Slot-selected events / page-viewed events x 10000 bps from booking_funnel_events. The shipped funnel has no slots-offered event kind, so page_viewed proxies slots offered (blueprint source: booking_page_impressions). Null when there are no page views. The location param does not apply (events carry no location).',
  },
  {
    id: 'M18',
    name: 'Funnel conversion',
    unit: 'percent',
    definition:
      'booking_confirmed / page_viewed x 10000 bps from booking_funnel_events (the blueprint denominator booking_page_viewed is the shipped page_viewed kind). Null when there are no page views. The location param does not apply.',
  },
  {
    id: 'M19',
    name: 'New clients',
    unit: 'count',
    definition:
      'Clients whose first appointment start_at falls in the period (tenant timezone). With a location param, the first appointment at that location.',
  },
  {
    id: 'M20',
    name: 'Returning clients',
    unit: 'count',
    definition:
      'Clients with at least 2 completed appointments in total and at least one completed appointment in the period. The location param scopes both counts.',
  },
  {
    id: 'M21',
    name: 'Retention (30/60/90)',
    unit: 'percent',
    definition:
      'Share of clients with a completed appointment in the period who completed again within 30/60/90 days after their first in-period completed appointment. value is the 30-day rate in bps; the fragment also returns retained_60_bps, retained_90_bps and cohort counts. Bps values are null for an empty cohort; marking a cohort with under 30 days of follow-up as incomplete is loader-side (R9), and follow-ups after the period end count.',
  },
  {
    id: 'M22',
    name: 'Average interval',
    unit: 'decimal',
    definition:
      'Median days between consecutive completed appointments, pooled across clients, for intervals ending in the period (the later appointment start_at, tenant timezone), in decimal days. Null when there are no intervals. Per-client medians are loader-side.',
  },
  {
    id: 'M23',
    name: 'Lifetime value',
    unit: 'minor',
    definition:
      'Sum of visits.total_minor per client over all time (client_stats.lifetime_minor, finalised visits), summed for the tenant. All-time metric: the period and location params do not apply. Per-client rows come from querying client_stats directly in the loader.',
  },
  {
    id: 'M24',
    name: 'Past due',
    unit: 'count',
    definition:
      'Clients with at least 2 completed appointments whose last completed start_at plus their own median interval in days is before the $3 date (tenant timezone midnight). As-of metric: the $2 param does not apply.',
  },
  {
    id: 'M25',
    name: 'Deposits outstanding',
    unit: 'minor',
    definition:
      'Sum of succeeded deposit payments created in the period that are attached to appointments not yet completed (pending, confirmed or in_progress) or, with no appointment, to an open visit. Terminal appointments are excluded.',
  },
  {
    id: 'M26',
    name: 'Gift card liability',
    unit: 'minor',
    definition:
      'Sum of gift_cards.balance_minor for active, unexpired gift cards. Deferred: the gift_cards table lands in Phase 11, so the fragment returns a null value until then.',
    deferredNote: 'Available Phase 11 (gift cards)',
  },
  {
    id: 'M27',
    name: 'Package liability',
    unit: 'minor',
    definition:
      'Sum of remaining credits multiplied by the service price. Deferred: the package tables land in Phase 11, so the fragment returns a null value until then; the price must be the purchase snapshot when Phase 11 implements it.',
    deferredNote: 'Available Phase 11 (packages)',
  },
  {
    id: 'M28',
    name: 'Staff commission',
    unit: 'minor',
    definition:
      'Sum of (visit line amount - discounts) multiplied by the staff rate, for lines attributed to them. Stub: no commission rate or config exists in the shipped schema (staff_profiles, services and tenants checked), so the fragment returns 0 until commission config lands; per-staff attribution is then loader-side.',
    deferredNote: 'No commission config in schema yet',
  },
  {
    id: 'M29',
    name: 'Payout reconciliation',
    unit: 'minor',
    definition:
      'Sum of succeeded payments carrying a provider_payout_id, created in the period (tenant total paid out); the fragment also returns payout_count. Per-payout comparison against the payout amount is loader-side: the shipped schema has no payouts table or payout amount.',
  },
  {
    id: 'M30',
    name: 'Uncollected fees',
    unit: 'minor',
    definition:
      'Sum of amount_minor for failed no-show and late-cancellation fee payments created in the period (tenant timezone, by payments.created_at).',
  },
];

export function metricById(id: string): MetricDefinition | null {
  return METRICS.find((metric) => metric.id === id) ?? null;
}

// One SQL fragment per catalogue id (M1..M30), standard params $1..$4 as
// documented above. Each fragment is a complete SELECT returning one row
// with a `value` column (plus documented component columns).
export const METRIC_SQL: Record<string, string> = {
  // M1 Bookings: created in period, walk-ins included, rescheduled excluded.
  M1: `
    select count(*)::bigint as value
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status <> 'rescheduled'
      and (a.created_at at time zone t.timezone)::date >= $2::date
      and (a.created_at at time zone t.timezone)::date < $3::date`,
  // M2 Completed: by start_at.
  M2: `
    select count(*)::bigint as value
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status = 'completed'
      and (a.start_at at time zone t.timezone)::date >= $2::date
      and (a.start_at at time zone t.timezone)::date < $3::date`,
  // M3 Cancellations: by start_at.
  M3: `
    select count(*)::bigint as value
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status = 'cancelled'
      and (a.start_at at time zone t.timezone)::date >= $2::date
      and (a.start_at at time zone t.timezone)::date < $3::date`,
  // M4 No-shows: by start_at.
  M4: `
    select count(*)::bigint as value
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status = 'no_show'
      and (a.start_at at time zone t.timezone)::date >= $2::date
      and (a.start_at at time zone t.timezone)::date < $3::date`,
  // M5 No-show rate: denominator excludes cancellations (R6).
  M5: `
    with counts as (
      select count(*) filter (where a.status = 'completed') as completed,
             count(*) filter (where a.status = 'no_show') as no_shows
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and (a.start_at at time zone t.timezone)::date >= $2::date
        and (a.start_at at time zone t.timezone)::date < $3::date
    )
    select case when (completed + no_shows) = 0 then null::bigint
                else round(no_shows::numeric * 10000 / (completed + no_shows))::bigint
           end as value,
           completed::bigint as completed,
           no_shows::bigint as no_shows
    from counts`,
  // M6 Cancellation rate.
  M6: `
    with counts as (
      select count(*) filter (where a.status = 'completed') as completed,
             count(*) filter (where a.status = 'cancelled') as cancellations,
             count(*) filter (where a.status = 'no_show') as no_shows
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and (a.start_at at time zone t.timezone)::date >= $2::date
        and (a.start_at at time zone t.timezone)::date < $3::date
    )
    select case when (completed + cancellations + no_shows) = 0 then null::bigint
                else round(cancellations::numeric * 10000
                           / (completed + cancellations + no_shows))::bigint
           end as value,
           completed::bigint as completed,
           cancellations::bigint as cancellations,
           no_shows::bigint as no_shows
    from counts`,
  // M7 Booked revenue: finalised visits by finalised_at. Refunded
  // visits keep their gross in the booked period (R2) — status moves
  // to partially_refunded/refunded after finalise, so count any visit
  // that was ever finalised (finalised_at set), matching mv_visits_daily.
  M7: `
    select coalesce(sum(v.total_minor), 0)::bigint as value
    from public.visits v
    join public.tenants t on t.id = v.tenant_id
    where v.tenant_id = $1::uuid
      and ($4::uuid is null or v.location_id = $4::uuid)
      and v.status in ('finalised', 'partially_refunded', 'refunded')
      and (v.finalised_at at time zone t.timezone)::date >= $2::date
      and (v.finalised_at at time zone t.timezone)::date < $3::date`,
  // M8 Net revenue: M7 minus succeeded refunds created in the period.
  M8: `
    with booked as (
      select coalesce(sum(v.total_minor), 0) as booked_minor
      from public.visits v
      join public.tenants t on t.id = v.tenant_id
      where v.tenant_id = $1::uuid
        and ($4::uuid is null or v.location_id = $4::uuid)
        and v.status in ('finalised', 'partially_refunded', 'refunded')
        and (v.finalised_at at time zone t.timezone)::date >= $2::date
        and (v.finalised_at at time zone t.timezone)::date < $3::date
    ), refunds_agg as (
      select coalesce(sum(r.amount_minor), 0) as refund_minor
      from public.refunds r
      join public.payments p on p.id = r.payment_id and p.tenant_id = r.tenant_id
      join public.tenants t on t.id = r.tenant_id
      left join public.visits v on v.id = p.visit_id
      left join public.appointments a on a.id = p.appointment_id
      where r.tenant_id = $1::uuid
        and r.status = 'succeeded'
        and ($4::uuid is null or coalesce(v.location_id, a.location_id) = $4::uuid)
        and (r.created_at at time zone t.timezone)::date >= $2::date
        and (r.created_at at time zone t.timezone)::date < $3::date
    )
    select (booked.booked_minor - refunds_agg.refund_minor)::bigint as value,
           booked.booked_minor::bigint as booked_value,
           refunds_agg.refund_minor::bigint as refunds_value
    from booked, refunds_agg`,
  // M9 Service revenue: snapshot line amounts on finalised visits.
  M9: `
    select coalesce(sum(l.amount_minor), 0)::bigint as value
    from public.visit_lines l
    join public.visits v on v.id = l.visit_id and v.tenant_id = l.tenant_id
    join public.tenants t on t.id = v.tenant_id
    where l.tenant_id = $1::uuid
      and l.kind in ('service', 'addon')
      and v.status = 'finalised'
      and ($4::uuid is null or v.location_id = $4::uuid)
      and (v.finalised_at at time zone t.timezone)::date >= $2::date
      and (v.finalised_at at time zone t.timezone)::date < $3::date`,
  // M10 Fees income: succeeded fee payments by created_at.
  M10: `
    select coalesce(sum(p.amount_minor), 0)::bigint as value
    from public.payments p
    join public.tenants t on t.id = p.tenant_id
    left join public.visits v on v.id = p.visit_id
    left join public.appointments a on a.id = p.appointment_id
    where p.tenant_id = $1::uuid
      and p.kind in ('no_show_fee', 'late_cancellation_fee')
      and p.status = 'succeeded'
      and ($4::uuid is null or coalesce(v.location_id, a.location_id) = $4::uuid)
      and (p.created_at at time zone t.timezone)::date >= $2::date
      and (p.created_at at time zone t.timezone)::date < $3::date`,
  // M11 Tax collected.
  M11: `
    select coalesce(sum(v.tax_minor), 0)::bigint as value
    from public.visits v
    join public.tenants t on t.id = v.tenant_id
    where v.tenant_id = $1::uuid
      and ($4::uuid is null or v.location_id = $4::uuid)
      and v.status = 'finalised'
      and (v.finalised_at at time zone t.timezone)::date >= $2::date
      and (v.finalised_at at time zone t.timezone)::date < $3::date`,
  // M12 Tips.
  M12: `
    select coalesce(sum(v.tip_minor), 0)::bigint as value
    from public.visits v
    join public.tenants t on t.id = v.tenant_id
    where v.tenant_id = $1::uuid
      and ($4::uuid is null or v.location_id = $4::uuid)
      and v.status = 'finalised'
      and (v.finalised_at at time zone t.timezone)::date >= $2::date
      and (v.finalised_at at time zone t.timezone)::date < $3::date`,
  // M13 Discounts given.
  M13: `
    select coalesce(sum(v.discount_minor), 0)::bigint as value
    from public.visits v
    join public.tenants t on t.id = v.tenant_id
    where v.tenant_id = $1::uuid
      and ($4::uuid is null or v.location_id = $4::uuid)
      and v.status = 'finalised'
      and (v.finalised_at at time zone t.timezone)::date >= $2::date
      and (v.finalised_at at time zone t.timezone)::date < $3::date`,
  // M14 Average visit value: M7 / finalised visit count, rounded once.
  M14: `
    with agg as (
      select coalesce(sum(v.total_minor), 0) as revenue_minor,
             count(*) as visit_count
      from public.visits v
      join public.tenants t on t.id = v.tenant_id
      where v.tenant_id = $1::uuid
        and ($4::uuid is null or v.location_id = $4::uuid)
        and v.status = 'finalised'
        and (v.finalised_at at time zone t.timezone)::date >= $2::date
        and (v.finalised_at at time zone t.timezone)::date < $3::date
    )
    select case when visit_count = 0 then null::bigint
                else round(revenue_minor::numeric / visit_count)::bigint
           end as value,
           revenue_minor::bigint as booked_value,
           visit_count::bigint as visit_count
    from agg`,
  // M15 Occupancy numerator in minutes; percent is loader-side (see catalogue).
  M15: `
    select coalesce(sum(a.duration_minutes), 0)::bigint as value,
           coalesce(sum(a.duration_minutes), 0)::bigint as booked_minutes
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status = 'completed'
      and (a.start_at at time zone t.timezone)::date >= $2::date
      and (a.start_at at time zone t.timezone)::date < $3::date`,
  // M16 Utilisation numerator in minutes (buffers included); percent loader-side.
  M16: `
    select coalesce(sum(a.duration_minutes + a.buffer_before_minutes
                        + a.buffer_after_minutes), 0)::bigint as value,
           coalesce(sum(a.duration_minutes + a.buffer_before_minutes
                        + a.buffer_after_minutes), 0)::bigint as occupied_minutes
    from public.appointments a
    join public.tenants t on t.id = a.tenant_id
    where a.tenant_id = $1::uuid
      and ($4::uuid is null or a.location_id = $4::uuid)
      and a.status = 'completed'
      and (a.start_at at time zone t.timezone)::date >= $2::date
      and (a.start_at at time zone t.timezone)::date < $3::date`,
  // M17 Slot fill rate: slot_selected / page_viewed (no offered kind shipped).
  M17: `
    with counts as (
      select count(*) filter (where e.kind = 'slot_selected') as slots_booked,
             count(*) filter (where e.kind = 'page_viewed') as slots_offered
      from public.booking_funnel_events e
      join public.tenants t on t.id = e.tenant_id
      where e.tenant_id = $1::uuid
        and (e.created_at at time zone t.timezone)::date >= $2::date
        and (e.created_at at time zone t.timezone)::date < $3::date
    )
    select case when slots_offered = 0 then null::bigint
                else round(slots_booked::numeric * 10000 / slots_offered)::bigint
           end as value,
           slots_booked::bigint as slots_booked,
           slots_offered::bigint as slots_offered
    from counts`,
  // M18 Funnel conversion: booking_confirmed / page_viewed.
  M18: `
    with counts as (
      select count(*) filter (where e.kind = 'booking_confirmed') as confirmed,
             count(*) filter (where e.kind = 'page_viewed') as viewed
      from public.booking_funnel_events e
      join public.tenants t on t.id = e.tenant_id
      where e.tenant_id = $1::uuid
        and (e.created_at at time zone t.timezone)::date >= $2::date
        and (e.created_at at time zone t.timezone)::date < $3::date
    )
    select case when viewed = 0 then null::bigint
                else round(confirmed::numeric * 10000 / viewed)::bigint
           end as value,
           confirmed::bigint as booking_confirmed,
           viewed::bigint as page_viewed
    from counts`,
  // M19 New clients: first appointment start_at in period.
  M19: `
    with firsts as (
      select a.client_id as client_id,
             min(a.start_at) as first_start_at,
             t.timezone as tz
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
      group by a.client_id, t.timezone
    )
    select count(*)::bigint as value
    from firsts
    where (first_start_at at time zone tz)::date >= $2::date
      and (first_start_at at time zone tz)::date < $3::date`,
  // M20 Returning clients: >=2 completed overall, >=1 completed in period.
  M20: `
    with per_client as (
      select a.client_id as client_id,
             count(*) as total_completed,
             count(*) filter (
               where (a.start_at at time zone t.timezone)::date >= $2::date
                 and (a.start_at at time zone t.timezone)::date < $3::date
             ) as in_period_completed,
             t.timezone as tz
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and a.status = 'completed'
      group by a.client_id, t.timezone
    )
    select count(*)::bigint as value
    from per_client
    where total_completed >= 2 and in_period_completed >= 1`,
  // M21 Retention: value = 30-day bps; 60/90-day bps ride along as columns.
  M21: `
    with cohort as (
      select a.client_id as client_id,
             min(a.start_at) as cohort_at
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and a.status = 'completed'
        and (a.start_at at time zone t.timezone)::date >= $2::date
        and (a.start_at at time zone t.timezone)::date < $3::date
      group by a.client_id
    ), followed as (
      select c.client_id as client_id,
             exists (
               select 1 from public.appointments r
               where r.client_id = c.client_id
                 and r.tenant_id = $1::uuid
                 and ($4::uuid is null or r.location_id = $4::uuid)
                 and r.status = 'completed'
                 and r.start_at > c.cohort_at
                 and r.start_at <= c.cohort_at + interval '30 days'
             ) as returned_30,
             exists (
               select 1 from public.appointments r
               where r.client_id = c.client_id
                 and r.tenant_id = $1::uuid
                 and ($4::uuid is null or r.location_id = $4::uuid)
                 and r.status = 'completed'
                 and r.start_at > c.cohort_at
                 and r.start_at <= c.cohort_at + interval '60 days'
             ) as returned_60,
             exists (
               select 1 from public.appointments r
               where r.client_id = c.client_id
                 and r.tenant_id = $1::uuid
                 and ($4::uuid is null or r.location_id = $4::uuid)
                 and r.status = 'completed'
                 and r.start_at > c.cohort_at
                 and r.start_at <= c.cohort_at + interval '90 days'
             ) as returned_90
      from cohort c
    )
    select case when count(*) = 0 then null::bigint
                else round(count(*) filter (where returned_30)::numeric * 10000
                           / count(*))::bigint
           end as value,
           case when count(*) = 0 then null::bigint
                else round(count(*) filter (where returned_30)::numeric * 10000
                           / count(*))::bigint
           end as retained_30_bps,
           case when count(*) = 0 then null::bigint
                else round(count(*) filter (where returned_60)::numeric * 10000
                           / count(*))::bigint
           end as retained_60_bps,
           case when count(*) = 0 then null::bigint
                else round(count(*) filter (where returned_90)::numeric * 10000
                           / count(*))::bigint
           end as retained_90_bps,
           count(*)::bigint as cohort_clients
    from followed`,
  // M22 Average interval: pooled median of intervals ending in period.
  M22: `
    with completed as (
      select a.client_id as client_id,
             a.start_at as start_at,
             lag(a.start_at) over (
               partition by a.client_id order by a.start_at
             ) as prev_start_at,
             t.timezone as tz
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and a.status = 'completed'
    ), intervals as (
      select extract(epoch from (start_at - prev_start_at)) / 86400.0
               as interval_days
      from completed
      where prev_start_at is not null
        and (start_at at time zone tz)::date >= $2::date
        and (start_at at time zone tz)::date < $3::date
    )
    select percentile_cont(0.5) within group (order by interval_days) as value
    from intervals`,
  // M23 Lifetime value: tenant total of client_stats (all time; $2/$3/$4 n/a).
  M23: `
    select coalesce(sum(cs.lifetime_minor), 0)::bigint as value
    from public.client_stats cs
    where cs.tenant_id = $1::uuid`,
  // M24 Past due: as-of $3, per-client median interval (needs >=2 completed).
  M24: `
    with completed as (
      select a.client_id as client_id,
             a.start_at as start_at,
             lag(a.start_at) over (
               partition by a.client_id order by a.start_at
             ) as prev_start_at,
             t.timezone as tz
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
      where a.tenant_id = $1::uuid
        and ($4::uuid is null or a.location_id = $4::uuid)
        and a.status = 'completed'
    ), intervals as (
      select client_id,
             start_at,
             tz,
             extract(epoch from (start_at - prev_start_at)) / 86400.0
               as interval_days
      from completed
      where prev_start_at is not null
    ), per_client as (
      select client_id,
             tz,
             max(start_at) as last_completed_at,
             percentile_cont(0.5) within group (order by interval_days)
               as median_interval_days
      from intervals
      group by client_id, tz
    )
    select count(*)::bigint as value
    from per_client
    where last_completed_at + median_interval_days * interval '1 day'
            < ($3::date::timestamp at time zone tz)`,
  // M25 Deposits outstanding: succeeded deposits on not-yet-completed work.
  M25: `
    select coalesce(sum(p.amount_minor), 0)::bigint as value
    from public.payments p
    join public.tenants t on t.id = p.tenant_id
    left join public.appointments a
      on a.id = p.appointment_id and a.tenant_id = p.tenant_id
    left join public.visits v
      on v.id = p.visit_id and v.tenant_id = p.tenant_id
    where p.tenant_id = $1::uuid
      and p.kind = 'deposit'
      and p.status = 'succeeded'
      and ($4::uuid is null or coalesce(v.location_id, a.location_id) = $4::uuid)
      and (p.created_at at time zone t.timezone)::date >= $2::date
      and (p.created_at at time zone t.timezone)::date < $3::date
      and (
        (a.id is not null
         and a.status in ('pending', 'confirmed', 'in_progress'))
        or (a.id is null and v.id is not null and v.status = 'open')
      )`,
  // M26 Gift card liability: deferred to Phase 11 (no table yet).
  M26: `select null::bigint as value`,
  // M27 Package liability: deferred to Phase 11 (no tables yet).
  M27: `select null::bigint as value`,
  // M28 Staff commission: no commission config in schema yet (see catalogue).
  M28: `select 0::bigint as value`,
  // M29 Payout reconciliation: tenant total paid out in period.
  M29: `
    select coalesce(sum(p.amount_minor), 0)::bigint as value,
           count(distinct p.provider_payout_id)::bigint as payout_count
    from public.payments p
    join public.tenants t on t.id = p.tenant_id
    left join public.visits v on v.id = p.visit_id
    left join public.appointments a on a.id = p.appointment_id
    where p.tenant_id = $1::uuid
      and p.status = 'succeeded'
      and p.provider_payout_id is not null
      and ($4::uuid is null or coalesce(v.location_id, a.location_id) = $4::uuid)
      and (p.created_at at time zone t.timezone)::date >= $2::date
      and (p.created_at at time zone t.timezone)::date < $3::date`,
  // M30 Uncollected fees: failed fee payments by created_at.
  M30: `
    select coalesce(sum(p.amount_minor), 0)::bigint as value
    from public.payments p
    join public.tenants t on t.id = p.tenant_id
    left join public.visits v on v.id = p.visit_id
    left join public.appointments a on a.id = p.appointment_id
    where p.tenant_id = $1::uuid
      and p.kind in ('no_show_fee', 'late_cancellation_fee')
      and p.status = 'failed'
      and ($4::uuid is null or coalesce(v.location_id, a.location_id) = $4::uuid)
      and (p.created_at at time zone t.timezone)::date >= $2::date
      and (p.created_at at time zone t.timezone)::date < $3::date`,
};
