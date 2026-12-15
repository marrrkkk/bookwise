-- =============================================================================
-- Bookwise · 0025 appointments, resources, holds, occupancy guarantee
--
-- Blueprint label: 0007 Appointments and class sessions (renumbered 0025,
-- see plan Ruling 1; class_sessions itself is split into 0026). The
-- appointments/occupancy half of the schema-core 0007 section lands here.
--
-- Verbatim sources: 02-schema-core.sql lines 552-672 (enums, appointments
-- incl. GENERATED occupied columns + agreement check + indexes,
-- appointment_resources, slot_holds), lines 714-745 (occupancy +
-- resource_occupancy + exclusions + GiST indexes — the 05 §1.1 busy set,
-- see adaptation A2 for the one ordering change); the FKs the blueprint
-- defers onto appointments from other files (03-schema-features.sql
-- lines 63-65 fk_appointments__client; 03 lines 561-563
-- fk_appointments__policy, per the 0013 header note);
-- 04-rls-policies.sql §3 scheduling calls (lines 299-303, appointments /
-- appointment_resources / slot_holds), §4.1 appointments + appointment_
-- resources select narrowing (lines 419-445), §4.2 clients_select
-- narrowing (lines 447-461, deferred here from 0024 — adaptation A3), and
-- the occupancy select-only block (lines 354-369);
-- 06-triggers.sql §5 occupancy sync (lines 92-134 appointments/resources
-- — the class-session half lands in 0026) and §6 transition guard +
-- immutable snapshot (lines 216-267); §1 touch pattern (existence-guarded).
--
-- Adaptations from the verbatim blueprint text (each marked inline):
--   A1. idempotency_key: schema-core appointments has no such column.
--       Added here per plan Review Focus (double-submit returns the SAME
--       appointment): nullable uuid + partial unique index
--       uq_appointments__tenant_idempotency on (tenant_id, idempotency_key)
--       where idempotency_key is not null. A partial UNIQUE INDEX, not a
--       constraint — Postgres unique constraints cannot be partial.
--   A2. occupancy.class_session_id is created WITHOUT its FK (column +
--       UNIQUE + owner check, as verbatim): class_sessions does not exist
--       until 0026, which adds fk_occupancy__class_session. The exclusion
--       constraint and both indexes are verbatim and present from here;
--       the class-session sync trigger lands in 0026 with its table.
--   A3. §4.2 clients_select narrowing lands here (0024 created clients
--       before appointments existed to reference).
--   A4. Slug lock (plan Ruling 15): private.tg_tenants_immutable_time()
--       (defined, unattached, in 0002) stays unattached — its visits leg
--       lands Phase 9. The slug check needs only appointments, which
--       exist now, so tg_tenants__lock_slug attaches here.
-- =============================================================================

-- (02-schema-core.sql lines 552-555, verbatim.)
create type public.appointment_status as enum (
  'pending','confirmed','in_progress','completed','no_show','cancelled','rescheduled'
);
create type public.appointment_source as enum ('public','admin','walk_in','api','waitlist_offer');

