-- =============================================================================
-- Bookwise · 0034 calendar sync: connections, external blocks, links, conflicts
--          + tenant policy columns + clients bounce flag (Phase 8)
--
-- Blueprint labels: 0006 Availability remainder (calendar_connections,
-- external_busy_blocks — excluded from 0023, "land with their creating
-- phase") + Phase 8 plan Ruling 13 push/conflict storage + Ruling 11
-- tenant columns.
--
-- Verbatim sources: 02-schema-core.sql lines 503-545 (calendar_connections
-- + partial unique, external_busy_blocks + unique + GiST suppression index);
-- 04-rls-policies.sql §3 availability generator calls (lines 295-296);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in
-- 0002/0003/0005/0023).
--
-- Additions (each marked inline):
--   A1. calendar_connections token columns (plan Ruling 5): encrypted at
--       rest via the Phase 7 forms crypto format.
--   A2. appointment_external_events + sync_conflicts (plan Ruling 13).
--   A3. tenants ALTER (plan Ruling 11) and clients.email_bounced_at
--       (Phase 8 job-07 bounce flag; clients shipped in 0024 has no
--       bounce column).
--   A4. RLS delete flags deviate from 04 lines 295-296 (both true):
--       calendar_connections is soft-revoked (revoked_at), never hard-
--       deleted by domain code → delete false. external_busy_blocks
--       keeps true (pull replaces/clears blocks). The two Ruling-13
--       tables follow their domain lifecycles: links are deleted on
--       disconnect/push-delete (true); conflicts are append + resolve-
--       by-update (false).
-- =============================================================================

-- (02-schema-core.sql lines 503-519, verbatim cols; A1 token cols added
-- after external_account_email.)
create table public.calendar_connections (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id       uuid not null references public.staff_profiles(id) on delete cascade,
  provider               text not null check (provider in ('google','microsoft')),
  direction              text not null default 'export' check (direction in ('import','export','two_way')),
  external_calendar_id   text not null,
  external_account_email citext,
  -- Phase 8 addition (plan Ruling 5, A1): OAuth tokens, encrypted at rest
  access_token_encrypted  text,
  refresh_token_encrypted text,
  token_expires_at        timestamptz,
  sync_token             text,
  channel_id             text,
  channel_expiry         timestamptz,
  last_synced_at         timestamptz,
  last_error             text,
  is_degraded            boolean not null default false,
  connected_at           timestamptz not null default now(),
  revoked_at             timestamptz
);

-- (02-schema-core.sql lines 521-523, verbatim.)
create unique index uq_calendar_connections__staff_provider
  on public.calendar_connections (staff_profile_id, provider, external_calendar_id)
  where revoked_at is null;


-- (02-schema-core.sql lines 526-545, verbatim.)
create table public.external_busy_blocks (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  connection_id    uuid not null references public.calendar_connections(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  provider_event_id text not null,
  interval         tstzrange not null,
  is_all_day       boolean not null default false,
  -- visible to the staff member only; never rendered for a manager
  summary          text,
  suppression      boolean not null default false,
  stale_since      timestamptz,
  updated_at       timestamptz not null default now()
);

create unique index uq_external_busy_blocks__event
  on public.external_busy_blocks (connection_id, provider_event_id);
create index idx_external_busy_blocks__staff_range
  on public.external_busy_blocks using gist (staff_profile_id, interval)
  where suppression = false;


-- Phase 8 addition (plan Ruling 13, A2): the pushed external event behind
-- one appointment on one connection; pull skips blocks matching a link.
create table public.appointment_external_events (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  appointment_id    uuid not null references public.appointments(id) on delete cascade,
  connection_id     uuid not null references public.calendar_connections(id) on delete cascade,
  provider_event_id text not null,
  created_at        timestamptz not null default now()
);

create unique index uq_appointment_external_events__connection_event
  on public.appointment_external_events (connection_id, provider_event_id);
create index idx_appointment_external_events__appointment
  on public.appointment_external_events (appointment_id);


-- Phase 8 addition (plan Ruling 13, A2): an external event overlapping a
-- live appointment. Appointments always win; a conflict is only ever
-- recorded and resolved by a human, never auto-applied.
create table public.sync_conflicts (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  appointment_id    uuid not null references public.appointments(id) on delete cascade,
  connection_id     uuid not null references public.calendar_connections(id) on delete cascade,
  external_event_id text not null,
  detected_at       timestamptz not null default now(),
  resolved_at       timestamptz,
  resolution        text,
  constraint ck_sync_conflicts__resolution check (
    resolution is null or resolution in ('keep_both','moved','ignored')
  )
);


-- Phase 8 additions (plan Ruling 11, A3).
alter table public.tenants
  add column auto_charge_no_show_fee boolean not null default false,
  add column require_card             boolean not null default false,
  add column sms_enabled              boolean not null default false,
  add column quiet_hours_start        time not null default '21:00',
  add column quiet_hours_end          time not null default '08:00';

-- Phase 8 addition (A3): hard-bounce flag set by the notification sender
-- (job-07); later sends to the client are suppressed while it is set.
alter table public.clients
  add column email_bounced_at timestamptz;


-- ----------------------------------------------------------------------------
-- RLS (04 §3 lines 295-296 arguments, with A4 delete-flag deviations;
-- the Ruling-13 tables take the same availability capabilities).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.calendar_connections',        'availability:read:all', 'availability:write:all');
select private.apply_tenant_rls('public.external_busy_blocks',        'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.appointment_external_events', 'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.sync_conflicts',              'availability:read:all', 'availability:write:all');

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block
-- as 0002/0003/0005/0023). Attaches tg_external_busy_blocks__touch_updated_at
-- (the only new table with updated_at; calendar_connections has none).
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
      -- adaptation: skip tables whose touch trigger already exists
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

-- Self-check (04 §5, verbatim as in 0003/0005/0023).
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
