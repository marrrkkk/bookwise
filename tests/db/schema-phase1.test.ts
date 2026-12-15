// Prerequisite: run `npm run db:reset` first (migrations 0002/0003/0022
// applied, time_zones seeded by 0022 — 'UTC' and 'Europe/London' below
// must exist there). Schema/constraint/trigger-level tests only, over a
// superuser connection (which bypasses RLS): the RLS behaviour suite
// (rls-01…14) is Task P9, tests/db/rls.test.ts.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';

const DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sql = postgres(DATABASE_URL);

afterAll(async () => {
  await sql.end();
});

function testSlug(): string {
  return `schema-p1-${randomUUID().slice(0, 8)}`;
}

async function makeTenant(): Promise<{ id: string; slug: string }> {
  const slug = testSlug();
  const [row] = await sql<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${slug}, 'Schema P1 Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  return { id: row.id, slug };
}

async function makeMember(
  tenantId: string,
  role: string,
  userId: string | null = randomUUID(),
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`m-${randomUUID().slice(0, 8)}@example.test`}, 'Test Member', ${role})
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds.
async function captureError(
  run: () => PromiseLike<unknown>,
): Promise<{ code?: string; message: string }> {
  try {
    await run();
  } catch (error) {
    const err = error as { code?: string; message?: string };
    return { code: err.code, message: err.message ?? String(error) };
  }
  throw new Error('expected the statement to fail, but it succeeded');
}

