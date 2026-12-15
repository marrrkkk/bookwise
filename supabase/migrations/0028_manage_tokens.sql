-- =============================================================================
-- Bookwise · 0028 appointment manage tokens (+ class occupancy correction)
--
-- Blueprint label: manage-token storage for 07-workflows/01-customer-booking.md
-- §8 (token rules: 256-bit random, stored hashed, expiry end_at + 30 days;
-- rotation: "A new token is issued on each confirmation email; old tokens
-- stay valid until expiry"). schema-core has no token column/table, and a
-- column could not hold the multi-token-per-appointment rotation rule, so
-- tokens live in their own table here (one row per issued token).
--
-- RLS: enabled with NO policies and no grants to anon/authenticated — a
-- stricter posture than occupancy's select-only block (0025). Manage reads
-- and writes go through the privileged executor (M5 resolves the tenant
-- from the slug/token, then pins tenant_id in SQL); no signed-in member
-- ever reads or writes this table through RLS.
--
-- Correction C1 (M4, blueprint bug): the verbatim occupancy triggers from
-- 0025 also fire for class-attendee appointments, so every seat of a class
-- would insert its own staff (and resource) occupancy row over the
-- session's interval and the exclusion constraint would refuse the second
-- seat. 04-domain-model.md §3.1 resolves the intent: a class session is
-- the one occupancy row ("a session with 8 attendees is not 8 overlapping
-- appointments", 05-scheduling-engine.md §4.2) — attendee appointments
-- carry the price/client snapshot but must not occupy staff/resources
-- themselves. The functions below are the 0025 bodies plus that exemption;
-- triggers are unchanged (CREATE OR REPLACE FUNCTION keeps attachments).
-- Resource occupancy for a class session itself has no home in
-- resource_occupancy (its PK is appointment-keyed); session-level resource
-- guarding is deferred with the Phase 6 calendar composer.
-- =============================================================================

create table public.appointment_manage_tokens (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  token_hash     text not null unique,
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz
);

create index idx_appointment_manage_tokens__appointment
  on public.appointment_manage_tokens (appointment_id);

-- Privileged-only: enable RLS, revoke everything, create NO policies.
alter table public.appointment_manage_tokens enable row level security;
revoke all on table public.appointment_manage_tokens from public, anon, authenticated;


-- ----------------------------------------------------------------------------
-- Correction C1: class-attendee appointments do not occupy staff/resources;
-- the class session's own occupancy row (0026) does. Verbatim 0025 bodies
-- with the exemption marked.
-- ----------------------------------------------------------------------------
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

  -- C1: a class attendee's appointment never occupies the instructor;
  -- the session row does (one row per session, any number of seats).
  if new.class_session_id is not null then
    delete from public.occupancy where appointment_id = new.id;
    delete from public.resource_occupancy where appointment_id = new.id;
    return new;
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

create or replace function private.tg_appointment_resources_sync()
returns trigger language plpgsql
security definer set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end   timestamptz;
  v_status public.appointment_status;
  v_class_session_id uuid;
begin
  if tg_op = 'DELETE' then
    delete from public.resource_occupancy
     where appointment_id = old.appointment_id and resource_id = old.resource_id;
    return old;
  end if;

  select a.occupied_start_at, a.occupied_end_at, a.status, a.class_session_id
    into v_start, v_end, v_status, v_class_session_id
    from public.appointments a
   where a.id = new.appointment_id;

  -- C1: same exemption as the staff row above — per-seat resource rows
  -- would refuse every seat after the first.
  if v_class_session_id is not null then
    delete from public.resource_occupancy
     where appointment_id = new.appointment_id and resource_id = new.resource_id;
    return new;
  end if;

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


-- Self-check (04 §5, verbatim as in 0003/0005/0025).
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
