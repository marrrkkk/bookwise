// Prerequisite: run `npm run db:reset` first (migrations 0002/0003/0004
// applied, time_zones seeded by 0022 — 'UTC' below must exist there;
// scripts/db-init.sh must have created the auth shim + bookwise_app).
//
// Generated-style RLS suite (08-quality/02-test-matrix.md rls-01…14) over
// the tenant tables existing in Phase 1. Each later phase appends its
// tables to TENANT_TABLES and the generated legs (rls-04/06/11) extend
// automatically (plan Ruling 5); legs bound to tables that do not exist
// yet are the describe.todo blocks at the bottom, with their phase.
//
// Seeding/cleanup run over a superuser direct connection, which bypasses
// RLS (mirrors tests/db/withTenant.test.ts). Policy assertions run as
// the RLS subject: asUser() mirrors withTenant — app pool (bookwise_app)
// transaction, SET LOCAL ROLE authenticated, and the app.user_id GUC
// that the local auth.uid() shim reads (hosted auth.uid() reads the JWT
// instead). The anon leg (rls-06) must use the superuser connection:
// bookwise_app is a member of `authenticated` only, so only a superuser
// transaction may SET ROLE anon (and then runs with anon privileges).
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, getDirectDb } from '../../lib/db/client';
import type { Tx } from '../../lib/domain/tenancy/context';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

// `tenantColumn` is the column the tenant policies filter on (`id` for
// tenants itself). Table/column names only ever come from this closed
// list, which is what makes inlining them via sql.raw safe.
const TENANT_TABLES = [
  { name: 'tenants', tenantColumn: 'id' },
  { name: 'locations', tenantColumn: 'tenant_id' },
  { name: 'members', tenantColumn: 'tenant_id' },
  { name: 'staff_profiles', tenantColumn: 'tenant_id' },
  { name: 'invitations', tenantColumn: 'tenant_id' },
] as const;

type TenantTableName = (typeof TENANT_TABLES)[number]['name'];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const tenantIds: string[] = [];
const seeded: Partial<Record<TenantTableName, { a: string; b: string }>> = {};
let userAId = '';
let userBId = '';
let tenantAId = '';
let tenantBId = '';

function testSlug(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function insertTenant(slug: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${slug}, 'Rls Test', 'UTC', 'USD')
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
  userId: string,
  label: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`rls-${label.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`}, 'Rls Owner', 'owner')
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

async function insertLocation(tenantId: string, name: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenantId}, ${name}, 'UTC')
    returning id
  `;
  if (!row) {
    throw new Error('location insert returned no row');
  }
  return row.id;
}

async function insertStaffProfile(
  tenantId: string,
  memberId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id)
    values (${tenantId}, ${memberId})
    returning id
  `;
  if (!row) {
    throw new Error('staff profile insert returned no row');
  }
  return row.id;
}