-- (02-schema-core.sql lines 557-624, verbatim, plus A1 idempotency_key.)
create table public.appointments (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  location_id          uuid not null references public.locations(id) on delete restrict,
  service_id           uuid not null references public.services(id) on delete restrict,
  staff_profile_id     uuid not null references public.staff_profiles(id) on delete restrict,
  client_id            uuid not null,               -- FK added below (clients landed in 0024)
  class_session_id     uuid,                       -- FK added in 0026 (class_sessions)

  -- time: the instant range the customer is told about
  start_at             timestamptz not null,
  end_at               timestamptz not null,
  -- the zone the booking was made in (for exact re-rendering)
  timezone             text not null references public.time_zones(name),
  -- buffers are declared before the generated columns that use them
  buffer_before_minutes smallint not null default 0 check (buffer_before_minutes between 0 and 240),
  buffer_after_minutes  smallint not null default 0 check (buffer_after_minutes between 0 and 240),
  -- the occupied interval is materialised so the exclusion constraint cannot
  -- drift from the columns it derives from (see 05-scheduling-engine.md §4).
  -- DEVIATION (measured, PG19): timestamptz ± interval is STABLE, so a
  -- GENERATED column over it is rejected (42P17) — make_interval and epoch
  -- forms fail the same way. A BEFORE trigger below recomputes both columns
  -- from start/end/buffers on every write, which preserves the invariant.
  occupied_start_at    timestamptz not null,
  occupied_end_at      timestamptz not null,

  -- frozen snapshot of what was sold
  duration_minutes     smallint not null check (duration_minutes between 5 and 1440),
  service_name         text not null,
  service_price_minor  bigint not null check (service_price_minor >= 0),
  addons_total_minor   bigint not null default 0 check (addons_total_minor >= 0),

  status               public.appointment_status not null default 'pending',
  source               public.appointment_source not null default 'public',

  -- the policy in force at booking time, and the client's acceptance of it
  policy_version_id    uuid,
  policy_agreement     jsonb,

  -- Phase 5 (A1): client-supplied idempotency key for submitBooking
  -- double-submit protection; unique per tenant where present (index below).
  idempotency_key      uuid,

  -- client-facing and internal text, kept separate
  client_note          text check (length(client_note) <= 2000),
  internal_note        text check (length(internal_note) <= 4000),

  -- cancellation and movement
  cancelled_at         timestamptz,
  cancelled_by         text check (cancelled_by in ('client','business','system')),
  cancellation_reason  text,
  rescheduled_to_id    uuid references public.appointments(id) on delete set null,
  rescheduled_from_id  uuid references public.appointments(id) on delete set null,
  series_id            uuid,
  -- DST annotation (§2.3 of 05-scheduling-engine.md)
  dst_ambiguous        boolean not null default false,
  -- admin override of working hours
  is_override          boolean not null default false,
  override_reason      text,

  -- lifecycle markers
  confirmed_at         timestamptz,
  checked_in_at        timestamptz,
  completed_at         timestamptz,
  no_show_at           timestamptz,
  auto_completed       boolean not null default false,

  created_at           timestamptz not null default now(),
  created_by           uuid,          -- member id, or null for a guest
  updated_at           timestamptz not null default now(),

  constraint ck_appointments__order check (start_at < end_at),
  constraint ck_appointments__agreement check (
    source <> 'public' or (policy_version_id is not null and policy_agreement is not null)
  )
);

-- FKs onto appointments that the blueprint defers from other files.
-- (03-schema-features.sql lines 63-65, verbatim — clients exists since 0024.)
alter table public.appointments
  add constraint fk_appointments__client
  foreign key (client_id) references public.clients(id) on delete restrict;

-- (03-schema-features.sql lines 561-563, verbatim — cancellation_policies
-- exists since 0013, which runs before 0025 numerically.)
alter table public.appointments
  add constraint fk_appointments__policy
  foreign key (policy_version_id) references public.cancellation_policies(id) on delete restrict;

-- NOTE ON THE GUARANTEE (02-schema-core.sql lines 626-638, verbatim in
-- substance): PostgreSQL does not support a partial exclusion constraint,
-- so the guarantee lives in public.occupancy (+ resource_occupancy): one
-- row per live booking, deleted at a terminal status. See
-- 04-architecture/05-scheduling-engine.md §4.

-- (02-schema-core.sql lines 640-645, verbatim.)
create index idx_appointments__tenant_start on public.appointments (tenant_id, start_at desc);
create index idx_appointments__staff_start on public.appointments (staff_profile_id, start_at);
create index idx_appointments__client on public.appointments (client_id, start_at desc);
create index idx_appointments__series on public.appointments (series_id) where series_id is not null;
create index idx_appointments__open on public.appointments (tenant_id, start_at)
  where status in ('pending','confirmed');

-- A1: at most one appointment per (tenant, idempotency_key) where a key
-- was supplied; keyless rows (admin-created) never collide.
create unique index uq_appointments__tenant_idempotency
  on public.appointments (tenant_id, idempotency_key)
  where idempotency_key is not null;


