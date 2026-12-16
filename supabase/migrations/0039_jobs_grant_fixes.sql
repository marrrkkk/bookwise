-- =============================================================================
-- Bookwise · 0039 jobs/outbox grant fixes (Phase 8 P3 proof fixes)
--
-- 1. enqueueJob's INSERT ... ON CONFLICT (dedupe_key) needs SELECT on the
--    arbiter column: grant select (dedupe_key) on jobs. Existence oracle
--    only (dedupe keys are server-generated ids/hashes).
-- 2. Append-only trigger testability/member bookkeeping: grant UPDATE on
--    outbox_events to authenticated with a tenant-pinned update policy;
--    the 0036 trigger still refuses protected-column changes (23514) for
--    every non-superuser. DELETE remains grantless for authenticated.
-- =============================================================================

grant select (dedupe_key) on table public.jobs to authenticated;

grant update on table public.outbox_events to authenticated;

create policy outbox_events_update on public.outbox_events
  for update to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) )
  with check ( tenant_id = any (private.authz_tenant_ids()) );
