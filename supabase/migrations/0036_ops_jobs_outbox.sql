-- =============================================================================
-- Bookwise · 0036 operations: outbox_events, jobs (job runner substrate)
--
-- Blueprint label: 0017 Operations (outbox/jobs slice only — audit_log
-- shipped minimal in 0030, impersonations/exports/data are Phase 12).
--
-- Verbatim sources: 03-schema-features.sql lines 760-796 (outbox_events +
-- pending/aggregate indexes; jobs with dedupe_key unique, state check,
-- locked_by/locked_until, ready/tenant/stuck indexes);
-- 04-rls-policies.sql Operations group (lines 378-389: enable RLS, revoke
-- all from anon/authenticated, no grants — service-role/privileged only);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in
-- 0002/0003/0005/0024).
--
-- Adaptation A1 (CRITICAL) — append-only trigger shape:
--   06-triggers.sql §7 (lines 278-307) lists outbox_events whole-table
--   append-only: tg_append_only() raises 23514 on ANY update or delete.
--   Taken verbatim that makes the dispatcher's own writes impossible:
--   dispatched_at / attempts / last_error exist (03 lines 767-769)
--   precisely so the dispatcher can mark an event dispatched or record a
--   failed attempt — and a trigger fires even for the privileged
--   (superuser/service-role) connection that bypasses grants/RLS, so no
--   connection could ever update the row and every event would redispatch
--   forever. Adaptation, following §7's own per-transition precedent
--   (tg_payments_append_only_when_settled, lines 311-331): DELETE always
--   raises; UPDATE raises iff a protected column changes (id, tenant_id,
--   type, aggregate_id, payload, created_at). Only the dispatch
--   bookkeeping columns (dispatched_at, attempts, last_error) may change.
--   Trigger name kept as §7's (tg_outbox_events__append_only); the
--   function is new (private.tg_outbox_events_append_only).
--   Consequence to know: a tenant hard-delete cascading into
--   outbox_events hits this trigger too (tenants soft-delete via
--   deleted_at; there is no app hard-delete path). Tests disable the
--   trigger around their tenant cleanup, as with tg_members__ensure_owner.
-- =============================================================================

-- (03-schema-features.sql lines 760-774, verbatim.)
create table public.outbox_events (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  type          text not null,
  aggregate_id  uuid,
  payload       jsonb not null,
  created_at    timestamptz not null default now(),
  dispatched_at timestamptz,
  attempts      int not null default 0,
  last_error    text
);

create index idx_outbox_events__pending on public.outbox_events (created_at)
  where dispatched_at is null;
create index idx_outbox_events__aggregate on public.outbox_events (aggregate_id, created_at);


-- (03-schema-features.sql lines 777-796, verbatim.)
create table public.jobs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid references public.tenants(id) on delete cascade,
  kind         text not null,
  run_at       timestamptz not null default now(),
  dedupe_key   text unique,
  payload      jsonb not null default '{}'::jsonb,
  state        text not null default 'queued' check (state in ('queued','running','done','failed','dead')),
  attempts     int not null default 0,
  max_attempts int not null default 8,
  locked_by    text,
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index idx_jobs__ready on public.jobs (run_at) where state = 'queued';
create index idx_jobs__tenant on public.jobs (tenant_id, state);
create index idx_jobs__stuck on public.jobs (locked_until) where state = 'running';


-- ----------------------------------------------------------------------------
-- RLS (04 lines 378-389, verbatim shape): enabled, revoked from anon and
-- authenticated, NO grants and NO policies. The job runner and outbox
-- dispatcher write through the privileged connection (table owner /
-- superuser locally, service_role hosted), which bypasses RLS; no tenant
-- member may touch these tables directly. Known consequence: member-side
-- withTenant domain writes that emit outbox rows (Phase 8 P3) will 42501
-- unless their call path runs privileged — flagged in the P1 report.
-- ----------------------------------------------------------------------------
alter table public.outbox_events enable row level security;
alter table public.jobs          enable row level security;

revoke all on table public.outbox_events, public.jobs
  from anon, authenticated;


-- Append-only protection, adapted per A1 (06 §7 pattern, per-transition
-- form as in tg_payments_append_only_when_settled).
create or replace function private.tg_outbox_events_append_only()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'outbox_events is append-only: a row cannot be deleted'
      using errcode = '23514';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.type is distinct from old.type
     or new.aggregate_id is distinct from old.aggregate_id
     or new.payload is distinct from old.payload
     or new.created_at is distinct from old.created_at then
    raise exception
      'outbox_events is append-only: only dispatched_at, attempts and last_error may change'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_outbox_events__append_only
  before update or delete on public.outbox_events
  for each row execute function private.tg_outbox_events_append_only();

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block
-- as 0002/0003/0005/0024). Attaches tg_jobs__touch_updated_at;
-- outbox_events has no updated_at column.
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