-- Resources an appointment occupies (the assignment; the occupancy itself is in
-- public.resource_occupancy below).
-- (02-schema-core.sql lines 650-657, verbatim.)
create table public.appointment_resources (
  appointment_id   uuid not null references public.appointments(id) on delete cascade,
  resource_id      uuid not null references public.resources(id) on delete restrict,
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  primary key (appointment_id, resource_id)
);

create index idx_appointment_resources__resource on public.appointment_resources (resource_id);


-- (02-schema-core.sql lines 660-672, verbatim.)
create table public.slot_holds (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  service_id       uuid not null references public.services(id) on delete cascade,
  session_key      text not null,
  occupancy        tstzrange not null,
  expires_at       timestamptz not null,
  created_at       timestamptz not null default now()
);

create index idx_slot_holds__staff_range on public.slot_holds using gist (staff_profile_id, occupancy);
create index idx_slot_holds__expiry on public.slot_holds (expires_at);


-- ----------------------------------------------------------------------------
-- THE GUARANTEE (02-schema-core.sql lines 702-745). Adaptation A2: the
-- class_session_id FK is deferred to 0026 (column + UNIQUE present now).
-- ----------------------------------------------------------------------------

create table public.occupancy (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete set null,
  appointment_id   uuid unique references public.appointments(id) on delete cascade,
  class_session_id uuid unique,   -- FK added in 0026 (adaptation A2)
  occupancy        tstzrange not null,
  created_at       timestamptz not null default now(),
  constraint ck_occupancy__owner check (num_nonnulls(appointment_id, class_session_id) = 1),
  constraint occupancy_staff_no_overlap
    exclude using gist (staff_profile_id with =, occupancy with &&)
);

create index idx_occupancy__staff on public.occupancy using gist (staff_profile_id, occupancy);
create index idx_occupancy__tenant on public.occupancy (tenant_id, lower(occupancy));


-- Resources a live appointment occupies. Same shape and same guarantee: a
-- cancelled appointment has no row, so the room is free.
create table public.resource_occupancy (
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  resource_id    uuid not null references public.resources(id) on delete restrict,
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  occupancy      tstzrange not null,
  primary key (appointment_id, resource_id),
  constraint resource_occupancy_no_overlap
    exclude using gist (resource_id with =, occupancy with &&)
);

create index idx_resource_occupancy__resource
  on public.resource_occupancy using gist (resource_id, occupancy);


-- ----------------------------------------------------------------------------
-- Triggers: occupancy sync (06 §5, verbatim-adapted), status transition
-- guard + immutable snapshot (06 §6, verbatim), tenant slug lock (A4).
-- ----------------------------------------------------------------------------

-- Occupied-interval materialisation (deviation above): recomputed from
-- start/end/buffers on every insert/update; caller-supplied values are
-- overwritten, so the exclusion constraint can never drift.
create or replace function private.tg_appointments_set_occupied()
returns trigger language plpgsql
as $$
begin
  new.occupied_start_at := new.start_at - new.buffer_before_minutes * interval '1 minute';
  new.occupied_end_at   := new.end_at   + new.buffer_after_minutes  * interval '1 minute';
  return new;
end $$;

create trigger tg_appointments__set_occupied
  before insert or update on public.appointments
  for each row execute function private.tg_appointments_set_occupied();

-- (06-triggers.sql lines 92-129, verbatim.)
create or replace function private.tg_appointments_sync_occupancy()
returns trigger language plpgsql
security definer set search_path = ''
as $$
declare
  v_interval tstzrange;
  v_live     boolean;
begin
  if tg_op = 'DELETE' then
    return old;  -- on delete cascade removes the row
  end if;

  v_live     := new.status in ('pending','confirmed','in_progress');
  v_interval := tstzrange(new.occupied_start_at, new.occupied_end_at, '[)');

  if not v_live then
    -- A cancelled, completed, no-show or rescheduled booking frees its slot.
    delete from public.occupancy where appointment_id = new.id;
    delete from public.resource_occupancy where appointment_id = new.id;
    return new;
  end if;

  insert into public.occupancy
    (tenant_id, staff_profile_id, location_id, appointment_id, occupancy)
  values
    (new.tenant_id, new.staff_profile_id, new.location_id, new.id, v_interval)
  on conflict (appointment_id) do update
    set staff_profile_id = excluded.staff_profile_id,
        location_id      = excluded.location_id,
        occupancy        = excluded.occupancy;

  update public.resource_occupancy
     set occupancy = v_interval
   where appointment_id = new.id
     and occupancy <> v_interval;

  return new;
