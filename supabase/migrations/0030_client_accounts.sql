-- =============================================================================
-- Bookwise · 0030 client accounts, client notes, merge log + minimal audit log
--
-- Blueprint labels: 0007 Clients (remainder — clients itself landed in
-- 0024) and the Phase-7 pull-forward of audit_log from 0017 Operations.
-- Phase 7 plan: Ruling 4 (/me deferred to Phase 8; this migration ships
-- the data layer it stands on) and Ruling 5 (audit_log minimal).
--
-- Verbatim sources:
--   03-schema-features.sql lines 72-107 (client_accounts, client_notes,
--     client_merge_log — column names kept exactly, incl. author_id on
--     notes and kept_client_id on the merge log);
--   04-rls-policies.sql §1 authz_client_ids (lines 89-97) and the
--     client_accounts leg of authz_tenant_ids (lines 37-41);
--   04 §3 generator calls (lines 307-309);
--   04 §4.2 client_notes_select narrowing (lines 463-476);
--   04 §4.6 client self-service policies (lines 561-581);
--   04 §5 self-check; 06-triggers.sql §1 touch pattern (existence-guarded,
--     as in 0002/0003/0005/0024/0025).
--
-- Adaptations / deferrals (each marked inline):
--   A1. audit_log is the Ruling-5 MINIMAL pull-forward, not the full
--       03:799 table (actor_type/actor_id/before/after/ip/user_agent and
--       the bigint identity id stay Phase 12): uuid id, tenant_id FK
--       ON DELETE SET NULL (deviation from 03's CASCADE — an audit row
--       must survive its tenant, and the column is nullable for
--       platform/system rows), actor_member_id + actor_user_id split,
--       action/entity_type/entity_id as in 03, metadata jsonb in place
--       of before/after. Phase 12 expands this table in place.
--   A2. authz_tenant_ids(): members leg (current 0003 body) PLUS the
--       client_accounts leg (04 lines 37-41). The impersonations leg
--       (04 lines 42-47) stays deferred — that table does not exist yet
--       (Phase 12), so the body cannot reference it.
--   A3. clients_select narrowing is NOT duplicated here: it shipped in
--       0025 (04 lines 447-461). Only client_notes_select (§4.2) lands
--       here, because client_notes is created here.
--   A4. audit_log RLS is hand-written, not a generator call: the
--       generator would grant UPDATE and create an update policy gated
--       on a write capability, which would break append-only (and a
--       capability check against a NULL tenant_id never passes). The
--       shape follows the 0013 append-only precedent (grant select +
--       insert only) and 04's original audit_log_select (lines
--       392-395, tenant-pinned — the generator's select clause is
--       tenant-wide regardless of its read-intent argument, so this
--       preserves the §3 intent for the table). The insert policy adds
--       the Phase-7 need: domain writes run under a withTenant member
--       transaction (or the privileged executor, which bypasses RLS),
--       so an authenticated caller may append a row for a tenant it
--       belongs to (member or linked client), or a NULL-tenant row.
--   A5. §4.6 clients_self_update column grant is additive: 0024's
--       generator call already granted table-level UPDATE on clients to
--       authenticated (member writes need every column — anonymise,
--       flags), so the column list documents the client-editable set
--       exactly as in 04 lines 574-577 without narrowing member paths.
--       Column-level enforcement for client actors therefore rests on
--       the domain layer, as in the blueprint.
--   A6. No append-only triggers (06 §7 lists audit_log and
--       client_merge_log): no shipped migration has attached §7 yet;
--       audit_log is append-only at the RLS/grant level here (A4) and
--       client_merge_log via its client:delete write gate. §7 attaches
--       with a later triggers migration, as tg_tenants_immutable_time
--       did (0002/0025 A4).
-- =============================================================================

