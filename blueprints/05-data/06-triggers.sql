-- =============================================================================
-- Bookwise · Triggers, append-only protection and the updated_at maintenance
--
-- Apply after 02-schema-core.sql, 03-schema-features.sql and 04-rls-policies.sql.
--
-- The trigger functions themselves live with the table they protect (a reader of
-- the table sees its rules beside it). This file is the only place a trigger is
-- attached, so that `select * from pg_trigger` names every place a write can be
-- changed, and a new trigger without an entry here is impossible to miss in review.
-- =============================================================================


-- ----------------------------------------------------------------------------
-- 1 · updated_at
--
-- One function, attached to every mutable table. Application code never sets
-- `updated_at`: code forgets, and a forgotten timestamp makes an audit unreliable.
-- ----------------------------------------------------------------------------

create or replace function private.tg_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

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
  loop
    execute format(
      'create trigger tg_%1$s__touch_updated_at
         before update on public.%1$s
         for each row execute function private.tg_touch_updated_at()',
      t.relname
    );
  end loop;
end $$;


-- ----------------------------------------------------------------------------
-- 2 · The tenant's immutable time zone and currency
--     (function defined in 02-schema-core.sql)
-- ----------------------------------------------------------------------------

create trigger tg_tenants__immutable_time
  before update on public.tenants
  for each row execute function private.tg_tenants_immutable_time();


-- ----------------------------------------------------------------------------
-- 3 · A tenant always keeps one active owner
--     (function defined in 02-schema-core.sql)
--
-- Row level, on update and delete. A statement-level trigger would need a
-- transition table; row level is slower but the write is rare (a role change).
-- ----------------------------------------------------------------------------

create trigger tg_members__ensure_owner
  before update or delete on public.members
  for each row execute function private.tg_members_ensure_owner();


-- ----------------------------------------------------------------------------
-- 4 · A class session never exceeds its capacity
--     (function defined in 02-schema-core.sql)
-- ----------------------------------------------------------------------------

create trigger tg_class_attendees__capacity
  before insert or update on public.class_attendees
  for each row execute function private.tg_class_attendees_capacity();


-- ----------------------------------------------------------------------------
-- 5 · Appointment status transitions
--     (function defined in 07-workflows/08-state-machines.md)
--
-- The last line of defence. It raises a 500 rather than a helpful message, so the
-- domain must never rely on it; its purpose is to make an accidental illegal
-- write impossible to ship.
-- ----------------------------------------------------------------------------

create or replace function private.tg_appointments_transition_guard()
returns trigger language plpgsql as $$
declare
  v_allowed text[] := array[
    'pending->confirmed','pending->cancelled','pending->rescheduled',
    'confirmed->in_progress','confirmed->completed','confirmed->no_show',
    'confirmed->cancelled','confirmed->rescheduled',
    'in_progress->completed','in_progress->cancelled',
    'completed->no_show','completed->in_progress',
    'no_show->completed'
  ];
begin
  if new.status <> old.status
     and not ((old.status::text || '->' || new.status::text) = any (v_allowed)) then
    raise exception 'illegal appointment transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_appointments__transition_guard
  before update of status on public.appointments
  for each row execute function private.tg_appointments_transition_guard();


-- ----------------------------------------------------------------------------
-- 6 · The frozen snapshot on an appointment
--
-- A price change must never alter a booking already made, and a duration change
-- must never alter the occupied interval of one. The columns are frozen here so
-- that this is a database fact rather than a convention in the price editor.
-- ----------------------------------------------------------------------------

create or replace function private.tg_appointments_immutable_snapshot()
returns trigger language plpgsql as $$
begin
  if new.duration_minutes    <> old.duration_minutes
     or new.service_price_minor <> old.service_price_minor
     or new.addons_total_minor  <> old.addons_total_minor
     or new.buffer_before_minutes <> old.buffer_before_minutes
     or new.buffer_after_minutes  <> old.buffer_after_minutes
     or new.service_name        <> old.service_name then
    raise exception
      'an appointment''s price, duration and buffers are frozen at creation'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_appointments__immutable_snapshot
  before update on public.appointments
  for each row execute function private.tg_appointments_immutable_snapshot();


-- ----------------------------------------------------------------------------
-- 7 · Append-only tables
--
-- Financial and audit history is not editable by any code path, including ours.
-- These tables have no `update` or `delete` grant, so the trigger is a second
-- line; a service-role connection bypasses grants but not triggers.
-- ----------------------------------------------------------------------------

create or replace function private.tg_append_only()
returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end $$;

-- Whole-table append-only.
do $$
declare
  t text;
begin
  foreach t in array array[
    'audit_log',
    'outbox_events',
    'refunds',
    'invoices',
    'package_ledger',
    'gift_card_transactions',
    'client_merge_log',
    'webhook_deliveries',
    'notification_deliveries',
    'booking_attribution',
    'impersonations'
  ] loop
    execute format(
      'create trigger tg_%1$s__append_only
         before update or delete on public.%1$s
         for each row execute function private.tg_append_only()', t);
  end loop;
end $$;

-- A payment becomes append-only once it has settled. Before that, its status must
-- change (a card charge is asynchronous), so it is protected per transition.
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


-- ----------------------------------------------------------------------------
-- 8 · The visit total and its lines
--
-- The total must equal the lines; this trigger is not the calculation (that is
-- lib/domain/money), it is the guard that a total written by any path is
-- consistent with the lines it claims to summarise.
-- ----------------------------------------------------------------------------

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


-- ----------------------------------------------------------------------------
-- 9 · Gift card and package balances
--
-- Balances are stored for speed and derived from the ledger for truth. This
-- trigger keeps the stored value equal to the ledger's sum, so the two cannot
-- disagree — which is the failure that makes a client's balance wrong.
-- ----------------------------------------------------------------------------

create or replace function private.tg_gift_cards_check_balance()
returns trigger language plpgsql as $$
declare
  v_sum bigint;
begin
  select coalesce(sum(delta_minor), 0) into v_sum
    from public.gift_card_transactions
    where gift_card_id = new.id;

  if v_sum <> new.balance_minor then
    raise exception
      'gift card balance % does not match its ledger (%)', new.balance_minor, v_sum
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_gift_cards__check_balance
  before update of balance_minor on public.gift_cards
  for each row execute function private.tg_gift_cards_check_balance();


create or replace function private.tg_package_purchases_check_balance()
returns trigger language plpgsql as $$
declare
  v_used int;
begin
  select coalesce(-sum(delta), 0) into v_used
    from public.package_ledger
    where package_purchase_id = new.id and delta < 0;

  if v_used <> new.credits_used then
    raise exception
      'package credits used % does not match the ledger (%)', new.credits_used, v_used
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tg_package_purchases__check_balance
  before update of credits_used on public.package_purchases
  for each row execute function private.tg_package_purchases_check_balance();


-- ----------------------------------------------------------------------------
-- 10 · The self-check
--
-- Every trigger function in `private` whose name starts with `tg_` must be
-- attached to at least one trigger, and every trigger must reference a function
-- that exists. A function nobody attached is a rule nobody enforces.
-- ----------------------------------------------------------------------------

do $$
declare
  v_unattached text;
begin
  select string_agg(p.proname, ', ')
    into v_unattached
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private'
     and p.proname like 'tg\_%'
     and p.proname not in ('tg_touch_updated_at')
     and not exists (
       select 1 from pg_trigger t where t.tgfoid = p.oid
     );

  if v_unattached is not null then
    raise exception 'trigger functions defined but never attached: %', v_unattached;
  end if;
end $$;
