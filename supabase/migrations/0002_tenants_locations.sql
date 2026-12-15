-- =============================================================================
-- Bookwise · 0002 tenants, locations, reference data
--
-- Split note (Phase 1 plan Rulings 1 and 3): RLS lives in each table's
-- creating migration. This file enables RLS on its four tables and does the
-- revoke/grant half; the tenant policies themselves land in 0003, because
-- tenants_select needs private.authz_tenant_ids(), which reads
-- public.members — a table 0003 creates. A fresh database applies
-- 0002 -> 0003 in one runner pass before any runtime traffic, and the
-- runner's found-05 assert runs after all migrations, so the interim
-- deny-all state inside this file is never observable.
--
-- private.tg_tenants_immutable_time() is defined here (with its table, per
-- schema-core) but deliberately NOT attached: its body references
-- public.appointments and public.visits, which do not exist yet. The
-- migration that creates the last of those tables attaches it, and the
-- 06-triggers §10 self-check (every tg_* attached) starts at that point.
--
-- Verbatim sources: 02-schema-core.sql lines 29-52, 59-145;
-- 04-rls-policies.sql Operations group (lines 378-402, reference-data part);
-- 06-triggers.sql §1 (touch pattern). Adaptations are marked inline.
-- =============================================================================

create type public.tenant_plan as enum ('trial','starter','growth','scale');

-- IANA zone identifiers, used for validation and for pickers.
-- (02-schema-core.sql lines 29-33, verbatim.)
create table public.time_zones (
  name          text primary key,
  utc_offset_now interval,
  updated_at    timestamptz not null default now()
);

-- (02-schema-core.sql lines 35-52, verbatim, incl. the 9-row seed.)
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

-- (02-schema-core.sql lines 61-99, verbatim.)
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
-- (02-schema-core.sql lines 103-119, verbatim.) DEFINED, NOT ATTACHED —
-- see the header split note (plan Ruling 3).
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

-- (02-schema-core.sql lines 122-145, verbatim.)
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

-- updated_at maintenance (06-triggers.sql §1). Function verbatim; the DO
-- block is §1's dynamic pattern with ONE adaptation, marked below: an
-- existence guard, because this same block runs again in 0003 (for
-- members/staff_profiles) and §1's bare `create trigger` would collide
-- with the triggers attached here. At this point in history the loop
-- attaches tg_<table>__touch_updated_at to time_zones, tenants, locations
-- (currencies has no updated_at column).
create or replace function private.tg_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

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
      -- adaptation: skip tables whose touch trigger already exists (0003 re-run)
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

-- ----------------------------------------------------------------------------
-- RLS (04 obligations: enable on every table; revoke all from
-- anon/authenticated, then grant only what each role needs).
-- ----------------------------------------------------------------------------
alter table public.time_zones enable row level security;
alter table public.currencies  enable row level security;
alter table public.tenants     enable row level security;
alter table public.locations   enable row level security;

revoke all on table public.time_zones, public.currencies,
                     public.tenants, public.locations
  from anon, authenticated;

-- Reference data is readable by everyone, written by nobody.
-- (04-rls-policies.sql lines 400-402, verbatim.)
grant select on table public.time_zones, public.currencies to anon, authenticated;
create policy time_zones_select on public.time_zones  for select to anon, authenticated using (true);
create policy currencies_select on public.currencies  for select to anon, authenticated using (true);

-- Tenants: grants now, policies in 0003 (04 §4.4 verbatim block) once the
-- authz helpers exist. The enable/revoke half of §4.4 is the block above.
grant select, update on table public.tenants to authenticated;

-- Locations: no grants yet — the apply_tenant_rls generator call in 0003
-- enables, revokes, grants and policies this table.
