-- =============================================================================
-- Bookwise · 0040 commerce: visits, payments, refunds, invoices
--
-- Blueprint label: 0011 Visits, payments, refunds, invoices
-- (03-schema-features.sql lines 177-343, verbatim). Renumbered 0040 per
-- Phase 9 plan (0037/0038 taken by Phase 8 shipped migrations).
--
-- Verbatim sources: 03-schema-features.sql lines 180-343 (enums, visits,
-- visit_lines, payments, saved_payment_methods, refunds incl. refund_status
-- enum, invoices, invoice_sequences); 04-rls-policies.sql §3 commerce
-- generator calls (lines 315-321); 06-triggers.sql §7 append-only +
-- settled-payment immutability + §8 visits-total guard (lines 278-366);
-- §1 touch pattern (existence-guarded, as in 0002/0003/0005).
--
-- Adaptations from the verbatim blueprint text (each marked inline):
--   A1. Append-only DO block narrowed to refunds + invoices: 06 §7's array
--       lists eleven tables, most of which do not exist yet (audit_log was
--       shipped minimal in 0030 already append-only there, outbox_events
--       has its own adapted trigger from 0036 A1). Creating triggers for
--       non-existent tables would fail; each later table's creating
--       migration attaches its own §7 trigger, as 0036 did.
--       private.tg_append_only() itself is created here verbatim (06
--       lines 278-282) — its first shipped use.
--   A2. visits.discount_code_id is a bare uuid column here (verbatim line
--       205); its FK lands in 0041 with discount_codes, per the blueprint's
--       own split (03 lines 500-502).
--   A3. tg_tenants_immutable_time (defined unattached in 0002, visits leg
--       noted Phase 9) is NOT attached by M1 — out of M1's trigger scope.
--       visits exists now, so a follow-up migration can attach it.
-- =============================================================================

-- (03-schema-features.sql lines 180-189, verbatim.)
create type public.visit_status as enum ('open','finalised','refunded','partially_refunded');
create type public.payment_kind as enum (
  'deposit','prepayment','balance','no_show_fee','late_cancellation_fee','package_purchase',
  'membership_renewal','gift_card_purchase'
);
create type public.payment_status as enum (
  'requires_payment','processing','succeeded','failed','refunded','partially_refunded'
);
create type public.payment_method as enum ('card','cash','other','package_credit','gift_card');
create type public.payment_provider as enum ('stripe','manual');

