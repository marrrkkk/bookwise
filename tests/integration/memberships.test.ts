// Prerequisite: run `npm run db:reset` first (migrations 0002/0003
// applied, time_zones seeded by 0022 — 'UTC' below must exist there;
// db-init.sh must have created the local auth shim).
//
// DB-backed proof for listMembershipsForUser (I4a/M1/M2): only the
// user's ACTIVE (deactivated_at null), JOINED (joined_at not null)
// memberships on LIVE tenants (tenants.deleted_at null) come back,
// ordered created_at asc then id asc. Setup/teardown run over a
// superuser connection (DIRECT-preferred), which bypasses RLS;
// listMembershipsForUser itself reads via withPrivileged.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listMembershipsForUser } from '../../lib/auth/memberships';
import { getDb, getDirectDb } from '../../lib/db/client';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

const tenantIds: string[] = [];
let userId = '';
// Member ids of the two rows expected back (live tenant, joined, active).
let keptMemberA = '';
let keptMemberB = '';
let keptTenantA = '';
let keptTenantB = '';

function testSlug(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function insertTenant(slug: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${slug}, 'Memberships Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(row.id);
  return row.id;
}

async function insertMember(
  tenantId: string,
  role: string,
  opts: {
    joinedAt: string | null;
    deactivatedAt: string | null;
    createdAt: string;
  },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members
      (tenant_id, user_id, email, display_name, role, joined_at, deactivated_at, created_at)
    values (
      ${tenantId}, ${userId},
      ${`ms-${randomUUID().slice(0, 8)}@example.test`},
      'Memberships Probe', ${role},
      ${opts.joinedAt}, ${opts.deactivatedAt}, ${opts.createdAt}
    )
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last
// active owner — so a tenant WITH members can only be removed with
// that trigger momentarily disabled. Cleanup only: no assertion runs
// under it, and it is always re-enabled in the finally. (Pattern:
// tests/db/withTenant.test.ts.)
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

beforeAll(async () => {
  userId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${userId}, ${`ms-${randomUUID().slice(0, 8)}@example.test`})
  `;

  keptTenantA = await insertTenant(testSlug('ms-live-a'));
  keptTenantB = await insertTenant(testSlug('ms-live-b'));
  const deletedTenant = await insertTenant(testSlug('ms-deleted'));

  // Kept rows: live tenant, joined, active. Same created_at on both so
  // the id tiebreak (M1) decides their order.
  keptMemberA = await insertMember(keptTenantA, 'owner', {
    joinedAt: '2026-01-01T00:00:00Z',
    deactivatedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  });
  keptMemberB = await insertMember(keptTenantB, 'staff', {
    joinedAt: '2026-01-02T00:00:00Z',
    deactivatedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  });

  // Excluded: deactivated membership (earlier created_at — would sort
  // first if the filter were missing).
  await insertMember(keptTenantA, 'staff', {
    joinedAt: '2025-12-01T00:00:00Z',
    deactivatedAt: '2026-01-03T00:00:00Z',
    createdAt: '2025-12-01T00:00:00Z',
  });
  // Excluded: soft-deleted tenant.
  await insertMember(deletedTenant, 'owner', {
    joinedAt: '2025-12-15T00:00:00Z',
    deactivatedAt: null,
    createdAt: '2025-12-15T00:00:00Z',
  });
  // Excluded: invited but never joined (joined_at null).
  await insertMember(keptTenantB, 'staff', {
    joinedAt: null,
    deactivatedAt: null,
    createdAt: '2025-12-20T00:00:00Z',
  });

  await sqlDirect`
    update public.tenants set deleted_at = now() where id = ${deletedTenant}
  `;
});

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    if (userId) {
      await sqlDirect`delete from auth.users where id = ${userId}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
    await getDirectDb().$client.end();
  }
});

describe('listMembershipsForUser (DB-backed)', () => {
  it('returns only active joined memberships on live tenants, ordered created_at+id', async () => {
    const memberships = await listMembershipsForUser(userId);

    expect(memberships).toHaveLength(2);
    expect(new Set(memberships.map((m) => m.memberId))).toEqual(
      new Set([keptMemberA, keptMemberB]),
    );

    // Same created_at on both kept rows → id asc decides (M1).
    const expectedOrder = [keptMemberA, keptMemberB].sort();
    expect(memberships.map((m) => m.memberId)).toEqual(expectedOrder);

    const byMemberId = new Map(memberships.map((m) => [m.memberId, m]));
    expect(byMemberId.get(keptMemberA)).toEqual({
      tenantId: keptTenantA,
      memberId: keptMemberA,
      role: 'owner',
    });
    expect(byMemberId.get(keptMemberB)).toEqual({
      tenantId: keptTenantB,
      memberId: keptMemberB,
      role: 'staff',
    });
  });

  it('returns an empty list for a user with no memberships', async () => {
    const strangerId = randomUUID();
    await sqlDirect`
      insert into auth.users (id, email)
      values (${strangerId}, ${`ms-x-${randomUUID().slice(0, 8)}@example.test`})
    `;
    try {
      await expect(listMembershipsForUser(strangerId)).resolves.toEqual([]);
    } finally {
      await sqlDirect`delete from auth.users where id = ${strangerId}`;
    }
  });
});