async function insertInvitation(
  tenantId: string,
  invitedBy: string,
  label: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
    values (${tenantId}, ${`rls-invite-${label.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`}, 'staff', ${`rls-${randomUUID()}`}, ${invitedBy}, now() + interval '7 days')
    returning id
  `;
  if (!row) {
    throw new Error('invitation insert returned no row');
  }
  return row.id;
}

// Runs `fn` in one app-pool transaction as `authenticated` for the
// given user, exactly as withTenant does (validated-literal GUC: SET
// LOCAL cannot take bind parameters — same injection boundary).
async function asUser<T>(
  userId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(userId)) {
    throw new Error('asUser: invalid userId');
  }
  return getDb().transaction(async (tx) => {
    await tx.execute(sql.raw('set local role authenticated'));
    await tx.execute(sql.raw(`set local app.user_id = '${userId}'`));
    return fn(tx);
  });
}

// Drizzle wraps PG errors in .cause; postgres-js errors carry the code
// directly. Unwrap the cause chain (as in withTenant.test.ts) either way.
function pgError(error: unknown): { code?: string; message: string } {
  let pg: { code?: string; message?: string } = error as never;
  for (let hop = 0; hop < 5 && !pg.code; hop += 1) {
    const next = (pg as { cause?: unknown }).cause as
      { code?: string; message?: string } | undefined;
    if (!next) break;
    pg = next;
  }
  return { code: pg.code, message: pg.message ?? String(error) };
}

async function tryCrossTenantLocationInsert(): Promise<{
  code?: string;
  message: string;
}> {
  const name = `Rls Intruder ${randomUUID().slice(0, 8)}`;
  try {
    await asUser(userAId, async (tx) => {
      await tx.execute(sql`
        insert into public.locations (tenant_id, name, timezone)
        values (${tenantBId}, ${name}, 'UTC')
      `);
    });
  } catch (error) {
    return pgError(error);
  }
  throw new Error('cross-tenant insert unexpectedly succeeded');
}

function seededIds(table: TenantTableName): { a: string; b: string } {
  const ids = seeded[table];
  if (!ids) {
    throw new Error(`no seeded rows recorded for ${table}`);
  }
  return ids;
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last
// active owner — so a tenant WITH members can only be removed with
// that trigger momentarily disabled. Cleanup only: no assertion runs
// under it, and it is always re-enabled in the finally. (Pattern:
// tests/db/schema-phase1.test.ts, tests/db/withTenant.test.ts.)
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

beforeAll(async () => {
  userAId = randomUUID();
  userBId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${userAId}, ${`rls-a-${randomUUID().slice(0, 8)}@example.test`}),
           (${userBId}, ${`rls-b-${randomUUID().slice(0, 8)}@example.test`})
  `;
  tenantAId = await insertTenant(testSlug('rls-a'));
  tenantBId = await insertTenant(testSlug('rls-b'));
  const memberAId = await insertMember(tenantAId, userAId, 'A');
  const memberBId = await insertMember(tenantBId, userBId, 'B');
  seeded.tenants = { a: tenantAId, b: tenantBId };
  seeded.members = { a: memberAId, b: memberBId };
  seeded.locations = {
    a: await insertLocation(tenantAId, 'Rls A Main'),
    b: await insertLocation(tenantBId, 'Rls B Main'),
  };
  seeded.staff_profiles = {
    a: await insertStaffProfile(tenantAId, memberAId),
    b: await insertStaffProfile(tenantBId, memberBId),
  };
  seeded.invitations = {
    a: await insertInvitation(tenantAId, memberAId, 'A'),
    b: await insertInvitation(tenantBId, memberBId, 'B'),
  };
});

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    if (userAId && userBId) {
      await sqlDirect`
        delete from auth.users where id in (${userAId}, ${userBId})
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
    await getDirectDb().$client.end();
  }
});

describe('rls generated suite (Phase 1 tenant tables)', () => {
  it('rls-01: every public table (relkind r/p) has relrowsecurity=true', async () => {
    const rows = await sqlDirect<
      { relname: string; relrowsecurity: boolean }[]
    >`
      select c.relname, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname
    `;
    expect(rows.length).toBeGreaterThan(0);
    const names = rows.map((row) => row.relname);
    for (const table of TENANT_TABLES) {
      expect(names).toContain(table.name);
    }
    expect(rows.filter((row) => !row.relrowsecurity)).toEqual([]);
  });

  it('rls-02: every pg_policies row has a non-empty roles array', async () => {
    const rows = await sqlDirect<
      { tablename: string; policyname: string; roles: string[] }[]
    >`
      select tablename, policyname, roles from pg_policies
      order by schemaname, tablename, policyname
    `;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(
        Array.isArray(row.roles) && row.roles.length > 0,
        `${row.tablename}.${row.policyname} has no role`,
      ).toBe(true);
    }
  });

  it('rls-03: no policy qual/with_check contains auth.uid() is null', async () => {
    const rows = await sqlDirect<
      {
        tablename: string;
        policyname: string;
        qual: string;
        with_check: string;
      }[]
    >`
      select tablename, policyname,
             coalesce(qual, '') as qual,
             coalesce(with_check, '') as with_check
      from pg_policies
    `;
    const offenders = rows.filter((row) =>
      `${row.qual} ${row.with_check}`
        .toLowerCase()
        .includes('auth.uid() is null'),
    );
    expect(offenders).toEqual([]);
  });

  it('rls-04: tenant A user reads only tenant A rows on every tenant table', async () => {
    for (const table of TENANT_TABLES) {
      const ids = seededIds(table.name);
      const rows = await asUser(userAId, async (tx) => {
        return (await tx.execute(sql`
          select id::text as id,
                 ${sql.raw(table.tenantColumn)}::text as tenant_key
          from public.${sql.raw(table.name)}
        `)) as unknown as Array<{ id: string; tenant_key: string }>;
      });
      expect(
        rows.length,
        `${table.name}: expected rows for tenant A`,
      ).toBeGreaterThan(0);
      const rowIds = rows.map((row) => row.id);
      expect(rowIds, `${table.name}: missing own seeded row`).toContain(ids.a);
      expect(rowIds, `${table.name}: leaked tenant B row`).not.toContain(ids.b);
      for (const row of rows) {
        expect(row.tenant_key, `${table.name} row ${row.id}`).toBe(tenantAId);
      }
    }
  });

  it('rls-05: tenant A cannot insert a location for tenant B (42501)', async () => {
    const denied = await tryCrossTenantLocationInsert();
    expect(denied.code).toBe('42501');
    expect(denied.message).toContain('row-level security');
  });

  it('rls-06: anon cannot select from any tenant table (42501)', async () => {
    // A full-row select: staff_profiles carries the narrow anon column
    // grant + public policy (the rls-07 public leg, Phase 11), so
    // `select *` is what must be denied here on every table.
    for (const table of TENANT_TABLES) {
      let caught: { code?: string; message: string } | undefined;
      try {
        await sqlDirect.begin(async (tx) => {
          await tx.unsafe('set local role anon');
          await tx.unsafe(`select * from public.${table.name}`);
        });
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code, `${table.name}: anon select was not denied`).toBe(
        '42501',
      );
    }
  });

  it('rls-11: denied insert raises 42501; denied select (foreign row id) returns zero rows', async () => {
    const denied = await tryCrossTenantLocationInsert();
    expect(denied.code).toBe('42501');

    for (const table of TENANT_TABLES) {
      const ids = seededIds(table.name);
      const rows = await asUser(userAId, async (tx) => {
        return (await tx.execute(sql`
          select id::text as id
          from public.${sql.raw(table.name)}
          where id = ${ids.b}
        `)) as unknown as Array<{ id: string }>;
      });
      expect(
        rows.length,
        `${table.name}: foreign row visible to tenant A`,
      ).toBe(0);
    }
  });

  it('rls-12: allowed insert for own tenant returns id via RETURNING', async () => {
    const name = `Rls Allowed ${randomUUID().slice(0, 8)}`;
    const rows = await asUser(userAId, async (tx) => {
      return (await tx.execute(sql`
        insert into public.locations (tenant_id, name, timezone)
        values (${tenantAId}, ${name}, 'UTC')
        returning id::text as id
      `)) as unknown as Array<{ id: string }>;
    });
    const id = rows[0]?.id ?? '';
    expect(id).toMatch(UUID_RE);
    // The RETURNING row committed: visible to the superuser afterwards
    // (and cascades away with tenant A in cleanup).
    const found = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.locations where id = ${id}
    `;
    expect(found[0]?.n).toBe(1);
  });
});

