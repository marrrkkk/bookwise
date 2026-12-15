-- =============================================================================
-- Bookwise · 0005 catalog: categories, services, add-ons, resources
--
-- Numbering ruling (Phase 3 plan): repo 0004 is taken (the invitation
-- pending-unique index, Phase 1), so catalog is 0005 here per the
-- schema-core section label "-- 0005 · Catalog: categories, services,
-- add-ons, resources".
--
-- Verbatim sources: 02-schema-core.sql lines 241-388 (enums, tables,
-- checks, indexes incl. partials, FKs with their exact ON DELETE actions);
-- 04-rls-policies.sql §3 catalog calls (lines 281-288) and the §4.5
-- staff_services public select (lines 554-559); 06-triggers.sql §1 touch
-- pattern (lines 20-48), existence-guarded as in 0002/0003. The RLS
-- generator and authz helpers already exist (0003); this file calls them.
--
-- Adaptations from the verbatim blueprint text (each marked inline):
--   A1. service_addons / service_resources RLS is bespoke: those join
--       tables have no tenant_id column (02 lines 342-347, 367-372), so
--       the §3 generator call would emit policies referencing tenant_id
--       and fail at creation. The bespoke policies derive the tenant
--       from the parent services row and preserve the generator's
--       intent and its §3 arguments (service:read intent, service:write
--       writes, delete allowed).
--   A2. Touch DO block is existence-guarded (0002/0003 precedent): §1's
--       bare create trigger would collide with triggers from 0002/0003.
-- services.intake_form_id keeps its verbatim deferred-FK comment (02
-- line 300): the FK to forms lands with the forms migration (03).
-- The public_services view (03-schema-features 0019 section, 04 §4.5
-- grants on views) is NOT created here; it lands with the views phase.
-- =============================================================================

-- (02-schema-core.sql lines 245-248, verbatim.)
create type public.service_kind as enum ('appointment','class');
create type public.service_visibility as enum ('public','link','hidden');
create type public.resource_requirement as enum ('required','optional');
create type public.deposit_mode as enum ('none','fixed','percent','full');

-- (02-schema-core.sql lines 250-262, verbatim.)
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


-- (02-schema-core.sql lines 265-325, verbatim.)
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


-- (02-schema-core.sql lines 328-339, verbatim.)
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


-- (02-schema-core.sql lines 342-347, verbatim. No tenant_id column.)
create table public.service_addons (
  service_id uuid not null references public.services(id) on delete cascade,
  addon_id   uuid not null references public.addons(id) on delete cascade,
  position   smallint not null default 0,
  primary key (service_id, addon_id)
);


-- (02-schema-core.sql lines 350-364, verbatim.)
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


-- (02-schema-core.sql lines 367-372, verbatim. No tenant_id column.)
create table public.service_resources (
  service_id  uuid not null references public.services(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  requirement public.resource_requirement not null default 'required',
  primary key (service_id, resource_id)
);


-- (02-schema-core.sql lines 375-388, verbatim.)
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
-- RLS (04 §3 catalog calls, lines 281-288, verbatim arguments). The
-- generator enables RLS, revokes anon/authenticated, grants, and creates
-- the select/insert/update (+ delete where allowed) policies. Writes
-- require service:write (owner/manager per capabilities_for_role, 0003).
-- Exceptions: the two join tables without tenant_id (adaptation A1,
-- bespoke blocks inline at their §3 positions) and the §4.5 anon policy
-- on staff_services (after its generator call).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.service_categories',  'service:read',  'service:write', true);
select private.apply_tenant_rls('public.services',            'service:read',  'service:write');
select private.apply_tenant_rls('public.addons',              'service:read',  'service:write');

-- service_addons (04 line 285 call adapted — A1). Tenant derived from
-- the parent services row; grants mirror the generator with delete
-- allowed. The services subquery is itself RLS-filtered, so a service
-- of another tenant reads as absent.
alter table public.service_addons enable row level security;
revoke all on table public.service_addons from anon, authenticated;
grant select, insert, update, delete on table public.service_addons to authenticated;

create policy service_addons_select on public.service_addons
  for select to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_addons.service_id
        and s.tenant_id = any (private.authz_tenant_ids())
    )
  );
create policy service_addons_insert on public.service_addons
  for insert to authenticated
  with check (
    exists (
      select 1 from public.services s
      where s.id = service_addons.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );
create policy service_addons_update on public.service_addons
  for update to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_addons.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  )
  with check (
    exists (
      select 1 from public.services s
      where s.id = service_addons.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );
create policy service_addons_delete on public.service_addons
  for delete to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_addons.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );

select private.apply_tenant_rls('public.resources',           'service:read',  'service:write');

-- service_resources (04 line 287 call adapted — A1, same shape as
-- service_addons above, tenant derived from the parent services row).
alter table public.service_resources enable row level security;
revoke all on table public.service_resources from anon, authenticated;
grant select, insert, update, delete on table public.service_resources to authenticated;

create policy service_resources_select on public.service_resources
  for select to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_resources.service_id
        and s.tenant_id = any (private.authz_tenant_ids())
    )
  );
create policy service_resources_insert on public.service_resources
  for insert to authenticated
  with check (
    exists (
      select 1 from public.services s
      where s.id = service_resources.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );
create policy service_resources_update on public.service_resources
  for update to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_resources.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  )
  with check (
    exists (
      select 1 from public.services s
      where s.id = service_resources.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );
create policy service_resources_delete on public.service_resources
  for delete to authenticated
  using (
    exists (
      select 1 from public.services s
      where s.id = service_resources.service_id
        and private.authz_can(s.tenant_id, 'service:write')
    )
  );

select private.apply_tenant_rls('public.staff_services',      'service:read',  'service:write');

-- Service ↔ staff availability is public information on the booking page.
-- (04 §4.5 lines 554-559, verbatim.)
grant select (staff_profile_id, service_id, tenant_id, duration_minutes, price_minor, is_available)
  on public.staff_services to anon;
create policy staff_services_public_select on public.staff_services
  for select to anon
  using ( is_available );

-- updated_at maintenance (06-triggers.sql §1 pattern, existence-guarded
-- — adaptation A2, same block as 0002/0003; the function
-- private.tg_touch_updated_at() already exists from 0002). Attaches
-- tg_<table>__touch_updated_at to service_categories, services, addons
-- and resources. service_addons, service_resources and staff_services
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
      -- adaptation: skip tables whose touch trigger already exists (0002/0003)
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

-- Self-check (04 §5, verbatim as in 0003): a public table without RLS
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
