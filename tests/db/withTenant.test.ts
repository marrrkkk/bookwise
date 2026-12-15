// Prerequisite: run `npm run db:reset` first (migrations applied,
// time_zones seeded by 0022 — 'UTC' below must exist there; db-init.sh
// must have created bookwise_app + granted it `authenticated`).
//
// Covers the withTenant legs: GUC contract (03 §1.2), cross-tenant
// isolation (rls-04 helper leg), cross-tenant write denial (rls-05
// helper leg), rollback on throw, the privileged bootstrap path, and
// the app pool connecting as bookwise_app. Setup/teardown run over a
// superuser connection (DIRECT-preferred), which bypasses RLS — the
// RLS assertions themselves run inside withTenant's app-pool
// transaction (bookwise_app + SET LOCAL ROLE authenticated).
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

const tenantIds: string[] = [];
let userAId = '';
let userBId = '';
let tenantAId = '';
let tenantBId = '';
let memberAId = '';
let locationAId = '';
let locationBId = '';

function testSlug(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function insertTenant(slug: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${slug}, 'WithTenant Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(row.id);
  return row.id;
}

async function insertOwner(tenantId: string, userId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`wt-${randomUUID().slice(0, 8)}@example.test`}, 'Wt Owner', 'owner')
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

function ctxA() {
  return {
    tenantId: tenantAId,
    memberId: memberAId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: userAId,
  };
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last
// active owner — so a tenant WITH members can only be removed with
// that trigger momentarily disabled. Cleanup only: no assertion runs
// under it, and it is always re-enabled in the finally. (Pattern:
// tests/db/schema-phase1.test.ts.)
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
    values (${userAId}, ${`wt-a-${randomUUID().slice(0, 8)}@example.test`}),
           (${userBId}, ${`wt-b-${randomUUID().slice(0, 8)}@example.test`})
  `;
  tenantAId = await insertTenant(testSlug('wt-a'));
  tenantBId = await insertTenant(testSlug('wt-b'));
  memberAId = await insertOwner(tenantAId, userAId);
  await insertOwner(tenantBId, userBId);
  locationAId = await insertLocation(tenantAId, 'Wt A Main');
  locationBId = await insertLocation(tenantBId, 'Wt B Main');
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

describe('withTenant', () => {
  it('sets GUCs and current_user=authenticated from ctx inside the tx', async () => {
    await withTenant(ctxA(), async (ctx) => {
      const rows = (await ctx.db.execute(sql`
        select
          current_setting('app.tenant_id') as tenant_id,
          current_setting('app.member_id') as member_id,
          current_setting('app.role') as role,
          current_setting('app.actor_type') as actor_type,
          current_setting('app.user_id') as user_id,
          current_user::text as current_user
      `)) as unknown as Array<Record<string, string>>;
      expect(rows[0]?.tenant_id).toBe(tenantAId);
      expect(rows[0]?.member_id).toBe(memberAId);
      expect(rows[0]?.role).toBe('owner');
      expect(rows[0]?.actor_type).toBe('member');
      expect(rows[0]?.user_id).toBe(userAId);
      expect(rows[0]?.current_user).toBe('authenticated');
    });
  });

  it('ctx A selects only tenant A locations (rls-04 leg)', async () => {
    const ids = await withTenant(ctxA(), async (ctx) => {
      const rows = (await ctx.db.execute(sql`
        select id::text as id from public.locations order by id
      `)) as unknown as Array<{ id: string }>;
      return rows.map((row) => row.id);
    });
    expect(ids).toContain(locationAId);
    expect(ids).not.toContain(locationBId);
  });

  it('ctx A inserting a location for tenant B is denied by RLS (42501)', async () => {
    let caught: { code?: string; message: string } | undefined;
    try {
      await withTenant(ctxA(), async (ctx) => {
        await ctx.db.execute(sql`
          insert into public.locations (tenant_id, name, timezone)
          values (${tenantBId}, 'Wt Intruder', 'UTC')
        `);
      });
    } catch (error) {
      let pg: { code?: string; message?: string } = error as never;
      for (let hop = 0; hop < 3 && !pg.code; hop += 1) {
        const next = (pg as { cause?: unknown }).cause as
          | { code?: string; message?: string }
          | undefined;
        if (!next) break;
        pg = next;
      }
      // drizzle wraps PG errors in .cause; the PG error carries code 42501.
      caught = { code: pg.code, message: pg.message ?? String(error) };
    }
    expect(caught?.code).toBe('42501');
    expect(caught?.message).toContain('row-level security');
    const rows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.locations
      where tenant_id = ${tenantBId} and name = 'Wt Intruder'
    `;
    expect(rows[0]?.n).toBe(0);
  });

  it('throwing inside fn rolls back the insert', async () => {
    await expect(
      withTenant(ctxA(), async (ctx) => {
        await ctx.db.execute(sql`
          insert into public.locations (tenant_id, name, timezone)
          values (${tenantAId}, 'Wt Rollback Probe', 'UTC')
        `);
        throw new Error('probe rollback');
      }),
    ).rejects.toThrow('probe rollback');
    const rows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.locations
      where name = 'Wt Rollback Probe'
    `;
    expect(rows[0]?.n).toBe(0);
  });

  it('withPrivileged inserts a tenant on the direct pool (bootstrap leg)', async () => {
    const slug = testSlug('wt-priv');
    const id = await withPrivileged(async (ctx) => {
      const rows = (await ctx.db.execute(sql`
        insert into public.tenants (slug, name, timezone, currency)
        values (${slug}, 'Wt Privileged', 'UTC', 'USD')
        returning id::text as id
      `)) as unknown as Array<{ id: string }>;
      return rows[0]?.id ?? '';
    });
    expect(id).toBeTruthy();
    tenantIds.push(id);
    const [row] = await sqlDirect<{ slug: string }[]>`
      select slug::text as slug from public.tenants where id = ${id}
    `;
    expect(row?.slug).toBe(slug);
  });

  it('getDb() pool connects as bookwise_app (pre-set-role)', async () => {
    const rows = (await getDb().execute(sql`
      select
        session_user::text as session_user,
        current_user::text as current_user
    `)) as unknown as Array<Record<string, string>>;
    expect(rows[0]?.session_user).toBe('bookwise_app');
    expect(rows[0]?.current_user).toBe('bookwise_app');
  });

  it('rejects a non-UUID tenantId before touching the database', async () => {
    await expect(
      withTenant(
        { tenantId: 'not-a-uuid', actorType: 'member' },
        async () => null,
      ),
    ).rejects.toThrow('withTenant: invalid tenantId');
  });
});
