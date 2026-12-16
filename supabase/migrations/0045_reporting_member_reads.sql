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

grant select on table public.mv_visits_daily to authenticated;
create policy mv_visits_daily_select on public.mv_visits_daily
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

grant select on table public.mv_occupancy_daily to authenticated;
create policy mv_occupancy_daily_select on public.mv_occupancy_daily
  for select to authenticated
  using ( tenant_id = any (private.authz_tenant_ids()) );

grant select on table public.client_stats to authenticated;
