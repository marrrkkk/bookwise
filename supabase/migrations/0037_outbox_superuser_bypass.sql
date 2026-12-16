-- =============================================================================
-- Bookwise · 0037 outbox append-only superuser bypass (Phase 8 fix)
--
-- 0036's trigger blocks tenant-cascade deletes in test cleanups (and would
-- block Phase 12 tenant deletion). Superuser sessions (local postgres,
-- hosted supabase_admin) bypass; app roles (authenticated/service_role
-- pooler users are NOT superusers) remain enforced.
-- =============================================================================

create or replace function private.tg_outbox_events_append_only()
returns trigger language plpgsql as $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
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
