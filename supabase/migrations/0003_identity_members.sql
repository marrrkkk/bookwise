-- =============================================================================
-- Bookwise · 0003 identity: members, staff profiles, invitations + RLS helpers
--
-- RLS for 0002's tables lands here (see 0002 header for the split): the
-- authz helpers below read public.members, so tenants/locations policies
-- can only be created after members exists. This file must run with an
-- `auth` schema present (hosted Supabase auth, or the DEV/CI-only shim
-- scripts/db-init.sh creates locally): the SQL helpers reference auth.uid()
-- and language-sql bodies are checked at creation.
--
-- Adaptations from the verbatim blueprint text (each marked inline):
--   A1. authz_tenant_ids(): members-only union (Ruling 2) — the
--       client_accounts and impersonations branches of 04 lines 27-49 are
--       deferred; those tables do not exist yet.
--   A2. authz_can(): members branch only — the impersonations branch of
--       04 lines 165-172 is deferred for the same reason (the table does
--       not exist; even creation would fail the body check).
--   A3. apply_tenant_rls(): unqualified policy names (Ruling 4a) — 04 used
--       the schema-qualified regclass text as the policy-name prefix.
--   A4. staff_profiles_public_select grant: no avatar_url (Ruling 4b) —
--       that column is on members, not staff_profiles.
--   A5. Touch-trigger DO block: existence-guarded (see 0002) so re-running
--       it here for members/staff_profiles does not collide.
-- authz_client_ids() is NOT created (deferred to the clients phase).
-- =============================================================================

-- member_role comes FIRST in this file: capabilities_for_role (below)
-- takes it as a parameter type. (02-schema-core.sql line 152, verbatim.)
create type public.member_role as enum ('owner','manager','staff','front_desk','readonly');

-- (02-schema-core.sql lines 154-182, verbatim.)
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
-- (02-schema-core.sql lines 185-201, verbatim; attached below, 06 §3.)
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

-- (02-schema-core.sql lines 204-222, verbatim.)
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

-- (02-schema-core.sql lines 225-238, verbatim.)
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
-- Authz helpers (04-rls-policies.sql §1). Bodies verbatim except the two
-- marked reductions A1/A2 below. All are `security definer` with a pinned
-- empty search_path and live in `private` (04 header obligation 8).
-- ----------------------------------------------------------------------------

-- Which tenants may the caller see?
--   member      → their active memberships
--   client      → the tenant of their client account   [deferred, A1]
--   operator    → a live impersonation only            [deferred, A1]
--   anything else (anon, api_key without a tenant) → nothing
--
-- Phase 1 evolution (Ruling 2 — adaptation A1): members-only body. When
-- client_accounts/clients land (clients phase) and impersonations lands
-- (platform phase), their creating migrations CREATE OR REPLACE this
-- function with the full union from 04 lines 36-47:
--   union select c.tenant_id from public.client_accounts ca
--     join public.clients c on c.id = ca.client_id
--    where ca.user_id = (select auth.uid()) and c.anonymised_at is null
--   union select i.tenant_id from public.impersonations i
--    where i.operator_user_id = (select auth.uid())
--      and i.expires_at > now() and i.revoked_at is null
create or replace function private.authz_tenant_ids() returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct t.tenant_id), '{}'::uuid[])
  from (
    select m.tenant_id
      from public.members m
     where m.user_id = (select auth.uid())
       and m.deactivated_at is null
  ) t
$$;

-- The caller's role in a tenant, or null. (04 lines 52-61, verbatim.)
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

-- The caller's member id in a tenant, or null. (04 lines 64-73, verbatim.)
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

-- The caller's staff profile id in a tenant, or null. (04 lines 76-86, verbatim.)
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

-- private.authz_client_ids() (04 lines 89-97) is deliberately NOT created
-- here: it reads public.client_accounts/public.clients, which land in the
-- clients phase. That phase's migration creates it (Ruling 2).

-- Role → capabilities. SOURCE: supabase/capabilities.generated.sql,
-- GENERATED by scripts/gen-capabilities.ts from
-- lib/domain/tenancy/permissions.ts — copied byte-identical (that file's
-- generated-file header comment omitted; this note replaces it). CI runs
-- `node scripts/gen-capabilities.ts --check` against the .generated.sql
-- file, so drift between the matrix and that file fails the build.
create or replace function private.capabilities_for_role(p_role public.member_role)
  returns text[] language sql immutable set search_path = ''
as $$
  select case p_role
    when 'owner' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'client:delete', 'sale:read:all', 'sale:write:all', 'sale:refund', 'service:read', 'service:write', 'availability:read:all', 'availability:write:all', 'availability:write:own', 'team:read', 'team:write', 'team:role', 'settings:read', 'settings:write', 'settings:payments', 'settings:danger', 'platform:read', 'platform:write', 'insights:read']::text[]
    when 'manager' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'sale:read:all', 'sale:write:all', 'sale:refund', 'service:read', 'service:write', 'availability:read:all', 'availability:write:all', 'availability:write:own', 'team:read', 'team:write', 'team:role', 'settings:read', 'settings:write', 'platform:read', 'platform:write', 'insights:read']::text[]
    when 'staff' then array['appointment:read:own', 'appointment:write:own', 'appointment:move:own', 'appointment:cancel:own', 'appointment:status:own', 'client:read:own', 'client:write', 'sale:read:own', 'sale:write:own', 'service:read', 'availability:read:all', 'availability:write:own', 'insights:read:none']::text[]
    when 'front_desk' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'sale:read:all', 'sale:write:all', 'service:read', 'availability:read:all']::text[]
    when 'readonly' then array['appointment:read:all', 'client:read:all', 'sale:read:all', 'service:read', 'availability:read:all', 'team:read', 'settings:read', 'platform:read', 'insights:read']::text[]
    else '{}'::text[]
  end
