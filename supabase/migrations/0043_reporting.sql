-- =============================================================================
-- Bookwise · 0043 reporting: daily materialized views, client_stats,
-- booking-funnel events, reporting refresh metadata
--
-- Blueprint label: reporting MVs (05-indexes-performance-seed.md §3,
-- lines 213-252) + client_stats view (03-schema-features.sql lines
-- 876-888). Renumbered 0043 per Phase 10 plan Rulings 1–2 (0041/0042
-- taken by Phase 9).
--
-- Verbatim sources: 05-indexes lines 213-248 (both MVs and their unique
-- indexes); 03-schema-features lines 876-888 (client_stats).
-- Column references checked against the shipped schema: visits columns
-- (tenant_id, location_id, staff_profile_id, finalised_at, status,
-- subtotal_minor, discount_minor, tax_minor, tip_minor, total_minor,
-- client_id) are 0040; appointments columns (tenant_id,
-- staff_profile_id, start_at, duration_minutes, status with the
-- 'no_show'/'cancelled' enum literals) are 0025; tenants.timezone is
-- 0002. No blueprint column had to be renamed.
--
-- Adaptations from the verbatim blueprint text (each marked inline):
--   A1. mv_visits_daily's unique index is a plain column index
--       (tenant_id, location_id, staff_profile_id, on_date), NOT the
--       blueprint's coalesce(...) expression index. PostgreSQL only
--       allows REFRESH ... CONCURRENTLY with a unique index that "uses
--       only column names" and "must not be an expression index or
--       include a WHERE clause" (SQL Commands / REFRESH MATERIALIZED
--       VIEW), so the verbatim expression index would make the
--       reports.refresh job fail on every run. The MV's GROUP BY emits
--       exactly one row per (tenant, location, staff, date) group —
--       including one row for NULL location / NULL staff groups — so
--       the plain unique index holds on every refresh snapshot.
--       Both MVs are created WITH DATA (the blueprint default, needed
--       for CONCURRENTLY refresh, which requires a populated view):
--       creation takes the initial snapshot from existing rows and
--       there is no separate backfill statement. On an empty install
--       both views start empty.
--   A2. client_stats and both MVs are revoked from anon/authenticated
--       (no grants): reporting loaders and the refresh job run on the
--       privileged executor (jobs/handlers pattern, lib/db/
--       privileged.ts uses 8/11 shape), so the app role never reads
--       them directly. client_stats keeps security_invoker = true
--       verbatim; privileged reads are unaffected.
--   A3. booking_funnel_events + reporting_meta are new tables (Phase 10
--       plan Ruling 1 and Task R2 meta ruling; no blueprint DDL):
--       RLS enabled, revoked from anon/authenticated, no policies —
--       the same privileged-only shape as 0041's ops tables. Writes
--       come from booking handlers/step transitions on the privileged
--       executor; reads from reporting loaders. Neither table has an
--       updated_at column, so the touch-trigger block attaches nothing
--       here.
--
-- Note (verbatim divergences kept, flagged not fixed): the visits MV
-- sums statuses ('finalised','partially_refunded','refunded') while
-- client_stats.lifetime_minor and the M7 catalogue fragment count
-- 'finalised' only (07-reporting §2). Each object keeps its blueprint
-- definition; loaders must not mix the two totals.
-- =============================================================================

-- (05-indexes-performance-seed.md lines 213-228, verbatim.)
create materialized view public.mv_visits_daily as
select v.tenant_id,
       v.location_id,
       v.staff_profile_id,
       (v.finalised_at at time zone t.timezone)::date as on_date,
       count(*)                                        as visits,
       sum(v.subtotal_minor)                           as subtotal_minor,
       sum(v.discount_minor)                           as discount_minor,
       sum(v.tax_minor)                                as tax_minor,
       sum(v.tip_minor)                                as tip_minor,
       sum(v.total_minor)                              as total_minor,
       count(distinct v.client_id)                     as clients
from public.visits v
join public.tenants t on t.id = v.tenant_id
where v.status in ('finalised','partially_refunded','refunded')
group by 1,2,3,4;