// Deferred legs (plan Ruling 5): bound to tables that do not exist in
// Phase 1. Naming the activating phase keeps them visible, not silent;
// each phase replaces its todo with generated legs over its tables.
describe.todo(
  'rls-07: anon reads public views and published reviews only (Phase 11)',
  () => {
    it.todo(
      'rls-07: public-view legs activate with the public views (Phase 11)',
    );
  },
);

describe.todo(
  'rls-08: staff member reads only their own appointments (Phase 5)',
  () => {
    it.todo(
      'rls-08: staff-own appointment legs activate with appointments (Phase 5)',
    );
  },
);

describe.todo(
  'rls-09: staff member reads only clients they have served (Phase 7)',
  () => {
    it.todo('rls-09: served-client legs activate with clients (Phase 7)');
  },
);

describe.todo(
  'rls-10: client account reads only its own appointments (Phase 7)',
  () => {
    it.todo(
      'rls-10: client-account legs activate with client accounts (Phase 7)',
    );
  },
);

describe.todo('rls-13/rls-14: impersonation sessions (Phase 12)', () => {
  it.todo(
    'rls-13: live impersonation reads only its tenant, writes only with a reason (Phase 12)',
  );
  it.todo('rls-14: expired impersonation reads nothing (Phase 12)');
});
