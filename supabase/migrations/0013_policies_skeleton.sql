-- =============================================================================
-- Bookwise · 0013 cancellation policies (skeleton, append-only)
--
-- Numbering: 0013 per the 03-schema-features.sql section label
-- "-- 0013 · Cancellation policy (versioned, append-only)". Phase 3
-- creates the table now, ahead of appointments, so settings/onboarding
-- can reference the policy shape.
--
-- Verbatim source: 03-schema-features.sql lines 519-559 (fee_type enum,
-- cancellation_policies table with its checks, both indexes), MINUS
-- lines 561-563:
--   alter table public.appointments
--     add constraint fk_appointments__policy
--     foreign key (policy_version_id)
--     references public.cancellation_policies(id) on delete restrict;
-- That FK is EXCLUDED here because public.appointments does not exist
-- yet; it lands with the appointments migration (Phase 5), which creates
-- appointments (verbatim 02-schema-core §0007) and then adds this FK.
-- Note the FK lives ON appointments, referencing this table — excluding
-- it removes no constraint from cancellation_policies itself.
--
-- RLS verbatim: 04-rls-policies.sql append-only block (lines 332-341) —
-- enable RLS, revoke all, grant select+insert only (no update/delete
-- grants or policies), tenant-wide select, insert requires
-- settings:write (owner/manager per capabilities_for_role, 0003).
-- Append-only protection beyond grants/policies is NOT added: the
-- 06-triggers §7 whole-table append-only list does not include
-- cancellation_policies.
--
-- No touch trigger: the verbatim table has created_at only and no
-- updated_at column, so 06-triggers §1 attaches nothing here.
-- =============================================================================

-- (03-schema-features.sql line 523, verbatim.)
create type public.fee_type as enum ('none','fixed','percent','full');

-- (03-schema-features.sql lines 525-554, verbatim.)
create table public.cancellation_policies (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants(id) on delete cascade,
  version                  int not null,
  free_cancellation_hours  int not null default 24 check (free_cancellation_hours between 0 and 720),
  late_fee_type            public.fee_type not null default 'percent',
  late_fee_value_bps       int check (late_fee_value_bps between 0 and 10000),
  late_fee_value_minor     bigint check (late_fee_value_minor >= 0),
  no_show_fee_type         public.fee_type not null default 'percent',
  no_show_fee_value_bps    int check (no_show_fee_value_bps between 0 and 10000),
  no_show_fee_value_minor  bigint check (no_show_fee_value_minor >= 0),
  reschedule_limit         smallint not null default 2 check (reschedule_limit >= 0),
  reschedule_min_hours     int not null default 24 check (reschedule_min_hours >= 0),
  -- the exact wording shown to clients; hashed into the agreement
  terms_text               text not null,
  terms_hash               text not null,
  effective_from           timestamptz not null default now(),
  created_by               uuid references public.members(id),
  created_at               timestamptz not null default now(),
  constraint ck_cancellation_policies__late_fee check (
    (late_fee_type in ('none','full')) or
    (late_fee_type = 'percent' and late_fee_value_bps is not null) or
    (late_fee_type = 'fixed'   and late_fee_value_minor is not null)
  ),
  constraint ck_cancellation_policies__noshow_fee check (
    (no_show_fee_type in ('none','full')) or
    (no_show_fee_type = 'percent' and no_show_fee_value_bps is not null) or
    (no_show_fee_type = 'fixed'   and no_show_fee_value_minor is not null)
  )
);

-- (03-schema-features.sql lines 556-559, verbatim.)
create unique index uq_cancellation_policies__tenant_version
  on public.cancellation_policies (tenant_id, version);
create index idx_cancellation_policies__tenant_effective
  on public.cancellation_policies (tenant_id, effective_from desc);

-- EXCLUDED (03-schema-features.sql lines 561-563, deferred to the
-- appointments migration, Phase 5 — see header):
--   alter table public.appointments
--     add constraint fk_appointments__policy
--     foreign key (policy_version_id) references public.cancellation_policies(id) on delete restrict;

-- ----------------------------------------------------------------------------
-- RLS (04 lines 332-341, verbatim: append-only — a new version is
-- inserted, never updated).
-- ----------------------------------------------------------------------------
alter table public.cancellation_policies enable row level security;
revoke all on table public.cancellation_policies from anon, authenticated;
grant select, insert on table public.cancellation_policies to authenticated;
create policy cancellation_policies_select on public.cancellation_policies
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );
create policy cancellation_policies_insert on public.cancellation_policies
  for insert to authenticated
  with check ( private.authz_can(tenant_id, 'settings:write') );

-- Self-check (04 §5, verbatim as in 0003/0005): a public table without
-- RLS refuses to complete this migration.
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
