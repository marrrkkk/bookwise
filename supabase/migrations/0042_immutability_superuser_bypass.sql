-- =============================================================================
-- Bookwise · 0042 immutability-trigger superuser bypass (Phase 9 fix)
--
-- Same pattern as 0037 (outbox): the append-only / settled-payment
-- triggers from 0040 block superuser tenant-cascade deletes in test
-- cleanups and would block Phase 12 tenant deletion. Superuser sessions
-- bypass; app roles remain fully enforced. Bodies otherwise verbatim.
-- =============================================================================

create or replace function private.tg_append_only()
returns trigger language plpgsql as $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end $$;

create or replace function private.tg_payments_append_only_when_settled()
returns trigger language plpgsql as $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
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
