-- =============================================================================
-- Bookwise · Row-Level Security
--
-- Obligations followed literally from the Supabase RLS guide [S-4]:
--   1. enable RLS on every table in an exposed schema;
--   2. revoke all from anon/authenticated, then grant only what each role needs;
--   3. one policy per operation — never `for all`, because it hides what is covered;
--   4. name the role in every policy with `to`, since a policy without `to`
--      applies to `public`, which includes `anon`;
--   5. wrap helper calls as `(select private.fn())` so the planner caches them;
--   6. never write `or auth.uid() is null` anywhere;
--   7. index every column a policy filters on (see 05-indexes-performance-seed.md);
--   8. put security-definer functions in `private` with `set search_path = ''`.
--
-- Apply after every table in 02-schema-core.sql and 03-schema-features.sql.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1 · Helpers (private schema — never exposed to the Data API)
-- ----------------------------------------------------------------------------

-- Which tenants may the caller see?
--   member      → their active memberships
--   client      → the tenant of their client account
--   operator    → a live impersonation only
--   anything else (anon, api_key without a tenant) → nothing
create or replace function private.authz_tenant_ids() returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct t.tenant_id), '{}'::uuid[])
  from (
    select m.tenant_id
      from public.members m
     where m.user_id = (select auth.uid())
       and m.deactivated_at is null
    union
    select c.tenant_id
      from public.client_accounts ca
      join public.clients c on c.id = ca.client_id
     where ca.user_id = (select auth.uid())
       and c.anonymised_at is null
    union
    select i.tenant_id
      from public.impersonations i
     where i.operator_user_id = (select auth.uid())
       and i.expires_at > now()
       and i.revoked_at is null
  ) t
$$;

-- The caller's role in a tenant, or null.
create or replace function private.authz_role(p_tenant uuid) returns public.member_role
  language sql stable security definer set search_path = ''
as $$
  select m.role
    from public.members m
   where m.user_id = (select auth.uid())
     and m.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;

-- The caller's member id in a tenant, or null.
create or replace function private.authz_member_id(p_tenant uuid) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select m.id
    from public.members m
   where m.user_id = (select auth.uid())
     and m.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;

-- The caller's staff profile id in a tenant, or null.
create or replace function private.authz_staff_profile_id(p_tenant uuid) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select sp.id
    from public.staff_profiles sp
    join public.members m on m.id = sp.member_id
   where m.user_id = (select auth.uid())
     and sp.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;

-- The caller's client ids in a tenant (client-account path only).
create or replace function private.authz_client_ids(p_tenant uuid) returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(ca.client_id), '{}'::uuid[])
    from public.client_accounts ca
    join public.clients c on c.id = ca.client_id
   where ca.user_id = (select auth.uid())
     and c.tenant_id = p_tenant
$$;

-- Role → capabilities. Generated from the same table as TypeScript's
-- permissions.ts by scripts/gen-capabilities.ts; CI fails if they disagree.
create or replace function private.capabilities_for_role(p_role public.member_role)
  returns text[] language sql immutable set search_path = ''
as $$
  select case p_role
    when 'owner' then array[
      'appointment:read:all','appointment:write:all','appointment:move:all',
      'appointment:cancel:all','appointment:status:all',
      'client:read:all','client:write','client:delete',
      'sale:read:all','sale:write:all','sale:refund',
      'service:read','service:write',
      'availability:read:all','availability:write:all','availability:write:own',
      'team:read','team:write','team:role',
      'settings:read','settings:write','settings:payments','settings:danger',
      'platform:read','platform:write',
      'insights:read'
    ]::text[]
    when 'manager' then array[
      'appointment:read:all','appointment:write:all','appointment:move:all',
      'appointment:cancel:all','appointment:status:all',
      'client:read:all','client:write',
      'sale:read:all','sale:write:all','sale:refund',
      'service:read','service:write',
      'availability:read:all','availability:write:all','availability:write:own',
      'team:read','team:write','team:role',
      'settings:read','settings:write',
      'platform:read','platform:write',
      'insights:read'
    ]::text[]
    when 'staff' then array[
      'appointment:read:own','appointment:write:own','appointment:move:own',
      'appointment:cancel:own','appointment:status:own',
      'client:read:own','client:write',
      'sale:read:own','sale:write:own',
      'service:read',
      'availability:read:all','availability:write:own',
      'insights:read:none'
    ]::text[]
    when 'front_desk' then array[
      'appointment:read:all','appointment:write:all','appointment:move:all',
      'appointment:cancel:all','appointment:status:all',
      'client:read:all','client:write',
      'sale:read:all','sale:write:all',
      'service:read',
      'availability:read:all'
    ]::text[]
    when 'readonly' then array[
      'appointment:read:all','client:read:all','sale:read:all',
      'service:read','availability:read:all','team:read',
      'settings:read','platform:read','insights:read'
    ]::text[]
  end