-- (03-schema-features.sql lines 191-217, verbatim. discount_code_id FK in
-- 0041 — adaptation A2.)
create table public.visits (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  appointment_id    uuid unique references public.appointments(id) on delete set null,
  client_id         uuid not null references public.clients(id) on delete restrict,
  staff_profile_id  uuid references public.staff_profiles(id) on delete set null,
  location_id       uuid references public.locations(id) on delete set null,
  status            public.visit_status not null default 'open',
  subtotal_minor    bigint not null default 0 check (subtotal_minor >= 0),
  discount_minor    bigint not null default 0 check (discount_minor >= 0),
  tax_minor         bigint not null default 0 check (tax_minor >= 0),
  tip_minor         bigint not null default 0 check (tip_minor >= 0),
  total_minor       bigint not null default 0 check (total_minor >= 0),
  currency          char(3) not null references public.currencies(code),
  discount_code_id  uuid,
  note              text,
  finalised_at      timestamptz,
  created_by        uuid references public.members(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index idx_visits__tenant_date on public.visits (tenant_id, created_at desc);
create index idx_visits__client on public.visits (client_id, created_at desc);
create index idx_visits__staff on public.visits (staff_profile_id, created_at desc);
create index idx_visits__finalised on public.visits (tenant_id, finalised_at)
  where status = 'finalised';


-- (03-schema-features.sql lines 220-236, verbatim.)
create table public.visit_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  visit_id       uuid not null references public.visits(id) on delete cascade,
  kind           text not null check (kind in ('service','addon','product','fee','deposit_applied',
                                               'package_credit','gift_card','discount','other')),
  description    text not null,
  service_id     uuid references public.services(id) on delete set null,
  staff_profile_id uuid references public.staff_profiles(id) on delete set null,
  quantity       int not null default 1 check (quantity > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  amount_minor   bigint not null,          -- may be negative for credits/discounts
  tax_rate_bps   int,
  position       smallint not null default 0
);

create index idx_visit_lines__visit on public.visit_lines (visit_id, position);


-- (03-schema-features.sql lines 239-278, verbatim.)
create table public.payments (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  client_id                 uuid references public.clients(id) on delete set null,
  appointment_id            uuid references public.appointments(id) on delete set null,
  visit_id                  uuid references public.visits(id) on delete set null,
  kind                      public.payment_kind not null,
  status                    public.payment_status not null default 'requires_payment',
  method                    public.payment_method not null default 'card',
  provider                  public.payment_provider not null default 'stripe',
  amount_minor              bigint not null check (amount_minor > 0),
  currency                  char(3) not null references public.currencies(code),
  refunded_amount_minor     bigint not null default 0 check (refunded_amount_minor >= 0),
  -- provider identifiers
  provider_payment_intent_id text,
  provider_charge_id         text,
  provider_payout_id         text,
  provider_customer_id       text,
  provider_payment_method_id text,
  -- audit
  failure_code              text,
  failure_message           text,
  metadata                  jsonb not null default '{}'::jsonb,
  recorded_by               uuid references public.members(id),
  succeeded_at              timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint ck_payments__refund_le_amount check (refunded_amount_minor <= amount_minor),
  constraint ck_payments__target check (appointment_id is not null or visit_id is not null),
  constraint ck_payments__manual_succeeded check (provider <> 'manual' or status = 'succeeded')
);

create unique index uq_payments__intent on public.payments (provider_payment_intent_id)
  where provider_payment_intent_id is not null;
create index idx_payments__tenant_created on public.payments (tenant_id, created_at desc);
create index idx_payments__appointment on public.payments (appointment_id) where appointment_id is not null;
create index idx_payments__visit on public.payments (visit_id) where visit_id is not null;
create index idx_payments__payout on public.payments (provider_payout_id) where provider_payout_id is not null;
create index idx_payments__open on public.payments (tenant_id, status)
  where status in ('requires_payment','processing');


-- (03-schema-features.sql lines 281-300, verbatim.)
create table public.saved_payment_methods (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  client_id                 uuid not null references public.clients(id) on delete cascade,
  provider                  public.payment_provider not null default 'stripe',
  provider_customer_id      text not null,
  provider_payment_method_id text not null,
  brand                     text,
  last4                     char(4),
  exp_month                 smallint check (exp_month between 1 and 12),
  exp_year                  smallint,
  is_default                boolean not null default true,
  created_at                timestamptz not null default now(),
  deleted_at                timestamptz
);

create unique index uq_saved_payment_methods__pm
  on public.saved_payment_methods (provider_payment_method_id) where deleted_at is null;
create index idx_saved_payment_methods__client
  on public.saved_payment_methods (client_id) where deleted_at is null;


-- (03-schema-features.sql lines 303-318, verbatim.)
create type public.refund_status as enum ('pending','succeeded','failed');

create table public.refunds (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  payment_id        uuid not null references public.payments(id) on delete restrict,
  amount_minor      bigint not null check (amount_minor > 0),
  reason            text,
  status            public.refund_status not null default 'pending',
  provider_refund_id text,
  created_by        uuid references public.members(id),
  created_at        timestamptz not null default now(),
  succeeded_at      timestamptz
);

create index idx_refunds__payment on public.refunds (payment_id);


-- (03-schema-features.sql lines 321-333, verbatim.)
create table public.invoices (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  visit_id         uuid not null unique references public.visits(id) on delete restrict,
  sequence_number  bigint not null,
  invoice_number   text not null,
  issued_at        timestamptz not null default now(),
  -- frozen copy of the visit's figures at issue time
  snapshot         jsonb not null
);

create unique index uq_invoices__tenant_number on public.invoices (tenant_id, invoice_number);
create unique index uq_invoices__tenant_year_seq on public.invoices (tenant_id, sequence_number);


-- Gaps are allowed only if the tenant asks for it; by default numbering is
-- allocated inside the checkout transaction under a row lock.
-- (03-schema-features.sql lines 338-343, verbatim.)
create table public.invoice_sequences (
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  year       smallint not null,
  next_value bigint not null default 1,
  primary key (tenant_id, year)
);


-- ----------------------------------------------------------------------------
-- RLS (04 §3 commerce calls, lines 315-321, verbatim arguments). The
-- generator enables RLS, revokes, grants and creates the policies.
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.visits',                  'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.visit_lines',             'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.payments',                'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.saved_payment_methods',   'sale:read:all', 'sale:write:all', true);
select private.apply_tenant_rls('public.refunds',                 'sale:read:all', 'sale:refund');
select private.apply_tenant_rls('public.invoices',                'sale:read:all', 'sale:write:all');
select private.apply_tenant_rls('public.invoice_sequences',       'sale:read:all', 'sale:write:all');


-- ----------------------------------------------------------------------------
-- Triggers (06 §7 append-only + settled payments, §8 visits total; §1 touch).
-- ----------------------------------------------------------------------------

-- (06-triggers.sql lines 278-282, verbatim — first shipped use; A1.)
create or replace function private.tg_append_only()
returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end $$;

-- Whole-table append-only for the §7 tables created here (adaptation A1:
-- 06 lines 284-307 narrowed to the tables this migration creates).
do $$
declare
  t text;
begin
  foreach t in array array[
    'refunds',
    'invoices'
  ] loop
    execute format(
      'create trigger tg_%1$s__append_only
         before update or delete on public.%1$s
         for each row execute function private.tg_append_only()', t);
  end loop;
end $$;

-- A payment becomes append-only once it has settled. Before that, its status must
-- change (a card charge is asynchronous), so it is protected per transition.
-- (06-triggers.sql lines 309-331, verbatim.)
create or replace function private.tg_payments_append_only_when_settled()
returns trigger language plpgsql as $$
begin
  if old.status in ('succeeded','refunded','partially_refunded') then
    if tg_op = 'DELETE' then
      raise exception 'a settled payment cannot be deleted' using errcode = '23514';
    end if;
    if new.status <> old.status
       or new.amount_minor <> old.amount_minor
       or new.provider_payment_intent_id is distinct from old.provider_payment_intent_id then
      raise exception
        'a settled payment is immutable; record a Refund or a new Payment'
        using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger tg_payments__append_only_when_settled
  before update or delete on public.payments
  for each row execute function private.tg_payments_append_only_when_settled();


-- The visit total and its lines (06-triggers.sql lines 334-366, verbatim).
-- NOTE: the trigger fires on UPDATE of subtotal_minor/status only (verbatim);
-- an INSERT with a mismatched subtotal is not checked by it.
create or replace function private.tg_visits_check_total()
returns trigger language plpgsql as $$
declare
  v_subtotal bigint;
begin
  if new.status <> 'open' then
    return new;  -- finalised totals are frozen and checked at finalisation time
  end if;

  select coalesce(sum(l.amount_minor) filter (where l.kind not in ('discount','deposit_applied')), 0)
    into v_subtotal
    from public.visit_lines l
    where l.visit_id = new.id;

  if new.subtotal_minor <> v_subtotal then
    raise exception
      'visit subtotal % does not match its lines (%)', new.subtotal_minor, v_subtotal
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_visits__check_total
  before update of subtotal_minor, status on public.visits
  for each row execute function private.tg_visits_check_total();

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block as
-- 0002/0003/0005/0024/0025). Attaches tg_visits__touch_updated_at and
-- tg_payments__touch_updated_at; visit_lines, saved_payment_methods,
-- refunds, invoices and invoice_sequences have no updated_at column.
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

-- Every private helper is callable by an authenticated session (04 line
-- 187; 0003 granted the then-existing set).
grant execute on all functions in schema private to authenticated;

-- Self-check (04 §5, verbatim as in 0003/0005/0024/0025). The 06 §10 trigger
-- self-check is NOT run here (tg_tenants_immutable_time unattached — A3).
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