end $$;

-- (06-triggers.sql lines 131-134, verbatim, minus the OF column list:)
-- occupied_* are trigger-maintained now, so an UPDATE that only sets
-- start_at must still re-sync; UPDATE OF occupied_* would not fire.
create trigger tg_appointments__sync_occupancy
  after insert or update
  on public.appointments
  for each row execute function private.tg_appointments_sync_occupancy();


-- (06-triggers.sql lines 170-205, verbatim.)
create or replace function private.tg_appointment_resources_sync()
returns trigger language plpgsql
security definer set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end   timestamptz;
  v_status public.appointment_status;
begin
  if tg_op = 'DELETE' then
    delete from public.resource_occupancy
     where appointment_id = old.appointment_id and resource_id = old.resource_id;
    return old;
  end if;

  select a.occupied_start_at, a.occupied_end_at, a.status
    into v_start, v_end, v_status
    from public.appointments a
   where a.id = new.appointment_id;

  if v_status not in ('pending','confirmed','in_progress') then
    return new;
  end if;

  insert into public.resource_occupancy (appointment_id, resource_id, tenant_id, occupancy)
  values (new.appointment_id, new.resource_id, new.tenant_id,
          tstzrange(v_start, v_end, '[)'))
  on conflict (appointment_id, resource_id) do update
    set occupancy = excluded.occupancy;

  return new;
end $$;

create trigger tg_appointment_resources__sync_occupancy
  after insert or delete on public.appointment_resources
  for each row execute function private.tg_appointment_resources_sync();


-- Appointment status transitions (06-triggers.sql lines 216-238, verbatim).
create or replace function private.tg_appointments_transition_guard()
returns trigger language plpgsql as $$
declare
  v_allowed text[] := array[
    'pending->confirmed','pending->cancelled','pending->rescheduled',
    'confirmed->in_progress','confirmed->completed','confirmed->no_show',
    'confirmed->cancelled','confirmed->rescheduled',
    'in_progress->completed','in_progress->cancelled',
    'completed->no_show','completed->in_progress',
    'no_show->completed'
  ];
begin
  if new.status <> old.status
     and not ((old.status::text || '->' || new.status::text) = any (v_allowed)) then
    raise exception 'illegal appointment transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_appointments__transition_guard
  before update of status on public.appointments
  for each row execute function private.tg_appointments_transition_guard();


-- The frozen snapshot on an appointment (06-triggers.sql lines 249-267, verbatim).
create or replace function private.tg_appointments_immutable_snapshot()
returns trigger language plpgsql as $$
begin
  if new.duration_minutes    <> old.duration_minutes
     or new.service_price_minor <> old.service_price_minor
     or new.addons_total_minor  <> old.addons_total_minor
     or new.buffer_before_minutes <> old.buffer_before_minutes
     or new.buffer_after_minutes  <> old.buffer_after_minutes
     or new.service_name        <> old.service_name then
    raise exception
      'an appointment''s price, duration and buffers are frozen at creation'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_appointments__immutable_snapshot
  before update on public.appointments
  for each row execute function private.tg_appointments_immutable_snapshot();