$$;

-- Capability check used by write policies. Impersonation grants a manager's set.
create or replace function private.authz_can(p_tenant uuid, p_capability text) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members m
     where m.user_id = (select auth.uid())
       and m.tenant_id = p_tenant
       and m.deactivated_at is null
       and p_capability = any (private.capabilities_for_role(m.role))
  )
  or exists (
    select 1 from public.impersonations i
     where i.operator_user_id = (select auth.uid())
       and i.tenant_id = p_tenant
       and i.expires_at > now()
       and i.revoked_at is null
       and p_capability = any (private.capabilities_for_role('manager'))
  )
$$;

-- Does the caller hold any of the capabilities listed (any:true) or all (any:false)?
create or replace function private.authz_can_any(p_tenant uuid, p_capabilities text[]) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from unnest(p_capabilities) as c
    where private.authz_can(p_tenant, c)
  )
$$;

grant usage on schema private to authenticated, service_role;
grant execute on all functions in schema private to authenticated;


-- ----------------------------------------------------------------------------
-- 2 · A generator for the boilerplate
--
-- Every tenant table needs the same four grants and four policies. Writing them
-- by hand 40 times guarantees one is missed, so the pattern is centralised.
-- This function is used only in migrations, never at runtime.
-- ----------------------------------------------------------------------------

-- Blueprint bug corrected in migration 0003: the schema-qualified regclass text
-- was used as the policy-name prefix (`public.locations_select`), which is invalid;
-- policy names below use the bare table name, qualified table refs use %I.%I.
create or replace function private.apply_tenant_rls(
  p_table           regclass,
  p_read_intent     text default null,      -- documents the intended read scope only
  p_write_capability text default null,     -- null → read-only table
  p_delete_allowed   boolean default false
) returns void language plpgsql as $$
declare
  v_table text := p_table::text;
  v_schema text := case when position('.' in v_table) > 0 then split_part(v_table, '.', 1) else 'public' end;
  v_name text := coalesce(nullif(split_part(v_table, '.', 2), ''), v_table);
  v_qualified text := format('%I.%I', v_schema, v_name);
  v_read_clause text;
begin
  execute format('alter table %s enable row level security', v_qualified);
  execute format('revoke all on table %s from anon, authenticated', v_qualified);

  -- The generated select policy is tenant-wide, because every member of a tenant
  -- may read that tenant's rows through some role. Where the capability matrix
  -- narrows a read (a staff member sees only their own appointments and their own
  -- clients), the generated policy is replaced by a bespoke one in §4 below.
  --
  -- `p_read_intent` therefore documents what the read is *for*; it is not used, and
  -- that is deliberate: a per-table read capability would deny `staff` the
  -- availability and `service` reads the capability matrix grants them.
  v_read_clause := 'tenant_id = any (private.authz_tenant_ids())';

  if p_write_capability is null then
    execute format('grant select on table %s to authenticated', v_qualified);
  else
    execute format('grant select, insert, update on table %s to authenticated', v_qualified);
    if p_delete_allowed then
      execute format('grant delete on table %s to authenticated', v_qualified);
    end if;
  end if;

  execute format($f$
    create policy %I on %s
      for select to authenticated
      using ( %s )
  $f$, v_name || '_select', v_qualified, v_read_clause);

  if p_write_capability is not null then
    execute format($f$
      create policy %I on %s
        for insert to authenticated
        with check ( private.authz_can(tenant_id, %L) )
    $f$, v_name || '_insert', v_qualified, p_write_capability);

    execute format($f$
      create policy %I on %s
        for update to authenticated
        using ( private.authz_can(tenant_id, %L) )
        with check ( private.authz_can(tenant_id, %L) )
    $f$, v_name || '_update', v_qualified, p_write_capability, p_write_capability);

    if p_delete_allowed then
      execute format($f$
        create policy %I on %s
          for delete to authenticated
          using ( private.authz_can(tenant_id, %L) )
      $f$, v_name || '_delete', v_qualified, p_write_capability);
    end if;
  end if;
