import type { Tx } from '@/lib/domain/tenancy/context';
import { getDirectDb } from './client';

// PRIVILEGED bootstrap path — bypasses RLS by design (direct superuser
// locally / service_role direct hosted): the `tenants` table has no
// INSERT policy, so tenant creation cannot go through withTenant.
// ONLY for tenant creation + invitation-token lookup (plan Ruling 6)
// and the pre-tenant membership lookup by verified user id
// (lib/auth/memberships.ts, P6) — the lint carve-outs name both files.
// Never for tenant-scoped reads/writes — those go through withTenant.
// Lint restricts imports of this module to lib/actions/tenancy.ts;
// keep call sites greppable: `grep -r withPrivileged lib`.
export interface PrivilegedContext {
  db: Tx;
}

export async function withPrivileged<T>(
  fn: (ctx: PrivilegedContext) => Promise<T>,
): Promise<T> {
  return getDirectDb().transaction(async (tx) => fn({ db: tx }));
}
