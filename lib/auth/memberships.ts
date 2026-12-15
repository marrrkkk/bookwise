import { sql } from 'drizzle-orm';
import type { Role } from '@/lib/domain/tenancy/permissions';
import { withPrivileged } from '@/lib/db/privileged';
import type { Membership } from './tenant-resolution';

// Active, joined memberships on live tenants for a user, oldest first
// (members[0] is the default tenant in resolveActiveTenant; created_at
// then id makes that order deterministic). Privileged by necessity: session
// resolution runs BEFORE any tenant is known, so withTenant (which
// requires a tenantId) cannot serve it, and the app role's RLS helpers
// need a tenant GUC that does not exist yet. This is a user-scoped read
// of the caller's own rows only — user_id is the verified auth user id
// from getUser(), never client input. Added to the Ruling 6 privileged
// uses; the eslint carve-out names this file exactly.
export async function listMembershipsForUser(
  userId: string,
): Promise<Membership[]> {
  return withPrivileged(async ({ db }) => {
    const rows = (await db.execute(sql`
      select
        m.tenant_id::text as tenant_id,
        m.id::text as member_id,
        m.role::text as role
      from public.members m
      join public.tenants t on t.id = m.tenant_id
      where m.user_id = ${userId}
        and m.deactivated_at is null
        and m.joined_at is not null
        and t.deleted_at is null
      order by m.created_at asc, m.id asc
    `)) as unknown as Array<{
      tenant_id: string;
      member_id: string;
      role: Role;
    }>;
    return rows.map((row) => ({
      tenantId: row.tenant_id,
      memberId: row.member_id,
      role: row.role,
    }));
  });
}
