import type { Tx } from '@/lib/domain/tenancy/context';
import { getDirectDb } from './client';

// PRIVILEGED bootstrap path — bypasses RLS by design (direct superuser
// locally / service_role direct hosted). Sanctioned uses ONLY —
// the complete list; do not widen it without a reviewer ruling, a
// lint carve-out change, and an update to this comment in the same
// commit:
//   1. Tenant creation (tenants has no INSERT policy): handler core
//      in lib/actions/handlers.ts behind lib/actions/tenancy.ts.
//   2. Invitation-token lookup + acceptance: handler core in
//      lib/actions/handlers.ts behind lib/actions/auth.ts (the
//      invitee has no tenant session yet).
//   3. Membership resolution for session, by verified user id, before
//      any tenant is known: lib/auth/memberships.ts (P6).
//   4. Self-profile update: fields allow-listed by strict zod,
//      member id + tenant pinned — the members UPDATE policy
//      requires team:write, so staff self-service has no withTenant
//      path (handler core behind lib/actions/auth.ts; Phase 3
//      policy revisit).
// Never for tenant-scoped reads/writes — those go through withTenant.
// Keep call sites greppable: `grep -r withPrivileged lib`.
export interface PrivilegedContext {
  db: Tx;
}

export async function withPrivileged<T>(
  fn: (ctx: PrivilegedContext) => Promise<T>,
): Promise<T> {
  return getDirectDb().transaction(async (tx) => fn({ db: tx }));
}
