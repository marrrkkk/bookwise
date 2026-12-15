-- =============================================================================
-- Bookwise · 0024 clients
--
-- Blueprint label: 0007 Clients (renumbered 0024, see plan Ruling 1 —
-- repo 0007+ labels collide with shipped files). Note the clients DDL
-- lives in 03-schema-features.sql (lines 15-61), not 02-schema-core.sql:
-- schema-core only pre-declares appointments.client_id with the comment
-- "FK added in 03-schema-features".
--
-- Clients land minimally in Phase 5 (plan Ruling 2): the full clients
-- table now so appointments.client_id can FK to it at booking time;
-- client_accounts / client_notes / client_merge_log stay Phase 7.
--
-- Verbatim sources: 03-schema-features.sql lines 15-61 (table, checks,
-- dedupe uniques, trigram + created indexes — also the
-- 05-indexes-performance-seed.md §1.3 client set);
-- 04-rls-policies.sql §3 clients generator call (line 306);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in 0002/0003/0005).
--
-- Adaptations / deferrals (each marked inline):
--   A1. fk_appointments__client (03 lines 63-65) and
--       fk_class_attendees__client (03 lines 67-69) are NOT here: those
--       tables do not exist yet. They land in 0025 / 0026 respectively,
--       which create the referencing tables (clients runs first here).
--   A2. private.authz_client_ids() is created as an empty stub
--       (returns '{}') so the §4.1/§4.2 policies that reference it can
--       be created in 0025. Phase 7's client_accounts migration CREATE
--       OR REPLACEs it with the full union (04 lines 89-97) — the same
--       seam style as 0003 A1/A2. No client-account user can exist yet,
--       so empty is the correct interim semantics.
--   A3. The §4.2 clients_select narrowing (04 lines 447-461) is NOT
--       here: it references public.appointments, created in 0025. It
--       lands there (drop + recreate), the 0002->0003 split precedent.
--       Until 0025 runs in the same reset pass, clients reads are the
--       generator's tenant-wide select; never observable at runtime.
-- =============================================================================

-- (03-schema-features.sql lines 15-51, verbatim.)
create table public.clients (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  first_name        text not null check (length(btrim(first_name)) between 1 and 80),
  last_name         text,
  email             citext,
  phone             text,          -- E.164
  birth_date        date,
  address_line1     text,
  address_line2     text,
  city              text,
  region            text,
  postal_code       text,
  country_code      char(2),
  notes             text check (length(notes) <= 4000),
  tags              text[] not null default '{}',
  -- consent is explicit and sourced
  marketing_email_opt_in boolean not null default false,
  marketing_sms_opt_in   boolean not null default false,
  consent_source         text,
  consent_at             timestamptz,
  -- behavioural flags, maintained by triggers/jobs
  no_show_count     int not null default 0 check (no_show_count >= 0),
  is_blocked        boolean not null default false,
  blocked_reason    text,
  requires_deposit  boolean not null default false,
  -- preferred staff, learned from history (nullable, advisory only)
  preferred_staff_profile_id uuid references public.staff_profiles(id) on delete set null,
  -- lifecycle
  anonymised_at     timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint ck_clients__contact check (email is not null or phone is not null),
  constraint ck_clients__consent check (
    (marketing_email_opt_in = false and marketing_sms_opt_in = false) or consent_at is not null
  )
);

-- Dedupe: at most one live client per (tenant, email) and per (tenant, phone).
-- (03-schema-features.sql lines 53-61, verbatim. These partial uniques are
-- exactly what Phase 5 dedupeByEmailThenPhone (plan M4) assumes: select by
-- citext email, then phone, among non-anonymised rows; a concurrent insert
-- losing the race surfaces 23505 from one of these indexes, not a dupe.)
create unique index uq_clients__tenant_email on public.clients (tenant_id, email)
  where email is not null and anonymised_at is null;
create unique index uq_clients__tenant_phone on public.clients (tenant_id, phone)
  where phone is not null and anonymised_at is null;
create index idx_clients__tenant_name on public.clients
  using gin ((coalesce(first_name,'') || ' ' || coalesce(last_name,'')) gin_trgm_ops)
  where anonymised_at is null;
create index idx_clients__tenant_created on public.clients (tenant_id, created_at desc);

-- EXCLUDED here (A1 — land with the referencing tables, 0025 / 0026):
--   alter table public.appointments
--     add constraint fk_appointments__client
--     foreign key (client_id) references public.clients(id) on delete restrict;
--   alter table public.class_attendees
--     add constraint fk_class_attendees__client
--     foreign key (client_id) references public.clients(id) on delete restrict;


-- ----------------------------------------------------------------------------
-- private.authz_client_ids() stub (04 lines 89-97 deferred — adaptation A2).
-- Phase 7 (client_accounts) CREATE OR REPLACEs this with:
--   select coalesce(array_agg(ca.client_id), '{}'::uuid[])
--     from public.client_accounts ca
--     join public.clients c on c.id = ca.client_id
--    where ca.user_id = (select auth.uid()) and c.tenant_id = p_tenant
-- public.client_accounts does not exist yet, so the verbatim body cannot
-- be created (language-sql body check), and '{}' is correct meanwhile:
-- no client-account user exists before Phase 7.
-- ----------------------------------------------------------------------------
create or replace function private.authz_client_ids(p_tenant uuid) returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select '{}'::uuid[]
$$;

grant execute on function private.authz_client_ids(uuid) to authenticated;


-- ----------------------------------------------------------------------------
-- RLS (04 §3 clients call, line 306, verbatim arguments). The §4.2
-- clients_select narrowing lands in 0025 (adaptation A3).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.clients', 'client:read:all', 'client:write');

-- updated_at maintenance (06-triggers.sql §1 pattern, existence-guarded —
-- adaptation, same block as 0002/0003/0005; the function
-- private.tg_touch_updated_at() already exists from 0002). Attaches
-- tg_clients__touch_updated_at.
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
