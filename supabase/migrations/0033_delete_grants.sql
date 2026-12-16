-- =============================================================================
-- Bookwise · 0033 delete grants for client_notes + form_fields (Phase 7)
--
-- apply_tenant_rls grants DELETE only when p_delete_allowed=true (0003);
-- 0030/0031 omitted it where domain code deletes rows (client_notes via
-- deleteClientNote, form_fields via saveFormFields replace-set). Policies
-- below mirror the generator's delete shape verbatim (authz_can on the
-- table's write capability).
-- =============================================================================

grant delete on table public.client_notes to authenticated;
create policy client_notes_delete on public.client_notes
  for delete to authenticated
  using ( private.authz_can(tenant_id, 'client:write') );

grant delete on table public.form_fields to authenticated;
create policy form_fields_delete on public.form_fields
  for delete to authenticated
  using ( private.authz_can(tenant_id, 'service:write') );
