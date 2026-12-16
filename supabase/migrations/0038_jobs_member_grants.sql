-- =============================================================================
-- Bookwise · 0038 jobs/outbox member INSERT grants (Phase 8 P3)
--
-- 0036 revoked everything from anon/authenticated, with the known
-- consequence flagged there: member-side withTenant domain writes
-- that emit outbox rows in the same transaction as the state change
-- (cancelAppointment's appointment.cancelled is the shipped case)
-- would 42501, because the outbox pattern requires the emit to ride
-- the caller's transaction (07-jobs-and-notifications §1).
--
-- This migration opens INSERT only, tenant-pinned by RLS in the
-- house shape of audit_log (0030 A4): the check is
-- tenant_id = any(private.authz_tenant_ids()) — the caller's tenant
-- set via members/client_accounts — never the app.tenant_id GUC.
-- jobs additionally requires a non-null tenant match, so NULL-tenant
-- global sweep jobs stay privileged-only (the cron route enqueues
-- them on the privileged executor).
--
-- Adaptation (column-select id): enqueueJob/emitOutbox use
-- INSERT ... RETURNING id, and RETURNING requires SELECT privilege
-- on the returned column plus a SELECT policy that admits the new
-- row. So authenticated also gets grant select (id) and a
-- tenant-pinned SELECT policy on both tables. That exposes no row
-- content: selecting any other column still fails 42501 (no grant),
-- and SELECT/UPDATE/DELETE on whole rows remain privileged-only —
-- the runner/dispatcher read and update through withPrivileged
-- (sanctioned use #8). Payload semantics of member inserts are
-- trusted server domain code, exactly as audit_log appends are;
-- clients never supply outbox/jobs payloads directly.
--
-- tests/db/schema-phase8.test.ts is updated in the same change: its
-- "cannot select" leg now pins content-denied + id-only-own-tenant.
-- =============================================================================

grant insert on table public.outbox_events to authenticated;
grant select (id) on table public.outbox_events to authenticated;

create policy outbox_events_select on public.outbox_events
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

create policy outbox_events_insert on public.outbox_events
  for insert to authenticated
  with check ( tenant_id = any (private.authz_tenant_ids()) );

grant insert on table public.jobs to authenticated;
grant select (id) on table public.jobs to authenticated;

create policy jobs_select on public.jobs
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

create policy jobs_insert on public.jobs
  for insert to authenticated
  with check ( tenant_id = any (private.authz_tenant_ids()) );
