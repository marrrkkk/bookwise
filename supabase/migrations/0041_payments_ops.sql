-- =============================================================================
-- Bookwise · 0041 payments ops: discount codes, tax rates, Stripe ops tables
--
-- Blueprint label: 0012 slice (discounts + taxes only — packages,
-- memberships and gift cards are Phase 11 per Phase 9 plan Ruling 6).
-- Renumbered 0041 per Phase 9 plan (0037/0038 taken by Phase 8).
--
-- Verbatim sources: 03-schema-features.sql lines 472-516 (discount_kind
-- enum, discount_codes, the visits FK, tax_rates); 04-rls-policies.sql §3
-- generator calls (lines 329-330).
--
-- New tables/columns (Phase 9 plan Rulings 2, 3, 4 — not in the blueprint
-- DDL; shape fixed by the plan):
--   - stripe_events: webhook dedupe (Ruling 2). event_id is the Stripe
--     event id; insert-first wins, duplicates are acked as no-ops.
--   - booking_payment_sessions: charge_now pay-first hold (Ruling 3). One
--     row per (tenant, idempotency_key); consumed by the succeeded webhook.
--     appointment_id is set when the session is consumed (null before).
--   - tenants.stripe_account_id / charges_enabled / payouts_enabled /
--     stripe_requirements: Connect state persisted from account.updated.
--   - clients.stripe_customer_id: cached Stripe Customer to avoid dupes.
-- stripe_events and booking_payment_sessions are privileged-only: RLS
-- enabled, revoked from anon/authenticated, no grants, no policies (the
-- 0036 jobs/outbox shape) — the webhook handler and booking orchestration
-- write through the privileged connection.
-- =============================================================================

-- (03-schema-features.sql lines 472-498, verbatim.)
create type public.discount_kind as enum ('percent','fixed');

create table public.discount_codes (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  code                citext not null,
  kind                public.discount_kind not null,
  value_bps           int check (value_bps between 1 and 10000),
  value_minor         bigint check (value_minor > 0),
  applies_to          text not null default 'all' check (applies_to in ('all','services','first_visit')),
  min_subtotal_minor  bigint check (min_subtotal_minor >= 0),
  max_redemptions     int check (max_redemptions > 0),
  times_redeemed      int not null default 0 check (times_redeemed >= 0),
  valid_from          timestamptz,
  valid_until         timestamptz,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint ck_discount_codes__value check (
    (kind = 'percent' and value_bps is not null and value_minor is null) or
    (kind = 'fixed'   and value_minor is not null and value_bps is null)
  ),
  constraint ck_discount_codes__cap check (max_redemptions is null or times_redeemed <= max_redemptions)
);

create unique index uq_discount_codes__tenant_code on public.discount_codes (tenant_id, code);
create index idx_discount_codes__tenant on public.discount_codes (tenant_id) where is_active;

-- (03-schema-features.sql lines 500-502, verbatim — visits landed in 0040
-- with the bare discount_code_id column.)
alter table public.visits
  add constraint fk_visits__discount_code
  foreign key (discount_code_id) references public.discount_codes(id) on delete set null;


-- (03-schema-features.sql lines 505-516, verbatim.)
create table public.tax_rates (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null,
  rate_bps    int not null check (rate_bps between 0 and 10000),
  is_inclusive boolean not null default false,
  is_default  boolean not null default false,
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);

create index idx_tax_rates__tenant on public.tax_rates (tenant_id) where archived_at is null;


-- Webhook dedupe (Phase 9 plan Ruling 2 shape).
create table public.stripe_events (
  event_id     text primary key,
  type         text not null,
  account_id   text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);


-- charge_now payment sessions (Phase 9 plan Ruling 3 shape).
create table public.booking_payment_sessions (
  id                         uuid primary key default gen_random_uuid(),
  tenant_id                  uuid not null references public.tenants(id) on delete cascade,
  idempotency_key            text not null,
  payload                    jsonb not null,
  provider_payment_intent_id text,
  status                     text not null default 'awaiting_payment'
                               check (status in ('awaiting_payment','consumed','failed','expired')),
  appointment_id             uuid references public.appointments(id) on delete set null,
  expires_at                 timestamptz not null,
  created_at                 timestamptz not null default now(),
  consumed_at                timestamptz
);

create unique index uq_booking_payment_sessions__tenant_idempotency
  on public.booking_payment_sessions (tenant_id, idempotency_key);
create unique index uq_booking_payment_sessions__payment_intent
  on public.booking_payment_sessions (provider_payment_intent_id)
  where provider_payment_intent_id is not null;
create index idx_booking_payment_sessions__awaiting_expiry
  on public.booking_payment_sessions (expires_at) where status = 'awaiting_payment';


-- Connect state on tenants; cached Stripe Customer on clients (Rulings 3/4).
alter table public.tenants
  add column stripe_account_id    text,
  add column charges_enabled      boolean not null default false,
  add column payouts_enabled      boolean not null default false,
  add column stripe_requirements  jsonb not null default '[]'::jsonb;

alter table public.clients
  add column stripe_customer_id   text;


-- ----------------------------------------------------------------------------
-- RLS. Generator calls (04 §3 lines 329-330, verbatim arguments) for
-- discount_codes/tax_rates; privileged-only enable+revoke for the two
-- ops tables (0036 shape).
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.discount_codes', 'service:read', 'service:write');
select private.apply_tenant_rls('public.tax_rates',      'service:read', 'service:write');

alter table public.stripe_events            enable row level security;
alter table public.booking_payment_sessions enable row level security;

revoke all on table public.stripe_events, public.booking_payment_sessions
  from anon, authenticated;

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block as
-- 0002/0003/0005/0024/0025/0040). Attaches tg_discount_codes__touch_updated_at;
-- tax_rates, stripe_events and booking_payment_sessions have no
-- updated_at column.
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

-- Self-check (04 §5, verbatim as in 0003/0005/0024/0025/0040).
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
