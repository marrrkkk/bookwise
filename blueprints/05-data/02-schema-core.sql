-- =============================================================================
-- Bookwise · Core schema: identity, tenancy, catalog, scheduling
-- Part 1 of 2. Feature schema (commerce, clients, engagement, platform) lives in
-- 03-schema-features.sql. RLS policies live in 04-rls-policies.sql.
--
-- Conventions: see 01-conventions.md. Every money amount is bigint minor units.
-- Every instant is timestamptz. Every tenant-owned table carries tenant_id.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 0001 · Extensions and schemas
-- ----------------------------------------------------------------------------

create extension if not exists "pgcrypto";   -- gen_random_uuid
create extension if not exists "btree_gist"; -- required for EXCLUDE (scalar =, range &&)
create extension if not exists "citext";     -- case-insensitive email and slug
create extension if not exists "pg_trgm";    -- client name search

create schema if not exists private;         -- helpers not exposed to the Data API
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;


-- ----------------------------------------------------------------------------
-- 0002 · Reference data
-- ----------------------------------------------------------------------------

-- IANA zone identifiers, used for validation and for pickers.
create table public.time_zones (
  name          text primary key,
  utc_offset_now interval,
  updated_at    timestamptz not null default now()
);

create table public.currencies (
  code            char(3) primary key,
  minor_unit      smallint not null check (minor_unit between 0 and 4),
  symbol          text not null,
  name            text not null
);

insert into public.currencies (code, minor_unit, symbol, name) values
  ('USD', 2, '$',  'US Dollar'),
  ('EUR', 2, '€',  'Euro'),
  ('GBP', 2, '£',  'Pound Sterling'),
  ('PHP', 2, '₱',  'Philippine Peso'),
  ('AUD', 2, 'A$', 'Australian Dollar'),
  ('CAD', 2, 'C$', 'Canadian Dollar'),
  ('SGD', 2, 'S$', 'Singapore Dollar'),
  ('AED', 2, 'د.إ','UAE Dirham'),
  ('JPY', 0, '¥',  'Yen')
  on conflict (code) do nothing;


-- ----------------------------------------------------------------------------
-- 0003 · Tenants, locations, branding, policies
-- ----------------------------------------------------------------------------

create type public.tenant_plan as enum ('trial', 'starter', 'growth', 'scale');

create table public.tenants (
  id                       uuid primary key default gen_random_uuid(),
  slug                     citext not null,
  name                     text not null check (length(btrim(name)) between 1 and 120),
  -- immutable after creation (trigger enforces)
  timezone                 text not null references public.time_zones(name),
  currency                 char(3) not null references public.currencies(code),
  locale                   text not null default 'en-US',
  -- branding (booking page only)
  logo_url                 text,
  cover_url                text,
  brand_color              text check (brand_color ~* '^#[0-9a-f]{6}$'),
  display_font             text not null default 'system'
                             check (display_font in ('system','editorial','geometric')),
  -- booking behaviour
  slot_granularity_minutes smallint not null default 15
                             check (slot_granularity_minutes in (5,10,15,20,30,60)),
  min_notice_minutes       int not null default 120 check (min_notice_minutes >= 0),
  max_advance_days         smallint not null default 120 check (max_advance_days between 1 and 730),
  hold_minutes             smallint not null default 10 check (hold_minutes between 5 and 30),
  allow_any_staff          boolean not null default true,
  show_unavailable_slots   boolean not null default false,
  allow_guest_booking      boolean not null default true,
  -- contact for the booking page
  phone                    text,
  email                    citext,
  website                  text,
  about                    text check (length(about) <= 2000),
  -- plan
  plan                     public.tenant_plan not null default 'trial',
  trial_ends_at            timestamptz,
  is_discoverable          boolean not null default false, -- reserved (open question Q2)
  -- lifecycle
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  deleted_at               timestamptz
);

create unique index uq_tenants__slug on public.tenants (slug) where deleted_at is null;

