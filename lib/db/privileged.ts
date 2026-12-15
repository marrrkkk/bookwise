import type { Tx } from '@/lib/domain/tenancy/context';
import { getDirectDb } from './client';

// PRIVILEGED bootstrap path — bypasses RLS by design (direct superuser
// locally / service_role direct hosted): the `tenants` table has no
// INSERT policy, so tenant creation cannot go through withTenant.
// ONLY for tenant creation + invitation-token lookup/acceptance
// (plan Ruling 6; lib/actions/tenancy.ts + lib/actions/auth.ts), the
// self-profile update (auth.ts: fields allow-listed by strict zod,
// id+tenant pinned — the members UPDATE policy requires team:write,
// so staff self-service has no withTenant path; Phase 3 policy
// revisit), and the pre-tenant membership lookup by verified user id
// (lib/auth/memberships.ts, P6) — the lint carve-outs name all three
// files. Never for tenant-scoped reads/writes — those go through
// withTenant. Keep call sites greppable: `grep -r withPrivileged lib`.
export interface PrivilegedContext {
  db: Tx;
}

export async function withPrivileged<T>(
  fn: (ctx: PrivilegedContext) => Promise<T>,
): Promise<T> {
  return getDirectDb().transaction(async (tx) => fn({ db: tx }));
}
