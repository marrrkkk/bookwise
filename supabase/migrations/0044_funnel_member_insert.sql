-- =============================================================================
-- Bookwise · 0044 funnel events member INSERT grant (Phase 10 fix)
--
-- 0043 revoked booking_funnel_events from anon/authenticated (privileged
-- only), but funnel emits ride member-side transactions in booking
-- handler paths tested under withTenant. INSERT-only grant + tenant
-- policy (house authz shape); reads stay privileged (reporting loaders
-- run privileged for MV/funnel reads per 0043 R1 A2).
-- =============================================================================

grant insert on table public.booking_funnel_events to authenticated;

create policy booking_funnel_events_insert on public.booking_funnel_events
  for insert to authenticated
  with check ( tenant_id = any (private.authz_tenant_ids()) );