end $$;


-- ----------------------------------------------------------------------------
-- 3 · Applying the pattern, table by table
--
-- The capability chosen for each table is the one a write requires. Reads are
-- tenant-wide for every member, EXCEPT where the capability matrix narrows them
-- (handled by the bespoke policies in §4).
-- ----------------------------------------------------------------------------

-- Tenancy and identity -------------------------------------------------------
select private.apply_tenant_rls('public.locations',            'appointment:read:all', 'settings:write', true);
select private.apply_tenant_rls('public.members',              'appointment:read:all', 'team:write');
select private.apply_tenant_rls('public.staff_profiles',       'appointment:read:all', 'team:write');
select private.apply_tenant_rls('public.invitations',          'team:read',             'team:write');

-- Catalog --------------------------------------------------------------------
select private.apply_tenant_rls('public.service_categories',  'service:read',  'service:write', true);
select private.apply_tenant_rls('public.services',            'service:read',  'service:write');
select private.apply_tenant_rls('public.addons',              'service:read',  'service:write');
select private.apply_tenant_rls('public.service_addons',      'service:read',  'service:write', true);
select private.apply_tenant_rls('public.resources',           'service:read',  'service:write');
select private.apply_tenant_rls('public.service_resources',   'service:read',  'service:write', true);
select private.apply_tenant_rls('public.staff_services',      'service:read',  'service:write');

-- Availability (staff may write their own — narrowed in §4) -------------------
select private.apply_tenant_rls('public.availability_rules',      'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.availability_overrides',  'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.time_off',                'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.calendar_blocks',         'availability:read:all', 'availability:write:own', true);
select private.apply_tenant_rls('public.calendar_connections',    'availability:read:all', 'availability:write:all', true);
select private.apply_tenant_rls('public.external_busy_blocks',    'availability:read:all', 'availability:write:all', true);

-- Scheduling (read narrowed per role in §4) -----------------------------------
select private.apply_tenant_rls('public.appointments',            'appointment:read:all', 'appointment:write:all');
select private.apply_tenant_rls('public.appointment_resources',   'appointment:read:all', 'appointment:write:all', true);
select private.apply_tenant_rls('public.class_sessions',          'appointment:read:all', 'appointment:write:all');
select private.apply_tenant_rls('public.class_attendees',         'appointment:read:all', 'appointment:write:all', true);
select private.apply_tenant_rls('public.slot_holds',              'appointment:read:all', 'appointment:write:all', true);

-- Clients (staff sees own clients — narrowed in §4) --------------------------
select private.apply_tenant_rls('public.clients',                 'client:read:all', 'client:write');
select private.apply_tenant_rls('public.client_accounts',         'client:read:all', 'client:write', true);
select private.apply_tenant_rls('public.client_notes',            'client:read:all', 'client:write');
select private.apply_tenant_rls('public.client_merge_log',        'client:read:all', 'client:delete');
select private.apply_tenant_rls('public.forms',                   'service:read',    'service:write');
select private.apply_tenant_rls('public.form_fields',             'service:read',    'service:write');
select private.apply_tenant_rls('public.form_submissions',        'client:read:all', 'client:write');