-- (05-indexes lines 230-232, adaptation A1: plain column unique index —
-- required for REFRESH ... CONCURRENTLY; see header.)
create unique index uq_mv_visits_daily on public.mv_visits_daily
  (tenant_id, location_id, staff_profile_id, on_date);

-- (05-indexes lines 234-244, verbatim.)
create materialized view public.mv_occupancy_daily as
select a.tenant_id,
       a.staff_profile_id,
       (a.start_at at time zone t.timezone)::date          as on_date,
       count(*)                                            as appointments,
       sum(a.duration_minutes)                             as booked_minutes,
       count(*) filter (where a.status = 'no_show')        as no_shows,
       count(*) filter (where a.status = 'cancelled')      as cancellations
from public.appointments a
join public.tenants t on t.id = a.tenant_id
group by 1,2,3;

-- (05-indexes lines 246-247, verbatim. staff_profile_id is NOT NULL on
-- appointments (0025), so no coalesce is needed here.)
create unique index uq_mv_occupancy_daily on public.mv_occupancy_daily
  (tenant_id, staff_profile_id, on_date);

-- (03-schema-features.sql lines 876-888, verbatim; adaptation A2 grants.)
create view public.client_stats
  with (security_invoker = true) as
select c.id as client_id,
       c.tenant_id,
       count(a.id) filter (where a.status = 'completed')          as completed_visits,
       count(a.id) filter (where a.status = 'no_show')             as no_shows,
       max(a.start_at) filter (where a.status = 'completed')       as last_visit_at,
       min(a.start_at)                                             as first_visit_at,
       coalesce(sum(v.total_minor) filter (where v.status = 'finalised'), 0) as lifetime_minor
from public.clients c
left join public.appointments a on a.client_id = c.id
left join public.visits v on v.appointment_id = a.id
group by c.id, c.tenant_id;


-- Booking-funnel events (Phase 10 plan Ruling 1 — no PII, no free text).
create table public.booking_funnel_events (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  kind           text not null check (kind in (
                   'page_viewed','service_selected','staff_selected',
                   'date_selected','slot_selected','slot_lost',
                   'details_started','booking_submitted','booking_confirmed',
                   'booking_failed')),
  appointment_id uuid references public.appointments(id) on delete set null,
  service_id     uuid references public.services(id) on delete set null,
  session_key    text not null,
  created_at     timestamptz not null default now()
);

create index idx_booking_funnel_events__tenant_kind_created
  on public.booking_funnel_events (tenant_id, kind, created_at desc);
create index idx_booking_funnel_events__tenant_created
  on public.booking_funnel_events (tenant_id, created_at desc);


-- Refresh markers written by the reports.refresh job (Phase 10 Task R2):
-- one row per (tenant, materialized view), read as the metrics' as_of.
create table public.reporting_meta (
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  mv_name      text not null,
  refreshed_at timestamptz not null,
  primary key (tenant_id, mv_name)
);


-- ----------------------------------------------------------------------------
-- Privileges (adaptations A2/A3): privileged/server access only. The
-- reporting loaders and refresh job run on the privileged executor with
-- tenant_id pinned in every statement (jobs/handlers pattern); the app
-- role (anon/authenticated) gets nothing on any 0043 object.
-- ----------------------------------------------------------------------------
revoke all on table public.mv_visits_daily, public.mv_occupancy_daily,
                     public.client_stats
  from anon, authenticated;

alter table public.booking_funnel_events enable row level security;
alter table public.reporting_meta          enable row level security;

revoke all on table public.booking_funnel_events, public.reporting_meta
  from anon, authenticated;

-- Self-check (04 §5, verbatim as in 0027/0040/0041). Views and
-- materialized views are relkind 'v'/'m', so this asserts every public
-- TABLE (the two created above) carries RLS.
do $$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ')
    into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and not c.relrowsecurity
     and c.relname not in ('schema_migrations');

  if v_missing is not null then
    raise exception 'RLS is not enabled on: %', v_missing;
  end if;
end $$;