-- (03-schema-features.sql lines 72-82, verbatim. user_id deliberately has
-- NO FK to auth.users: the link is created by staff-side linking
-- (Phase 7) and self-service claim (Phase 8), and must survive auth
-- user deletion semantics owned outside this schema.)
create table public.client_accounts (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  client_id  uuid not null references public.clients(id) on delete cascade,
  user_id    uuid not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create unique index uq_client_accounts__client on public.client_accounts (client_id);
create index idx_client_accounts__user on public.client_accounts (user_id);


-- (03-schema-features.sql lines 85-96, verbatim. visibility is a text
-- check, not an enum, per the DDL.)
create table public.client_notes (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  client_id  uuid not null references public.clients(id) on delete cascade,
  author_id  uuid references public.members(id) on delete set null,
  body       text not null check (length(body) between 1 and 4000),
  visibility text not null default 'internal' check (visibility in ('internal','client_visible')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_client_notes__client on public.client_notes (client_id, created_at desc);


-- (03-schema-features.sql lines 99-107, verbatim. merged_client_id has
-- NO FK deliberately: the loser row is anonymised, never deleted, and
-- the log must stay valid even if it one day disappears.)
create table public.client_merge_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  kept_client_id uuid not null references public.clients(id) on delete cascade,
  merged_client_id uuid not null,
  merged_by      uuid references public.members(id),
  moved          jsonb not null,   -- {"appointments": n, "notes": n, "payments": n, ...}
  created_at     timestamptz not null default now()
);


-- ----------------------------------------------------------------------------
-- audit_log — MINIMAL pull-forward per plan Ruling 5 (adaptation A1).
-- Shape adapted from 03-schema-features.sql lines 799-815: same
-- action/entity columns and the same two indexes; tenant_id FK is
-- ON DELETE SET NULL (not 03's CASCADE); actor split into
-- actor_member_id / actor_user_id; before/after replaced by metadata;
-- ip/user_agent dropped; id is uuid (03's bigint identity stays with
-- the full Phase 12 shape). Phase 7 writes: form reveal, client merge,
-- client anonymise, account link.
-- ----------------------------------------------------------------------------
create table public.audit_log (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid references public.tenants(id) on delete set null,
  actor_member_id uuid,
  actor_user_id   uuid,
  action          text not null,
  entity_type     text,
  entity_id       uuid,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index idx_audit_log__tenant_created on public.audit_log (tenant_id, created_at desc);
create index idx_audit_log__entity on public.audit_log (entity_type, entity_id);


-- ----------------------------------------------------------------------------
-- Authz helpers (04 §1). CREATE OR REPLACE — same signatures as shipped
-- (0024 stub authz_client_ids(p_tenant uuid) returns uuid[]; 0003
-- authz_tenant_ids() returns uuid[]), so every policy created since
-- 0025 keeps working against the full bodies.
-- ----------------------------------------------------------------------------

-- The caller's client ids in a tenant (client-account path only).
-- (04-rls-policies.sql lines 88-97, verbatim.)
create or replace function private.authz_client_ids(p_tenant uuid) returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(ca.client_id), '{}'::uuid[])
    from public.client_accounts ca
    join public.clients c on c.id = ca.client_id
   where ca.user_id = (select auth.uid())
     and c.tenant_id = p_tenant
$$;

-- Which tenants may the caller see? Members union (0003 body) PLUS the
-- client_accounts leg (04 lines 37-41, verbatim). The impersonations
-- leg (04 lines 42-47) is deferred with its table (adaptation A2):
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
    union
    select c.tenant_id
      from public.client_accounts ca
      join public.clients c on c.id = ca.client_id
     where ca.user_id = (select auth.uid())
       and c.anonymised_at is null
  ) t
$$;


-- ----------------------------------------------------------------------------
-- RLS (04 §3 lines 307-309, verbatim arguments). The generator enables
-- RLS, revokes, grants and creates the select/insert/update (+ delete
-- where allowed) policies. Then §4.2 narrows client_notes_select and
-- §4.6 adds the client self-service policies.
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.client_accounts',         'client:read:all', 'client:write', true);
select private.apply_tenant_rls('public.client_notes',            'client:read:all', 'client:write');
select private.apply_tenant_rls('public.client_merge_log',        'client:read:all', 'client:delete');

-- 4.2 Clients — notes narrowing (04-rls-policies.sql lines 463-476,
-- verbatim; replaces the generator's tenant-wide client_notes_select).
-- Rule: a client_visible note is readable by its own client account;
-- any note is readable by client:read:all holders or by staff who have
-- served that client (client:read:own + a matching appointment).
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

-- 4.6 Client self-service through a client account (04 lines 561-581,
-- verbatim-adapted). The generator above already granted select,
-- insert, update and delete on client_accounts to authenticated, so
-- 04's grant line needs no repeat; the self policies are additive
-- (permissive OR) and are what let a NON-member client account read
-- and claim its own account row (the Phase 8 /me path) — member reads
-- and writes keep flowing through the generator policies, whose
-- guarantees the self policies do not weaken for members.
create policy client_accounts_self_select on public.client_accounts
  for select to authenticated
  using ( user_id = (select auth.uid()) );
create policy client_accounts_self_insert on public.client_accounts
  for insert to authenticated
  with check ( user_id = (select auth.uid()) );

-- A client may update their own contact details on their own client
-- row. Column grant additive over 0024's table-level UPDATE grant —
-- see adaptation A5 in the header.
grant update (first_name, last_name, email, phone, birth_date,
              address_line1, address_line2, city, region, postal_code, country_code,
              marketing_email_opt_in, marketing_sms_opt_in, consent_source, consent_at)
  on public.clients to authenticated;
create policy clients_self_update on public.clients
  for update to authenticated
  using ( id = any (private.authz_client_ids(tenant_id)) )
  with check ( id = any (private.authz_client_ids(tenant_id)) );

-- audit_log RLS (adaptation A4 — 0013 append-only precedent, not the
-- generator): select is tenant-pinned exactly as the generator's
-- select clause and as 04 lines 392-395; insert is allowed for an
-- authenticated caller appending to its own tenant (member or linked
-- client, via authz_tenant_ids — the house expression of "the
-- caller's tenant"; no shipped policy reads the app.tenant_id GUC)
-- or to a NULL tenant (system rows). No UPDATE/DELETE grants or
-- policies: append-only at the RLS level.
alter table public.audit_log enable row level security;
revoke all on table public.audit_log from anon, authenticated;
grant select, insert on table public.audit_log to authenticated;

create policy audit_log_select on public.audit_log
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

create policy audit_log_insert on public.audit_log
  for insert to authenticated
  with check (
    tenant_id is null
    or tenant_id = any (private.authz_tenant_ids())
  );

-- updated_at maintenance (06 §1 pattern, existence-guarded — same
-- block as 0002/0003/0005/0024). Attaches tg_client_notes__touch_updated_at;
-- client_accounts, client_merge_log and audit_log have no updated_at.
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

-- Every private helper is callable by an authenticated session (04
-- line 187; 0003/0025 granted the then-existing set — re-grant covers
-- the CREATE OR REPLACEd helpers above).
grant execute on all functions in schema private to authenticated;

-- Self-check (04 §5, verbatim as in 0003/0005/0024).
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
