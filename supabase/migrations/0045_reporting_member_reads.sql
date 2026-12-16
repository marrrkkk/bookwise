-- =============================================================================
-- Bookwise · 0045 reporting member reads (Phase 10 fix)
--
-- 0043 revoked MVs/funnel/client_stats from authenticated (privileged-
-- only design), but insights loaders run member transactions gated by
-- the insights capability at the handler layer. Grant SELECT with
-- tenant-pinned policies (same authz shape as other tenant tables);
-- writes stay privileged (refresh job / funnel emit paths unchanged).
-- client_stats is security_invoker=true, so underlying table RLS
-- applies on top of this grant.
-- =============================================================================

grant select on table public.booking_funnel_events to authenticated;
create policy booking_funnel_events_select on public.booking_funnel_events
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

-- mv_visits_daily / mv_occupancy_daily stay privileged-only (no grants):
-- materialized views do not support policies (42809), so a grant would
-- expose every tenant's rows. Long-range series loaders read them via
-- the privileged executor (threaded runPrivileged), per 0043 design.

grant select on table public.client_stats to authenticated;