async function deleteTenant(id: string): Promise<void> {
  await sql`delete from public.tenants where id = ${id}`;
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last active
// owner — so a tenant WITH members can only be removed with that trigger
// momentarily disabled. Cleanup only: no assertion runs under it, and it
// is always re-enabled in the finally.
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sql`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await deleteTenant(id);
  } finally {
    await sql`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

describe('tenants reference data', () => {
  it('rejects a tenant whose timezone is not in time_zones (FK)', async () => {
    const slug = testSlug();
    const error = await captureError(
      () =>
        sql`
          insert into public.tenants (slug, name, timezone, currency)
          values (${slug}, 'Bogus Zone', 'Bogus/Zone', 'USD')
        `,
    );
    expect(error.code).toBe('23503');
  });

  it('duplicate slug fails; the same slug inserts after soft-delete', async () => {
    const { id, slug } = await makeTenant();
    try {
      const duplicate = await captureError(
        () =>
          sql`
            insert into public.tenants (slug, name, timezone, currency)
            values (${slug}, 'Duplicate', 'UTC', 'USD')
          `,
      );
      expect(duplicate.code).toBe('23505');

      await sql`
        update public.tenants set deleted_at = now() where id = ${id}
      `;
      const [again] = await sql<{ id: string }[]>`
        insert into public.tenants (slug, name, timezone, currency)
        values (${slug}, 'Reused Slug', 'UTC', 'USD')
        returning id
      `;
      expect(again?.id).toBeTruthy();
    } finally {
      await sql`delete from public.tenants where slug = ${slug}`;
    }
  });
});

describe('locations cascade', () => {
  it('deleting a tenant cascades to its locations', async () => {
    const tenant = await makeTenant();
    try {
      await sql`
        insert into public.locations (tenant_id, name, timezone)
        values (${tenant.id}, 'Main', 'UTC')
      `;
      const before = await sql<{ n: number }[]>`
        select count(*)::int as n from public.locations where tenant_id = ${tenant.id}
      `;
      expect(before[0]?.n).toBe(1);

      await deleteTenant(tenant.id);

      const after = await sql<{ n: number }[]>`
        select count(*)::int as n from public.locations where tenant_id = ${tenant.id}
      `;
      expect(after[0]?.n).toBe(0);
    } finally {
      await deleteTenant(tenant.id);
    }
  });
});

describe('members constraints', () => {
  it('owner without a user_id violates ck_members__owner_has_user', async () => {
    const tenant = await makeTenant();
    try {
      const error = await captureError(() =>
        makeMember(tenant.id, 'owner', null),
      );
      expect(error.code).toBe('23514');
    } finally {
      await deleteTenant(tenant.id);
    }
  });
});

describe('staff_profiles', () => {
  it('a second profile for the same member violates the unique index', async () => {
    const tenant = await makeTenant();
    try {
      const memberId = await makeMember(tenant.id, 'owner');
      await sql`
        insert into public.staff_profiles (tenant_id, member_id)
        values (${tenant.id}, ${memberId})
      `;
      const error = await captureError(
        () =>
          sql`
            insert into public.staff_profiles (tenant_id, member_id)
            values (${tenant.id}, ${memberId})
          `,
      );
      expect(error.code).toBe('23505');
    } finally {
      await deleteTenantWithMembers(tenant.id);
    }
  });
});

describe('invitations', () => {
  it('a duplicate token_hash violates the unique index', async () => {
    const tenant = await makeTenant();
    try {
      const tokenHash = `tok-${randomUUID()}`;
      await sql`
        insert into public.invitations (tenant_id, email, role, token_hash, expires_at)
        values (${tenant.id}, 'invite@example.test', 'staff', ${tokenHash}, now() + interval '7 days')
      `;
      const error = await captureError(
        () =>
          sql`
            insert into public.invitations (tenant_id, email, role, token_hash, expires_at)
            values (${tenant.id}, 'other@example.test', 'manager', ${tokenHash}, now() + interval '7 days')
          `,
      );
      expect(error.code).toBe('23505');
    } finally {
      await deleteTenant(tenant.id);
    }
  });
});

describe('triggers', () => {
  it('tg_touch_updated_at bumps tenants.updated_at on update', async () => {
    const tenant = await makeTenant();
    try {
      const [before] = await sql<{ updated_at: Date }[]>`
        select updated_at from public.tenants where id = ${tenant.id}
      `;
      await new Promise((resolve) => setTimeout(resolve, 20));
      await sql`
        update public.tenants set name = 'Renamed' where id = ${tenant.id}
      `;
      const [after] = await sql<{ updated_at: Date }[]>`
        select updated_at from public.tenants where id = ${tenant.id}
      `;
      expect(before).toBeTruthy();
      expect(after).toBeTruthy();
      if (before && after) {
        expect(new Date(after.updated_at).getTime()).toBeGreaterThan(
          new Date(before.updated_at).getTime(),
        );
      }
    } finally {
      await deleteTenant(tenant.id);
    }
  });

  it('ensure_owner: demoting the sole owner raises', async () => {
    const tenant = await makeTenant();
    try {
      const ownerId = await makeMember(tenant.id, 'owner');
      const error = await captureError(
        () =>
          sql`
            update public.members set role = 'manager' where id = ${ownerId}
          `,
      );
      expect(error.message).toContain('at least one active owner');
    } finally {
      await deleteTenantWithMembers(tenant.id);
    }
  });

  it('ensure_owner: demoting one of two owners succeeds', async () => {
    const tenant = await makeTenant();
    try {
      const first = await makeMember(tenant.id, 'owner');
      await makeMember(tenant.id, 'owner');
      await sql`
        update public.members set role = 'manager' where id = ${first}
      `;
      const [row] = await sql<{ role: string }[]>`
        select role from public.members where id = ${first}
      `;
      expect(row?.role).toBe('manager');
    } finally {
      await deleteTenantWithMembers(tenant.id);
    }
  });

  it('ensure_owner: deleting the sole owner raises', async () => {
    const tenant = await makeTenant();
    try {
      const ownerId = await makeMember(tenant.id, 'owner');
      const error = await captureError(
        () => sql`delete from public.members where id = ${ownerId}`,
      );
      expect(error.message).toContain('at least one active owner');
    } finally {
      await deleteTenantWithMembers(tenant.id);
    }
  });

  it('tenants timezone update succeeds before appointments exist', async () => {
    // tg_tenants_immutable_time is defined in 0002 but NOT attached until
    // the appointments/visits migration creates its referenced tables
    // (plan Ruling 3), and no appointments exist yet — so a timezone
    // change must succeed now. Once attached, this same update on a
    // tenant WITH an appointment must raise (asserted in that phase).
    const tenant = await makeTenant();
    try {
      await sql`
        update public.tenants set timezone = 'Europe/London' where id = ${tenant.id}
      `;
      const [row] = await sql<{ timezone: string }[]>`
        select timezone from public.tenants where id = ${tenant.id}
      `;
      expect(row?.timezone).toBe('Europe/London');
    } finally {
      await deleteTenant(tenant.id);
    }
  });
});
