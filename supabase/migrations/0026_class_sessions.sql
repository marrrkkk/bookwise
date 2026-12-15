-- =============================================================================
-- Bookwise · 0026 class sessions + attendees
--
-- Blueprint label: 0007 Appointments and class sessions, class half
-- (renumbered 0026, see plan Ruling 1 — 0025 took the appointments /
-- occupancy half of the same blueprint section).
--
-- Verbatim sources: 02-schema-core.sql lines 675-699 (class_sessions +
-- indexes, fk_appointments__class_session), lines 748-782 (class_attendees
-- + capacity trigger function; the generated occupied columns on
-- class_sessions are lines 686-687, verbatim below);
-- 03-schema-features.sql lines 67-69 (fk_class_attendees__client — clients
-- exists since 0024, attendees are created here);
-- 04-rls-policies.sql §3 scheduling calls (lines 301-302);
-- 06-triggers.sql §4 capacity attachment (lines 79-81) and §5 class
-- occupancy sync (lines 137-167); §1 touch pattern (existence-guarded).
--
-- Ordering adaptation (completes 0025 adaptation A2): occupancy.class_
-- session_id was created column+UNIQUE without FK in 0025 because this
-- table did not exist yet; fk_occupancy__class_session is added here,
-- with the same ON DELETE CASCADE as the blueprint's inline column
-- reference (02-schema-core.sql line 720).
-- =============================================================================

-- (02-schema-core.sql lines 675-695, verbatim.)
create table public.class_sessions (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  service_id       uuid not null references public.services(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete restrict,
  location_id      uuid not null references public.locations(id) on delete restrict,
  start_at         timestamptz not null,
  end_at           timestamptz not null,
  timezone         text not null references public.time_zones(name),
  capacity         smallint not null check (capacity >= 1),
  occupied_start_at timestamptz generated always as (start_at) stored,
  occupied_end_at   timestamptz generated always as (end_at) stored,
  status           public.appointment_status not null default 'confirmed',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_class_sessions__order check (start_at < end_at)
);

create index idx_class_sessions__tenant_start on public.class_sessions (tenant_id, start_at);
create index idx_class_sessions__service_start on public.class_sessions (service_id, start_at);

-- (02-schema-core.sql lines 697-699, verbatim.)
alter table public.appointments
  add constraint fk_appointments__class_session
  foreign key (class_session_id) references public.class_sessions(id) on delete set null;

-- Completes 0025 A2: the FK half of occupancy.class_session_id.
alter table public.occupancy
  add constraint fk_occupancy__class_session
  foreign key (class_session_id) references public.class_sessions(id) on delete cascade;


-- Classes: one session row per occurrence, with capacity.
-- (02-schema-core.sql lines 748-759, verbatim.)
create table public.class_attendees (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  class_session_id uuid not null references public.class_sessions(id) on delete cascade,
  appointment_id   uuid not null references public.appointments(id) on delete cascade,
  client_id        uuid not null,
  status           text not null default 'booked' check (status in ('booked','attended','no_show','cancelled')),
  created_at       timestamptz not null default now(),
  unique (class_session_id, client_id)
);

create index idx_class_attendees__session on public.class_attendees (class_session_id);

-- (03-schema-features.sql lines 67-69, verbatim.)
alter table public.class_attendees
  add constraint fk_class_attendees__client
  foreign key (client_id) references public.clients(id) on delete restrict;

-- Capacity is enforced by the database, not by counting in application code.
-- (02-schema-core.sql lines 761-782, verbatim.)
create or replace function private.tg_class_attendees_capacity()
returns trigger language plpgsql as $$
declare
  v_capacity smallint;
  v_taken    int;
begin
  if new.status = 'cancelled' then
    return new;
  end if;
  select capacity into v_capacity
    from public.class_sessions where id = new.class_session_id for update;
  select count(*) into v_taken
    from public.class_attendees a
    where a.class_session_id = new.class_session_id
      and a.status <> 'cancelled'
      and a.id <> coalesce(new.id, gen_random_uuid());
  if v_taken >= v_capacity then
    raise exception 'class session is full' using errcode = '23514';
  end if;
  return new;
end $$;

-- (06-triggers.sql lines 79-81, verbatim.)
create trigger tg_class_attendees__capacity
  before insert or update on public.class_attendees
  for each row execute function private.tg_class_attendees_capacity();


-- Class-session occupancy sync (06-triggers.sql lines 137-167, verbatim).
create or replace function private.tg_class_sessions_sync_occupancy()
returns trigger language plpgsql
security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.status not in ('pending','confirmed','in_progress') then
    delete from public.occupancy where class_session_id = new.id;
    return new;
  end if;

  insert into public.occupancy
    (tenant_id, staff_profile_id, location_id, class_session_id, occupancy)
  values
    (new.tenant_id, new.staff_profile_id, new.location_id, new.id,
     tstzrange(new.start_at, new.end_at, '[)'))
  on conflict (class_session_id) do update
    set staff_profile_id = excluded.staff_profile_id,
        location_id      = excluded.location_id,
        occupancy        = excluded.occupancy;

  return new;
end $$;

create trigger tg_class_sessions__sync_occupancy
  after insert or update of status, start_at, end_at, staff_profile_id
  on public.class_sessions
  for each row execute function private.tg_class_sessions_sync_occupancy();


-- ----------------------------------------------------------------------------
-- RLS (04 §3 lines 301-302, verbatim arguments).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.class_sessions',          'appointment:read:all', 'appointment:write:all');
select private.apply_tenant_rls('public.class_attendees',         'appointment:read:all', 'appointment:write:all', true);

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block
-- as 0002/0003/0005). Attaches tg_class_sessions__touch_updated_at;
-- class_attendees has no updated_at column.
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

-- Every private helper is callable by an authenticated session (04 line 187).
grant execute on all functions in schema private to authenticated;

-- Self-check (04 §5, verbatim as in 0003/0005).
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
