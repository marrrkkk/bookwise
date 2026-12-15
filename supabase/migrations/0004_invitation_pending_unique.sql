-- =============================================================================
-- Bookwise · 0004 pending-invitation uniqueness
--
-- At most one PENDING (accepted_at is null) invitation may exist per
-- (tenant_id, email). inviteMember() relies on this for its
-- INSERT ... ON CONFLICT resend semantics: concurrent invites for the
-- same email serialize on this index instead of creating rival rows
-- with different live tokens. Accepted invitations are exempt (an
-- email may be re-invited after a previous acceptance, e.g. after
-- deactivation).
--
-- Precondition: a database with duplicate pending rows for one
-- (tenant, email) cannot build this index — db:reset rebuilds from
-- zero, so dev/proof databases are unaffected.
-- =============================================================================

create unique index uq_invitations__pending_email
  on public.invitations (tenant_id, email)
  where accepted_at is null;