-- Tenant slug lock (adaptation A4, plan Ruling 15): the slug is the public
-- booking URL (/b/[slug]); once a tenant has any appointment it is
-- immutable, like timezone (tg_tenants_immutable_time, 0002 — still
-- unattached: its visits leg lands Phase 9, so the tz/currency lock stays
-- deferred there, per Ruling 15).
create or replace function private.tg_tenants_lock_slug()
returns trigger language plpgsql as $$
begin
  if new.slug <> old.slug and exists (
    select 1 from public.appointments a where a.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.slug is immutable after the first appointment'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_tenants__lock_slug
  before update of slug on public.tenants
  for each row
  when (new.slug is distinct from old.slug)
  execute function private.tg_tenants_lock_slug();


-- ----------------------------------------------------------------------------
-- RLS. Generator calls (04 §3 lines 299-303 scheduling subset, verbatim
-- arguments), then the §4.1 narrowing, the 0024-deferred §4.2 clients
-- narrowing (A3), and the occupancy select-only block verbatim — the
-- generator does not support a read-only table with a bespoke select
-- clause, so occupancy follows 04's hand-written block (lines 358-369),
-- the same approach 0013 used for append-only cancellation_policies.
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.appointments',            'appointment:read:all', 'appointment:write:all');
select private.apply_tenant_rls('public.appointment_resources',   'appointment:read:all', 'appointment:write:all', true);
select private.apply_tenant_rls('public.slot_holds',              'appointment:read:all', 'appointment:write:all', true);

-- 4.1 Appointments — staff sees only their own; a client sees only their own.
-- (04-rls-policies.sql lines 419-445, verbatim. authz_client_ids is the
-- 0024 stub returning '{}' until Phase 7.)
drop policy appointments_select on public.appointments;
create policy appointments_select on public.appointments
  for select to authenticated
  using (
    -- any member with the all-tenant read capability
    private.authz_can(tenant_id, 'appointment:read:all')
    -- a staff member, for their own column
    or ( staff_profile_id = private.authz_staff_profile_id(tenant_id)
         and private.authz_can(tenant_id, 'appointment:read:own') )
    -- a client account, for their own bookings
    or client_id = any (private.authz_client_ids(tenant_id))
  );

-- The same narrowing for the tables that hang off an appointment.
drop policy appointment_resources_select on public.appointment_resources;
create policy appointment_resources_select on public.appointment_resources
  for select to authenticated
  using (
    private.authz_can(tenant_id, 'appointment:read:all')
    or exists (
      select 1 from public.appointments a
      where a.id = appointment_resources.appointment_id
        and ( a.staff_profile_id = private.authz_staff_profile_id(a.tenant_id)
              or a.client_id = any (private.authz_client_ids(a.tenant_id)) )
    )
  );

-- 4.2 Clients — a staff member sees only clients they have served.
-- (04-rls-policies.sql lines 447-461, verbatim; lands here per A3.)
drop policy clients_select on public.clients;
create policy clients_select on public.clients
  for select to authenticated
  using (
    private.authz_can(tenant_id, 'client:read:all')
    or ( id = any (private.authz_client_ids(tenant_id)) )
    or ( private.authz_can(tenant_id, 'client:read:own')
         and exists (
           select 1 from public.appointments a
           where a.client_id = clients.id
             and a.staff_profile_id = private.authz_staff_profile_id(clients.tenant_id)
             limit 1
         ) )
  );

-- The occupancy rows are the guarantee's own data. A member may read them and must
-- never write them: they are maintained by security-definer triggers, so a direct
-- write would let a member place an overlapping row and defeat the constraint's
-- purpose as a guarantee.
-- (04-rls-policies.sql lines 354-369, verbatim.)
alter table public.occupancy enable row level security;
alter table public.resource_occupancy enable row level security;
revoke all on table public.occupancy, public.resource_occupancy from anon, authenticated;
grant select on table public.occupancy, public.resource_occupancy to authenticated;

create policy occupancy_select on public.occupancy
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

create policy resource_occupancy_select on public.resource_occupancy
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block as
-- 0002/0003/0005). Attaches tg_appointments__touch_updated_at;
-- appointment_resources, slot_holds, occupancy and resource_occupancy
-- have no updated_at column.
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

-- Every private helper is callable by an authenticated session (04 line
-- 187; 0003 granted the then-existing set).
grant execute on all functions in schema private to authenticated;

-- Self-check (04 §5, verbatim as in 0003/0005). The 06 §10 trigger
-- self-check is NOT run here: tg_tenants_immutable_time is intentionally
-- unattached until visits exists (Phase 9) — see 0002 header / A4 above.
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