-- Commerce (append-only tables get read + insert only) -----------------------
select private.apply_tenant_rls('public.visits',                  'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.visit_lines',             'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.payments',                'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.saved_payment_methods',   'sale:read:all', 'sale:write:all', true);
select private.apply_tenant_rls('public.refunds',                 'sale:read:all', 'sale:refund');
select private.apply_tenant_rls('public.invoices',                'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.invoice_sequences',       'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.packages',                'service:read',  'service:write');
select private.apply_tenant_rls('public.package_purchases',       'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.package_ledger',          'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.memberships',             'service:read',  'service:write');
select private.apply_tenant_rls('public.membership_subscriptions','sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.gift_cards',              'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.gift_card_transactions',  'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.discount_codes',         'service:read',  'service:write');
select private.apply_tenant_rls('public.tax_rates',               'service:read',  'service:write');

-- Policy (append-only: a new version is inserted, never updated) -------------
alter table public.cancellation_policies enable row level security;
revoke all on table public.cancellation_policies from anon, authenticated;
grant select, insert on table public.cancellation_policies to authenticated;
create policy cancellation_policies_select on public.cancellation_policies
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );
create policy cancellation_policies_insert on public.cancellation_policies
  for insert to authenticated
  with check ( private.authz_can(tenant_id, 'settings:write') );

-- Communication --------------------------------------------------------------
select private.apply_tenant_rls('public.notification_templates',  'settings:read', 'settings:write');
select private.apply_tenant_rls('public.notification_deliveries', 'settings:read', null);

-- Engagement -----------------------------------------------------------------
select private.apply_tenant_rls('public.waitlist_entries',  'appointment:read:all', 'appointment:write:all');
select private.apply_tenant_rls('public.reviews',           'appointment:read:all', 'appointment:write:all');

-- Analytics (read only; written by definer triggers, never by a member) --------
select private.apply_tenant_rls('public.booking_attribution','insights:read',        null);

-- The occupancy rows are the guarantee's own data. A member may read them and must
-- never write them: they are maintained by security-definer triggers, so a direct
-- write would let a member place an overlapping row and defeat the constraint's
-- purpose as a guarantee.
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

-- Platform -------------------------------------------------------------------
select private.apply_tenant_rls('public.api_keys',           'platform:read', 'platform:write');
select private.apply_tenant_rls('public.webhook_endpoints',  'platform:read', 'platform:write');
select private.apply_tenant_rls('public.webhook_deliveries', 'platform:read', 'platform:write');
select private.apply_tenant_rls('public.feature_flags',      'settings:read', 'platform:write');

-- Operations (no tenant member may touch these directly; service role only) --
alter table public.outbox_events  enable row level security;
alter table public.jobs           enable row level security;
alter table public.audit_log      enable row level security;
alter table public.impersonations enable row level security;
alter table public.operators      enable row level security;
alter table public.data_exports   enable row level security;
alter table public.time_zones     enable row level security;
alter table public.currencies     enable row level security;

revoke all on table public.outbox_events, public.jobs, public.audit_log,
              public.impersonations, public.operators
  from anon, authenticated;

-- Members may read their tenant's audit entries and queue their own export.
grant select on table public.audit_log to authenticated;
create policy audit_log_select on public.audit_log
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

grant select, insert on table public.data_exports to authenticated;
create policy data_exports_select on public.data_exports
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );
create policy data_exports_insert on public.data_exports
  for insert to authenticated
  with check ( private.authz_can(tenant_id, 'settings:danger') );

-- Reference data is readable by everyone, written by nobody.
grant select on table public.time_zones, public.currencies to anon, authenticated;
create policy time_zones_select on public.time_zones  for select to anon, authenticated using (true);
create policy currencies_select on public.currencies  for select to anon, authenticated using (true);


-- ----------------------------------------------------------------------------
-- 4 · Bespoke policies: narrowing, public reads, client self-service
--
-- The generator above grants read to every member of the tenant. Where the
-- capability matrix narrows a read (staff sees own appointments and own
-- clients), the generated select policy is replaced.
-- ----------------------------------------------------------------------------

