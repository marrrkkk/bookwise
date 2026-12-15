-- =============================================================================
-- Bookwise · 0031 intake forms: forms, form_fields, form_submissions
--
-- Blueprint label: 0010 Intake forms. Phase 7 plan Ruling 2 (absence
-- semantics) + Task F1.
--
-- Verbatim sources: 03-schema-features.sql lines 111-173 (enum, tables,
-- checks incl. ck_form_fields__options, indexes, and the services FK at
-- lines 131-133); 04-rls-policies.sql §3 forms calls (lines 310-312);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in
-- 0002/0003/0005/0024/0025).
--
-- Header notes (plan Ruling 2 / Task F1):
--   * There is NO status column on forms and NO form_answers table.
--     Lifecycle is archived_at only (verbatim DDL), and answers live in
--     form_submissions.answers jsonb, keyed by field id. "Outstanding
--     required form" is absence semantics: the service has a required
--     intake form and no form_submissions row exists for
--     (appointment_id, form_id) — which is why form_submissions has no
--     status either.
--   * services.intake_form_id (column since 0005, deliberately FK-less
--     until now) gains fk_services__intake_form ON DELETE SET NULL here:
--     deleting a form row detaches it from services instead of failing,
--     though the app archives forms rather than deleting them.
-- =============================================================================

-- (03-schema-features.sql lines 114-116, verbatim.)
create type public.form_field_type as enum (
  'text','textarea','number','date','select','multiselect','checkbox','consent'
);

-- (03-schema-features.sql lines 118-129, verbatim.)
create table public.forms (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 120),
  description text,
  is_required boolean not null default true,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index idx_forms__tenant on public.forms (tenant_id) where archived_at is null;

-- (03-schema-features.sql lines 131-133, verbatim.)
alter table public.services
  add constraint fk_services__intake_form
  foreign key (intake_form_id) references public.forms(id) on delete set null;


-- (03-schema-features.sql lines 136-157, verbatim.)
create table public.form_fields (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  form_id       uuid not null references public.forms(id) on delete cascade,
  type          public.form_field_type not null,
  label         text not null check (length(btrim(label)) between 1 and 200),
  help_text     text,
  placeholder   text,
  is_required   boolean not null default false,
  options       jsonb,          -- [{"value":"…","label":"…"}] for select/multiselect
  validation    jsonb,          -- {"min":0,"max":120,"pattern":"…","maxLength":500}
  -- answers of this type are encrypted at rest (health-adjacent data)
  is_sensitive  boolean not null default false,
  position      smallint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint ck_form_fields__options check (
    type not in ('select','multiselect') or (options is not null and jsonb_array_length(options) > 0)
  )
);

create index idx_form_fields__form on public.form_fields (form_id, position);


-- (03-schema-features.sql lines 160-173, verbatim.)
create table public.form_submissions (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  form_id        uuid not null references public.forms(id) on delete restrict,
  client_id      uuid not null references public.clients(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  -- {"<field_id>": {"value": "…"}} ; values for sensitive fields are ciphertext
  answers        jsonb not null,
  encrypted      boolean not null default false,
  submitted_at   timestamptz not null default now()
);

create index idx_form_submissions__client on public.form_submissions (client_id, submitted_at desc);
create index idx_form_submissions__appointment on public.form_submissions (appointment_id);


-- ----------------------------------------------------------------------------
-- RLS (04 §3 lines 310-312, verbatim arguments). The generator enables
-- RLS, revokes, grants and creates the select/insert/update policies.
-- No bespoke narrowing in §4 touches these tables.
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.forms',                   'service:read',    'service:write');
select private.apply_tenant_rls('public.form_fields',             'service:read',    'service:write');
select private.apply_tenant_rls('public.form_submissions',        'client:read:all', 'client:write');

-- updated_at maintenance (06 §1 pattern, existence-guarded — same
-- block as 0002/0003/0005/0024). Attaches tg_forms__touch_updated_at and
-- tg_form_fields__touch_updated_at; form_submissions has no updated_at.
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

-- Self-check (04 §5, verbatim as in 0003/0005/0024/0030).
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