-- Timezone and currency are immutable once the tenant has any appointment,
-- because changing them retroactively alters history.
create or replace function private.tg_tenants_immutable_time()
returns trigger language plpgsql as $$
begin
  if new.timezone <> old.timezone and exists (
    select 1 from public.appointments a where a.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.timezone is immutable after the first appointment'
      using errcode = '23514';
  end if;
  if new.currency <> old.currency and exists (
    select 1 from public.visits v where v.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.currency is immutable after the first visit'
      using errcode = '23514';
  end if;
  return new;
end $$;


create table public.locations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  name          text not null check (length(btrim(name)) between 1 and 120),
  timezone      text not null references public.time_zones(name),
  address_line1 text,
  address_line2 text,
  city          text,
  region        text,
  postal_code   text,
  country_code  char(2),
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  phone         text,
  email         citext,
  -- weekly opening hours: {"mon":[["09:00","17:00"]], "tue":[…], …}
  hours         jsonb not null default '{}'::jsonb,
  is_active     boolean not null default true,
  position      smallint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index idx_locations__tenant on public.locations (tenant_id, position);


-- ----------------------------------------------------------------------------
-- 0004 · Identity: members, staff profiles, invitations
-- ----------------------------------------------------------------------------

create type public.member_role as enum ('owner','manager','staff','front_desk','readonly');

create table public.members (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  -- auth identity; nullable until an invitation is accepted
  user_id        uuid,
  email          citext not null,
  display_name   text not null check (length(btrim(display_name)) between 1 and 80),
  role           public.member_role not null default 'staff',
  phone          text,
  avatar_url     text,
  timezone       text references public.time_zones(name),
  locale         text,
  -- preferences
  theme          text not null default 'light' check (theme in ('light','dark','system')),
  density        text not null default 'default' check (density in ('compact','default','touch')),
  time_format    text not null default '12h' check (time_format in ('12h','24h')),
  -- lifecycle
  invited_by     uuid references public.members(id),
  invited_at     timestamptz,
  joined_at      timestamptz,
  deactivated_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint ck_members__owner_has_user check (role <> 'owner' or user_id is not null)
);

create unique index uq_members__tenant_email on public.members (tenant_id, email);
create index idx_members__user on public.members (user_id) where user_id is not null;
create index idx_members__tenant_active on public.members (tenant_id) where deactivated_at is null;

-- A tenant must always retain at least one active owner.
create or replace function private.tg_members_ensure_owner()
returns trigger language plpgsql as $$
begin
  if (tg_op = 'UPDATE' and old.role = 'owner' and (new.role <> 'owner' or new.deactivated_at is not null))
     or tg_op = 'DELETE' then
    if not exists (
      select 1 from public.members m
      where m.tenant_id = coalesce(old.tenant_id, new.tenant_id)
        and m.role = 'owner'
        and m.deactivated_at is null
        and m.id <> old.id
    ) then
      raise exception 'a tenant must keep at least one active owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end $$;


create table public.staff_profiles (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  member_id      uuid not null references public.members(id) on delete cascade,
  default_location_id uuid references public.locations(id) on delete set null,
  title          text,
  bio            text check (length(bio) <= 1000),
  color          text not null default 'data-1'
                   check (color ~ '^data-[1-8]$'),
  is_bookable    boolean not null default true,
  position       smallint not null default 0,
  -- booking limits that apply across all this person's services
  max_daily_appointments int,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create unique index uq_staff_profiles__member on public.staff_profiles (member_id);
create index idx_staff_profiles__tenant on public.staff_profiles (tenant_id, position);


create table public.invitations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  email       citext not null,
  role        public.member_role not null,
  token_hash  text not null,
  invited_by  uuid references public.members(id),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  created_at  timestamptz not null default now()
);

create unique index uq_invitations__token on public.invitations (token_hash);
create index idx_invitations__tenant_email on public.invitations (tenant_id, email);


-- ----------------------------------------------------------------------------
-- 0005 · Catalog: categories, services, add-ons, resources
-- ----------------------------------------------------------------------------

create type public.service_kind as enum ('appointment','class');
create type public.service_visibility as enum ('public','link','hidden');
create type public.resource_requirement as enum ('required','optional');
create type public.deposit_mode as enum ('none','fixed','percent','full');

create table public.service_categories (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 80),
  description text,
  position    smallint not null default 0,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index idx_service_categories__tenant on public.service_categories (tenant_id, position)
  where archived_at is null;


create table public.services (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references public.tenants(id) on delete cascade,
  category_id            uuid references public.service_categories(id) on delete set null,
  kind                   public.service_kind not null default 'appointment',
  name                   text not null check (length(btrim(name)) between 1 and 120),
  slug                   citext not null,
  description            text check (length(description) <= 2000),
  image_url              text,
  color                  text check (color ~ '^data-[1-8]$'),

  -- time
  duration_minutes       smallint not null check (duration_minutes between 5 and 1440
                                                  and duration_minutes % 5 = 0),
  buffer_before_minutes  smallint not null default 0 check (buffer_before_minutes between 0 and 240),
  buffer_after_minutes   smallint not null default 0 check (buffer_after_minutes between 0 and 240),

  -- money
  price_minor            bigint not null default 0 check (price_minor >= 0),
  tax_rate_bps           int check (tax_rate_bps between 0 and 10000),
  tax_inclusive          boolean not null default false,

  -- booking rules
  visibility             public.service_visibility not null default 'public',
  min_notice_minutes     int check (min_notice_minutes >= 0),
  max_advance_days       smallint check (max_advance_days between 1 and 730),
  max_per_client_per_day smallint check (max_per_client_per_day > 0),
  requires_approval      boolean not null default false,

  -- payment at booking
  deposit_mode           public.deposit_mode not null default 'none',
  deposit_value_minor    bigint check (deposit_value_minor >= 0),
  deposit_percent_bps    int check (deposit_percent_bps between 0 and 10000),

  -- forms
  intake_form_id         uuid,   -- FK added after forms table (see 03-schema-features.sql)

  -- class behaviour
  capacity               smallint not null default 1 check (capacity >= 1),

  position               smallint not null default 0,
  archived_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint ck_services__deposit_consistent check (
    (deposit_mode = 'none'   and deposit_value_minor is null and deposit_percent_bps is null)
    or (deposit_mode = 'fixed'   and deposit_value_minor is not null and deposit_value_minor > 0)
    or (deposit_mode = 'percent' and deposit_percent_bps is not null and deposit_percent_bps > 0)
    or (deposit_mode = 'full')
  ),
  constraint ck_services__class_capacity check (kind <> 'class' or capacity >= 2),
  constraint ck_services__appointment_capacity check (kind <> 'appointment' or capacity = 1)
);

create unique index uq_services__tenant_slug on public.services (tenant_id, slug)
  where archived_at is null;
create index idx_services__tenant_active on public.services (tenant_id, position)
  where archived_at is null;
create index idx_services__public on public.services (tenant_id, category_id)
  where archived_at is null and visibility = 'public';


create table public.addons (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  name             text not null check (length(btrim(name)) between 1 and 80),
  duration_minutes smallint not null default 0 check (duration_minutes between 0 and 240),
  price_minor      bigint not null default 0 check (price_minor >= 0),
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index idx_addons__tenant on public.addons (tenant_id) where archived_at is null;


create table public.service_addons (
  service_id uuid not null references public.services(id) on delete cascade,
  addon_id   uuid not null references public.addons(id) on delete cascade,
  position   smallint not null default 0,
  primary key (service_id, addon_id)
);


create table public.resources (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 80),
  kind        text not null default 'room' check (kind in ('room','chair','equipment','vehicle','other')),
  description text,
  is_active   boolean not null default true,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index idx_resources__tenant_location on public.resources (tenant_id, location_id)
  where archived_at is null;


create table public.service_resources (
  service_id  uuid not null references public.services(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  requirement public.resource_requirement not null default 'required',
  primary key (service_id, resource_id)
);


create table public.staff_services (
  staff_profile_id       uuid not null references public.staff_profiles(id) on delete cascade,
  service_id             uuid not null references public.services(id) on delete cascade,
  tenant_id              uuid not null references public.tenants(id) on delete cascade,
  -- per-staff overrides; null means "use the service's value"
  duration_minutes       smallint check (duration_minutes between 5 and 1440),
  price_minor            bigint check (price_minor >= 0),
  is_available           boolean not null default true,
  created_at             timestamptz not null default now(),
  primary key (staff_profile_id, service_id)
);

create index idx_staff_services__service on public.staff_services (service_id)
  where is_available;


-- ----------------------------------------------------------------------------
-- 0006 · Availability
-- ----------------------------------------------------------------------------

-- 0 = Sunday … 6 = Saturday (matches Postgres extract(dow))

-- A range over `time`, needed so that availability rules can carry an exclusion
-- constraint (two rules for the same person and weekday must not overlap).
-- subtype_diff is supplied so the GiST index is efficient (PostgreSQL docs,
-- "Defining New Range Types").
create function private.time_subtype_diff(x time, y time) returns float8
  language sql immutable strict as $$
    select extract(epoch from (x - y))::float8
  $$;

create type public.timerange as range (
  subtype = time,
  subtype_diff = private.time_subtype_diff
);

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
alter table public.availability_rules
  add constraint availability_rules_no_overlap
  exclude using gist (
    staff_profile_id with =,
    weekday with =,
    public.timerange(start_time, end_time) with &&
  );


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


create table public.calendar_connections (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id       uuid not null references public.staff_profiles(id) on delete cascade,
  provider               text not null check (provider in ('google','microsoft')),
  direction              text not null default 'export' check (direction in ('import','export','two_way')),
  external_calendar_id   text not null,
  external_account_email citext,
  sync_token             text,
  channel_id             text,
  channel_expiry         timestamptz,
  last_synced_at         timestamptz,
  last_error             text,
  is_degraded            boolean not null default false,
  connected_at           timestamptz not null default now(),
  revoked_at             timestamptz
);

create unique index uq_calendar_connections__staff_provider
  on public.calendar_connections (staff_profile_id, provider, external_calendar_id)
  where revoked_at is null;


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


-- ----------------------------------------------------------------------------
-- 0007 · Appointments and class sessions
-- ----------------------------------------------------------------------------

create type public.appointment_status as enum (
  'pending','confirmed','in_progress','completed','no_show','cancelled','rescheduled'
);
create type public.appointment_source as enum ('public','admin','walk_in','api','waitlist_offer');

create table public.appointments (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  location_id          uuid not null references public.locations(id) on delete restrict,
  service_id           uuid not null references public.services(id) on delete restrict,
  staff_profile_id     uuid not null references public.staff_profiles(id) on delete restrict,
  client_id            uuid not null,               -- FK added in 03-schema-features
  class_session_id     uuid,                       -- FK added below

  -- time: the instant range the customer is told about
  start_at             timestamptz not null,
  end_at               timestamptz not null,
  -- the zone the booking was made in (for exact re-rendering)
  timezone             text not null references public.time_zones(name),
  -- buffers are declared before the generated columns that use them
  buffer_before_minutes smallint not null default 0 check (buffer_before_minutes between 0 and 240),
  buffer_after_minutes  smallint not null default 0 check (buffer_after_minutes between 0 and 240),
  -- the occupied interval is materialised so the exclusion constraint cannot
  -- drift from the columns it derives from (see 05-scheduling-engine.md §4)
  occupied_start_at    timestamptz generated always as (start_at - make_interval(mins => buffer_before_minutes)) stored,
  occupied_end_at      timestamptz generated always as (end_at   + make_interval(mins => buffer_after_minutes))   stored,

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

-- NOTE ON THE GUARANTEE
--
-- PostgreSQL does not support a *partial* exclusion constraint: `EXCLUDE` takes no
-- `WHERE` predicate. An appointment that is cancelled must free its slot without
-- being deleted, so the constraint cannot live on `appointments` directly.
--
-- The guarantee therefore lives in `public.occupancy` (below): exactly one row per
-- live appointment or class session, deleted when the booking reaches a terminal
-- status. The constraint there is consequently "partial" by construction, and a
-- cancelled appointment frees its slot by losing its occupancy row — which is the
-- same operation that releases the slot for the next customer.
--
-- See 04-architecture/05-scheduling-engine.md §4.

create index idx_appointments__tenant_start on public.appointments (tenant_id, start_at desc);
create index idx_appointments__staff_start on public.appointments (staff_profile_id, start_at);
create index idx_appointments__client on public.appointments (client_id, start_at desc);
create index idx_appointments__series on public.appointments (series_id) where series_id is not null;
create index idx_appointments__open on public.appointments (tenant_id, start_at)
  where status in ('pending','confirmed');


-- Resources an appointment occupies (the assignment; the occupancy itself is in
-- `public.resource_occupancy` below).
create table public.appointment_resources (
  appointment_id   uuid not null references public.appointments(id) on delete cascade,
  resource_id      uuid not null references public.resources(id) on delete restrict,
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  primary key (appointment_id, resource_id)
);

create index idx_appointment_resources__resource on public.appointment_resources (resource_id);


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


-- Classes: one session row per occurrence, with capacity.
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

alter table public.appointments
  add constraint fk_appointments__class_session
  foreign key (class_session_id) references public.class_sessions(id) on delete set null;


-- ----------------------------------------------------------------------------
-- THE GUARANTEE
--
-- One row per live booking (an appointment or a class session), holding the
-- occupied interval including buffers. The exclusion constraint below is what makes
-- a double booking impossible, and it is *naturally* partial: a cancelled
-- appointment has no row here, so its slot is free immediately.
--
-- The rows are maintained by a trigger (`06-triggers.sql`), never by application
-- code: an application that forgets to maintain them would forget the guarantee.
-- ----------------------------------------------------------------------------

create table public.occupancy (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete set null,
  appointment_id   uuid unique references public.appointments(id) on delete cascade,
  class_session_id uuid unique references public.class_sessions(id) on delete cascade,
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

-- Capacity is enforced by the database, not by counting in application code.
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