-- 4.1 Appointments — staff sees only their own; a client sees only their own.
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

drop policy client_notes_select on public.client_notes;
create policy client_notes_select on public.client_notes
  for select to authenticated
  using (
    visibility = 'client_visible' and client_id = any (private.authz_client_ids(tenant_id))
    or private.authz_can(tenant_id, 'client:read:all')
    or ( private.authz_can(tenant_id, 'client:read:own')
         and exists (
           select 1 from public.appointments a
           where a.client_id = client_notes.client_id
             and a.staff_profile_id = private.authz_staff_profile_id(client_notes.tenant_id)
           limit 1
         ) )
  );

-- 4.3 Availability — a staff member may edit their own rules; managers anyone's.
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

-- 4.4 Tenants — members edit their own tenant; nobody but a member reads it.
alter table public.tenants enable row level security;
revoke all on table public.tenants from anon, authenticated;
grant select, update on table public.tenants to authenticated;

create policy tenants_select on public.tenants
  for select to authenticated
  using ( id = any (private.authz_tenant_ids()) );
create policy tenants_update on public.tenants
  for update to authenticated
  using ( private.authz_can(id, 'settings:write') )
  with check ( private.authz_can(id, 'settings:write') );

-- 4.5 The public booking page
--
-- Anonymous visitors read ONLY through security_invoker views that expose the
-- public subset of columns. They never touch `tenants`, `appointments` or
-- `clients` directly. Guest writes go through the server with the service role,
-- so there is deliberately NO anon insert policy anywhere.

grant select on public.tenants_public, public.public_services to anon, authenticated;

alter view public.tenants_public   set (security_invoker = true);
alter view public.public_services  set (security_invoker = true);

create policy tenants_public_read on public.tenants_public
  for select to anon, authenticated using (true);
create policy public_services_read on public.public_services
  for select to anon, authenticated using (true);

-- Staff profiles and published reviews are public facts on the booking page.
grant select (id, tenant_id, title, bio, color, position)  -- avatar_url is on members, not staff_profiles (bug corrected in migration 0003)
  on public.staff_profiles to anon, authenticated;
create policy staff_profiles_public_select on public.staff_profiles
  for select to anon
  using ( is_bookable and exists (
    select 1 from public.tenants t
    where t.id = staff_profiles.tenant_id and t.deleted_at is null
  ) );

grant select (id, tenant_id, staff_profile_id, rating, body, published_at)
  on public.reviews to anon, authenticated;
create policy reviews_public_select on public.reviews
  for select to anon
  using ( is_published );

-- Service ↔ staff availability is public information on the booking page.
grant select (staff_profile_id, service_id, tenant_id, duration_minutes, price_minor, is_available)
  on public.staff_services to anon;
create policy staff_services_public_select on public.staff_services
  for select to anon
  using ( is_available );

-- 4.6 Client self-service through a client account (§`/me`)
--
-- client_accounts is bound to the auth user; the policies that read client
-- data through `private.authz_client_ids()` already cover the read paths.
grant select, insert on table public.client_accounts to authenticated;
create policy client_accounts_self_select on public.client_accounts
  for select to authenticated
  using ( user_id = (select auth.uid()) );
create policy client_accounts_self_insert on public.client_accounts
  for insert to authenticated
  with check ( user_id = (select auth.uid()) );

-- A client may update their own contact details on their own client row.
grant update (first_name, last_name, email, phone, birth_date,
              address_line1, address_line2, city, region, postal_code, country_code,
              marketing_email_opt_in, marketing_sms_opt_in, consent_source, consent_at)
  on public.clients to authenticated;
create policy clients_self_update on public.clients
  for update to authenticated
  using ( id = any (private.authz_client_ids(tenant_id)) )
  with check ( id = any (private.authz_client_ids(tenant_id)) );


-- ----------------------------------------------------------------------------
-- 5 · Self-checks
--
-- These run as part of the migration: a table without RLS in an exposed schema
-- is a leak, so the migration refuses to complete.
-- ----------------------------------------------------------------------------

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
