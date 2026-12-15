-- 0006 · staff_services delete policy (Phase 3, T-C fix)
--
-- setStaffServices replaces a member's service assignments wholesale
-- (delete-all + insert set), which the generator's default
-- no-delete stance in 0005 blocks. Delete is granted at exactly the
-- same capability as insert/update ('service:write' per the 0005
-- generator call), so replace semantics add no new privilege.

grant delete on public.staff_services to authenticated;

create policy staff_services_delete on public.staff_services
  for delete to authenticated
  using ( private.authz_can(tenant_id, 'service:write') );