$$;

-- Capability check used by write policies.
-- Phase 1 evolution (Ruling 2 — adaptation A2): reduction of 04 lines
-- 155-173. The deferred second branch grants a live impersonation a
-- manager's set:
--   or exists (select 1 from public.impersonations i
--      where i.operator_user_id = (select auth.uid())
--        and i.tenant_id = p_tenant and i.expires_at > now()
--        and i.revoked_at is null
--        and p_capability = any (private.capabilities_for_role('manager')))
-- public.impersonations does not exist yet, so the verbatim body cannot
-- be created (language-sql body check) — let alone called. The platform
-- migration that creates impersonations CREATE OR REPLACEs this function
-- with the full two-branch body.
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
$$;

-- Does the caller hold any of the capabilities listed (any:true) or all (any:false)?
-- (04 lines 176-184, verbatim.)
create or replace function private.authz_can_any(p_tenant uuid, p_capabilities text[]) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from unnest(p_capabilities) as c
    where private.authz_can(p_tenant, c)
  )
$$;


-- ----------------------------------------------------------------------------
-- The RLS generator (04 §2), CORRECTED (Ruling 4a — adaptation A3).
--
-- Blueprint bug: 04 set v_table := p_table::text (e.g. 'public.locations')
-- and used it both as the table reference AND as the policy-name prefix,
-- emitting `create policy public.locations_select on ...` — a policy name
-- cannot be schema-qualified, so every generator call would fail.
-- Correction: derive the bare table name with split_part on p_table::text
-- (the coalesce/nullif guard covers the case where regclass text comes
-- back unqualified because public is in search_path — split_part(...,2)
-- is then ''), %I-quote the policy name, and build the table reference as
-- format('%I.%I', schema, bare_name). Assumes unquoted identifiers, true
-- for every table this generator serves. Behaviour is otherwise 04's:
-- enable RLS, revoke anon/authenticated, tenant-wide read clause,
-- write-capability insert/update policies, delete iff allowed.
-- ----------------------------------------------------------------------------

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

-- Applying the pattern to the Phase 1 tables (04 §3 lines 270-273, verbatim
-- arguments). The generator enables RLS, revokes, grants and creates the
-- policies for each table.
select private.apply_tenant_rls('public.locations',            'appointment:read:all', 'settings:write', true);
select private.apply_tenant_rls('public.members',              'appointment:read:all', 'team:write');
select private.apply_tenant_rls('public.staff_profiles',       'appointment:read:all', 'team:write');
select private.apply_tenant_rls('public.invitations',          'team:read',             'team:write');

-- Tenants bespoke policies (04 §4.4 lines 507-513, verbatim). The §4.4
-- enable/revoke/grant lines already ran in 0002.
create policy tenants_select on public.tenants
  for select to authenticated
  using ( id = any (private.authz_tenant_ids()) );
create policy tenants_update on public.tenants
  for update to authenticated
  using ( private.authz_can(id, 'settings:write') )
  with check ( private.authz_can(id, 'settings:write') );

-- Staff profiles are public facts on the booking page. CORRECTED grant
-- (Ruling 4b — adaptation A4): 04 line 533 listed avatar_url, which is a
-- members column, not a staff_profiles column — granting it would fail.
-- The policy itself is 04 lines 535-540, verbatim.
grant select (id, tenant_id, title, bio, color, position)
  on public.staff_profiles to anon, authenticated;
create policy staff_profiles_public_select on public.staff_profiles
  for select to anon
  using ( is_bookable and exists (
    select 1 from public.tenants t
    where t.id = staff_profiles.tenant_id and t.deleted_at is null
  ) );

-- A tenant always keeps one active owner (06-triggers.sql §3, verbatim
-- attachment; the function was defined with members above).
create trigger tg_members__ensure_owner
  before update or delete on public.members
  for each row execute function private.tg_members_ensure_owner();

-- updated_at maintenance for the 0003 tables (06-triggers.sql §1 pattern,
-- existence-guarded — adaptation A5, same block as 0002). Attaches
-- tg_members__touch_updated_at and tg_staff_profiles__touch_updated_at;
-- invitations has no updated_at column.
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
      -- adaptation: skip tables whose touch trigger already exists (0002)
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

-- Self-check (04 §5 lines 585-601, verbatim): a public table without RLS
-- refuses to complete this migration. (The 06 §10 trigger self-check is
-- NOT run here — tg_tenants_immutable_time is intentionally unattached
-- until appointments/visits exist; see 0002 header.)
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

-- Every private helper is callable by an authenticated session (04 line 187).
grant execute on all functions in schema private to authenticated;
