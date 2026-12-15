-- =============================================================================
-- Bookwise · 0023 availability: timerange, rules, overrides, time off, blocks
--
-- Blueprint label: 0006 Availability (renumbered 0023, see plan Ruling 1 —
-- repo 0006 is taken by 0006_staff_services_delete.sql).
--
-- Verbatim sources: 02-schema-core.sql lines 391-500 (timerange type +
-- private.time_subtype_diff, availability_rules + overlap EXCLUDE GiST,
-- override_kind + availability_overrides, time_off_status + time_off,
-- calendar_blocks, and their indexes, which are also the
-- 05-indexes-performance-seed.md §1.1 set for these tables);
-- 04-rls-policies.sql §3 availability generator calls (lines 291-294) and
-- §4.3 own-or-all narrowing for availability_rules (lines 478-506);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in 0002/0003/0005).
--
-- Excluded from the blueprint 0006 section: calendar_connections and
-- external_busy_blocks (02 lines 503-545) — external calendar sync is
-- Phase 8 (plan Ruling 7 seam); they land with their creating phase.
--
-- availability_rules has no updated_at column (verbatim schema), so the
-- touch DO block attaches only to availability_overrides, time_off and
-- calendar_blocks.
--
-- Note on the exclusion constraint: the schema comment says "same person,
-- location and weekday", but the verbatim constraint omits location_id, so
-- overlapping rules for one staff member on one weekday conflict across
-- locations too. Verbatim DDL wins; flagged in the M1 report.
-- =============================================================================

-- A range over `time`, needed so that availability rules can carry an exclusion
-- constraint (two rules for the same person and weekday must not overlap).
-- subtype_diff is supplied so the GiST index is efficient (PostgreSQL docs,
-- "Defining New Range Types").
-- (02-schema-core.sql lines 397-409, verbatim.)
create function private.time_subtype_diff(x time, y time) returns float8
  language sql immutable strict as $$
    select extract(epoch from (x - y))::float8
  $$;

create type public.timerange as range (
  subtype = time,
  subtype_diff = private.time_subtype_diff
);

-- (02-schema-core.sql lines 411-424, verbatim.)
create table public.availability_rules (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid not null references public.locations(id) on delete cascade,
  weekday          smallint not null check (weekday between 0 and 6),
  start_time       time not null,
  end_time         time not null,
  created_at       timestamptz not null default now(),
  constraint ck_availability_rules__order check (start_time < end_time)
);

create index idx_availability_rules__staff on public.availability_rules
  (staff_profile_id, weekday, start_time);

-- Two rules for the same person, location and weekday must not overlap in wall time.
-- (02-schema-core.sql lines 427-433, verbatim.)
alter table public.availability_rules
  add constraint availability_rules_no_overlap
  exclude using gist (
    staff_profile_id with =,
    weekday with =,
    public.timerange(start_time, end_time) with &&
  );


-- (02-schema-core.sql lines 436-456, verbatim.)
create type public.override_kind as enum ('closed','custom');

create table public.availability_overrides (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete cascade,
  on_date          date not null,
  kind             public.override_kind not null,
  -- when kind = 'custom': [{"start":"09:00","end":"13:00"}, …]
  blocks           jsonb not null default '[]'::jsonb,
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_availability_overrides__blocks check (
    (kind = 'closed' and blocks = '[]'::jsonb) or (kind = 'custom' and jsonb_array_length(blocks) > 0)
  )
);

create unique index uq_availability_overrides__staff_date
  on public.availability_overrides (staff_profile_id, on_date);


-- (02-schema-core.sql lines 459-480, verbatim.)
create type public.time_off_status as enum ('requested','approved','declined','cancelled');

create table public.time_off (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  start_at         timestamptz not null,
  end_at           timestamptz not null,
  reason           text,
  status           public.time_off_status not null default 'requested',
  requested_by     uuid references public.members(id),
  decided_by       uuid references public.members(id),
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_time_off__order check (start_at < end_at)
);

create index idx_time_off__staff_range on public.time_off using gist (
  staff_profile_id,
  tstzrange(start_at, end_at, '[)')
) where status = 'approved';


-- (02-schema-core.sql lines 483-500, verbatim.)
create table public.calendar_blocks (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete set null,
  start_at         timestamptz not null,
  end_at           timestamptz not null,
  title            text not null default 'Blocked',
  note             text,
  created_by       uuid references public.members(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_calendar_blocks__order check (start_at < end_at)
);

create index idx_calendar_blocks__staff_range on public.calendar_blocks using gist (
  staff_profile_id, tstzrange(start_at, end_at, '[)')
);


-- ----------------------------------------------------------------------------
-- RLS (04 §3 availability calls, lines 291-294, verbatim arguments).
-- calendar_blocks deliberately uses 'availability:write:own' there: the
-- generator's write check is that single capability, and staff hold
-- availability:write:own but not availability:write:all. availability_rules
-- is then narrowed to own-or-all by §4.3 below (the generator has no
-- own-or-all flag — prior migrations replicate this drop-and-recreate
-- approach, cf. 0003 §4.4 / 0005 A1).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.availability_rules',      'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.availability_overrides',  'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.time_off',                'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.calendar_blocks',         'availability:read:all', 'availability:write:own', true);

-- 4.3 Availability — a staff member may edit their own rules; managers anyone's.
-- (04-rls-policies.sql lines 478-506, verbatim.)
drop policy availability_rules_insert on public.availability_rules;
drop policy availability_rules_update on public.availability_rules;
drop policy availability_rules_delete on public.availability_rules;
create policy availability_rules_insert on public.availability_rules
  for insert to authenticated
  with check (
    private.authz_can(tenant_id, 'availability:write:all')
    or ( staff_profile_id = private.authz_staff_profile_id(tenant_id)
         and private.authz_can(tenant_id, 'availability:write:own') )
  );
create policy availability_rules_update on public.availability_rules
  for update to authenticated
  using (
    private.authz_can(tenant_id, 'availability:write:all')
    or staff_profile_id = private.authz_staff_profile_id(tenant_id)
  )
  with check (
    private.authz_can(tenant_id, 'availability:write:all')
    or ( staff_profile_id = private.authz_staff_profile_id(tenant_id)
         and private.authz_can(tenant_id, 'availability:write:own') )
  );
create policy availability_rules_delete on public.availability_rules
  for delete to authenticated
  using (
    private.authz_can(tenant_id, 'availability:write:all')
    or ( staff_profile_id = private.authz_staff_profile_id(tenant_id)
         and private.authz_can(tenant_id, 'availability:write:own') )
  );

-- updated_at maintenance (06-triggers.sql §1 pattern, existence-guarded —
-- adaptation, same block as 0002/0003/0005; the function
-- private.tg_touch_updated_at() already exists from 0002). Attaches
-- tg_<table>__touch_updated_at to availability_overrides, time_off and
-- calendar_blocks. availability_rules has no updated_at column.
do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relkind = 'r'
      and a.attname = 'updated_at'
      and not a.attisdropped
      -- adaptation: skip tables whose touch trigger already exists (0002/0003/0005)
      and not exists (
        select 1 from pg_trigger tr
        where tr.tgrelid = c.oid
          and tr.tgname = format('tg_%s__touch_updated_at', c.relname)
          and not tr.tgisinternal
      )
  loop
    execute format(
      'create trigger tg_%1$s__touch_updated_at
         before update on public.%1$s
         for each row execute function private.tg_touch_updated_at()',
      t.relname
    );
  end loop;
end $$;

-- Self-check (04 §5, verbatim as in 0003/0005): a public table without RLS
-- refuses to complete this migration.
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
