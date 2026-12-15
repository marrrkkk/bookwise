-- =============================================================================
-- Bookwise · 0029 calendar query indexes
--
-- Blueprint label: indexes for the calendar range query (Phase 6
-- calendar loader: appointments overlapping a visible window, filtered
-- by tenant + location/staff — 09-delivery/01-phases.md Phase 6;
-- Phase 6 plan Task C1).
--
-- 0025 already carries idx_appointments__tenant_start (tenant_id,
-- start_at desc), idx_appointments__staff_start (staff_profile_id,
-- start_at), idx_appointments__client and idx_appointments__open.
-- The two indexes below are the missing tenant-prefixed shapes the
-- calendar loader filters on; plain CREATE INDEX (migrations run once
-- on a fresh database).
-- =============================================================================

create index idx_appointments__tenant_location_start
  on public.appointments (tenant_id, location_id, start_at);

create index idx_appointments__tenant_staff_start
  on public.appointments (tenant_id, staff_profile_id, start_at);
