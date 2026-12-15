// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0005 catalog and 0013 cancellation_policies land
// before 0022, which seeds time_zones: 'UTC' below must exist there;
// scripts/db-init.sh must have created bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which
// bypasses RLS), mirroring tests/db/schema-phase1.test.ts. The RLS
// legs (owner allow / readonly deny / tenant isolation) run inside
// withTenant's app-pool transaction, mirroring
// tests/db/withTenant.test.ts. Policies asserted are exactly those
// 04-rls-policies.sql specifies: catalog writes need service:write
// (owner/manager only), cancellation_policies insert needs
// settings:write (owner/manager only), selects are tenant-wide.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../../lib/db/client';
import { withTenant } from '../../lib/db/withTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

const NEW_TABLES = [
  'service_categories',
  'services',
  'addons',
  'service_addons',
  'resources',
  'service_resources',
  'staff_services',
  'cancellation_policies',
] as const;

let ownerUserId = '';
let readonlyUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

function serviceSlug(): string {
  return `svc-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-cat'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Catalog Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  return row.id;
}

async function makeMember(
  tenantId: string,
  role: string,
  userId: string = randomUUID(),
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`m-${uniqueSuffix()}@example.test`}, 'Test Member', ${role})
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

async function makeLocation(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenantId}, 'Main', 'UTC')
    returning id
  `;
  if (!row) {
    throw new Error('location insert returned no row');
  }
  return row.id;
}

async function makeCategory(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.service_categories (tenant_id, name)
    values (${tenantId}, 'Hair')
    returning id
  `;
  if (!row) {
    throw new Error('category insert returned no row');
  }
  return row.id;
}

async function makeService(
  tenantId: string,
  slug: string = serviceSlug(),
  categoryId: string | null = null,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, category_id, name, slug, duration_minutes)
    values (${tenantId}, ${categoryId}, 'Haircut', ${slug}, 30)
    returning id
  `;
  if (!row) {
    throw new Error('service insert returned no row');
  }
  return row.id;
}

async function makeAddon(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.addons (tenant_id, name)
    values (${tenantId}, 'Extra Towel')
    returning id
  `;
  if (!row) {
    throw new Error('addon insert returned no row');
  }
  return row.id;
}

async function makeResource(
  tenantId: string,
  locationId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.resources (tenant_id, location_id, name)
    values (${tenantId}, ${locationId}, 'Room 1')
    returning id
  `;
  if (!row) {
    throw new Error('resource insert returned no row');
  }
  return row.id;
}

async function makeStaffProfile(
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

async function makePolicy(tenantId: string, version: number): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.cancellation_policies
      (tenant_id, version, late_fee_type, no_show_fee_type, terms_text, terms_hash)
    values (${tenantId}, ${version}, 'none', 'none', 'Test terms', 'test-hash')
    returning id
  `;
  if (!row) {
    throw new Error('policy insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-phase1.test.ts.)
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

// Drizzle wraps PG errors in .cause; unwrap the chain (as in
// withTenant.test.ts / rls.test.ts).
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

async function deleteTenant(id: string): Promise<void> {
  await sqlDirect`delete from public.tenants where id = ${id}`;
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last
// active owner — so a tenant WITH members can only be removed with
// that trigger momentarily disabled. Cleanup only: no assertion runs
// under it, and it is always re-enabled in the finally. Tenants
// without members use plain deleteTenant above. (Pattern:
// schema-phase1.test.ts, withTenant.test.ts.)
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await deleteTenant(id);
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

function ownerCtx(tenantId: string, memberId: string, userId: string) {
  return {
    tenantId,
    memberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId,
  };
}

function readonlyCtx(tenantId: string, memberId: string, userId: string) {
  return {
    tenantId,
    memberId,
    role: 'readonly' as const,
    actorType: 'member' as const,
    userId,
  };
}

beforeAll(async () => {
  ownerUserId = randomUUID();
  readonlyUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`cat-owner-${uniqueSuffix()}@example.test`}),
           (${readonlyUserId}, ${`cat-readonly-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (ownerUserId && readonlyUserId) {
      await sqlDirect`
        delete from auth.users where id in (${ownerUserId}, ${readonlyUserId})
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('catalog schema', () => {
  it('RLS is enabled on every 0005/0013 table', async () => {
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
    for (const table of NEW_TABLES) {
      expect(names, `${table} missing`).toContain(table);
    }
    const disabled = rows.filter(
      (row) =>
        (NEW_TABLES as readonly string[]).includes(row.relname) &&
        !row.relrowsecurity,
    );
    expect(disabled).toEqual([]);
  });

  it('services slug: partial unique per tenant, freed by archiving', async () => {
    const tenantA = await makeTenant();
    const tenantB = await makeTenant();
    try {
      const slug = serviceSlug();
      const first = await makeService(tenantA, slug);

      const duplicate = await captureError(() =>
        makeService(tenantA, slug),
      );
      expect(duplicate.code).toBe('23505');

      // citext: a case variant is the same slug.
      const caseVariant = await captureError(() =>
        makeService(tenantA, slug.toUpperCase()),
      );
      expect(caseVariant.code).toBe('23505');

      // The same slug is free in another tenant.
      const otherTenant = await makeService(tenantB, slug);
      expect(otherTenant).toBeTruthy();

      // Archiving the first row frees the slug in tenant A (the unique
      // index is partial on archived_at is null).
      await sqlDirect`
        update public.services set archived_at = now() where id = ${first}
      `;
      const reused = await makeService(tenantA, slug);
      expect(reused).toBeTruthy();
    } finally {
      await deleteTenant(tenantA);
      await deleteTenant(tenantB);
    }
  });

  it('services deposit check: fixed needs a value, none forbids one', async () => {
    const tenantId = await makeTenant();
    try {
      const fixedWithoutValue = await captureError(
        () =>
          sqlDirect`
            insert into public.services
              (tenant_id, name, slug, duration_minutes, deposit_mode)
            values (${tenantId}, 'Fixed No Value', ${serviceSlug()}, 30, 'fixed')
          `,
      );
      expect(fixedWithoutValue.code).toBe('23514');

      const noneWithValue = await captureError(
        () =>
          sqlDirect`
            insert into public.services
              (tenant_id, name, slug, duration_minutes, deposit_mode, deposit_value_minor)
            values (${tenantId}, 'None With Value', ${serviceSlug()}, 30, 'none', 100)
          `,
      );
      expect(noneWithValue.code).toBe('23514');
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('services capacity checks: class needs >= 2, appointment needs 1', async () => {
    const tenantId = await makeTenant();
    try {
      const classTooSmall = await captureError(
        () =>
          sqlDirect`
            insert into public.services
              (tenant_id, kind, name, slug, duration_minutes, capacity)
            values (${tenantId}, 'class', 'Tiny Class', ${serviceSlug()}, 30, 1)
          `,
      );
      expect(classTooSmall.code).toBe('23514');

      const appointmentTooBig = await captureError(
        () =>
          sqlDirect`
            insert into public.services
              (tenant_id, kind, name, slug, duration_minutes, capacity)
            values (${tenantId}, 'appointment', 'Big Appointment', ${serviceSlug()}, 30, 2)
          `,
      );
      expect(appointmentTooBig.code).toBe('23514');
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('deleting a category sets services.category_id to null', async () => {
    const tenantId = await makeTenant();
    try {
      const categoryId = await makeCategory(tenantId);
      const serviceId = await makeService(tenantId, serviceSlug(), categoryId);

      await sqlDirect`
        delete from public.service_categories where id = ${categoryId}
      `;
      const [row] = await sqlDirect<{ category_id: string | null }[]>`
        select category_id from public.services where id = ${serviceId}
      `;
      expect(row?.category_id).toBeNull();
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('deleting a tenant cascades to catalog and policy rows', async () => {
    const tenantId = await makeTenant();
    try {
      const memberId = await makeMember(tenantId, 'owner');
      const locationId = await makeLocation(tenantId);
      const categoryId = await makeCategory(tenantId);
      const serviceId = await makeService(
        tenantId,
        serviceSlug(),
        categoryId,
      );
      const addonId = await makeAddon(tenantId);
      const resourceId = await makeResource(tenantId, locationId);
      const staffProfileId = await makeStaffProfile(tenantId, memberId);
      await sqlDirect`
        insert into public.service_addons (service_id, addon_id)
        values (${serviceId}, ${addonId})
      `;
      await sqlDirect`
        insert into public.service_resources (service_id, resource_id)
        values (${serviceId}, ${resourceId})
      `;
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffProfileId}, ${serviceId}, ${tenantId})
      `;
      await makePolicy(tenantId, 1);

      const before = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.services where tenant_id = ${tenantId}
      `;
      expect(before[0]?.n).toBe(1);

      await deleteTenantWithMembers(tenantId);

      const counts = await Promise.all([
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.service_categories where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.services where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.addons where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.resources where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.staff_services where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.cancellation_policies where tenant_id = ${tenantId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.service_addons where service_id = ${serviceId}`,
        sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.service_resources where service_id = ${serviceId}`,
      ]);
      for (const [row] of counts) {
        expect(row?.n).toBe(0);
      }
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });

  it('deleting a location cascades to its resources', async () => {
    const tenantId = await makeTenant();
    try {
      const locationId = await makeLocation(tenantId);
      await makeResource(tenantId, locationId);

      await sqlDirect`
        delete from public.locations where id = ${locationId}
      `;
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.resources where tenant_id = ${tenantId}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('service_addons: composite PK rejects a duplicate link; service/addon deletes cascade', async () => {
    const tenantId = await makeTenant();
    try {
      const serviceId = await makeService(tenantId);
      const addonId = await makeAddon(tenantId);
      await sqlDirect`
        insert into public.service_addons (service_id, addon_id)
        values (${serviceId}, ${addonId})
      `;

      const duplicate = await captureError(
        () =>
          sqlDirect`
            insert into public.service_addons (service_id, addon_id)
            values (${serviceId}, ${addonId})
          `,
      );
      expect(duplicate.code).toBe('23505');

      await sqlDirect`delete from public.services where id = ${serviceId}`;
      const [afterService] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.service_addons where addon_id = ${addonId}
      `;
      expect(afterService?.n).toBe(0);

      const service2Id = await makeService(tenantId);
      await sqlDirect`
        insert into public.service_addons (service_id, addon_id)
        values (${service2Id}, ${addonId})
      `;
      await sqlDirect`delete from public.addons where id = ${addonId}`;
      const [afterAddon] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.service_addons where service_id = ${service2Id}
      `;
      expect(afterAddon?.n).toBe(0);
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('staff_services: composite PK rejects a duplicate pair; service delete cascades', async () => {
    const tenantId = await makeTenant();
    try {
      const memberId = await makeMember(tenantId, 'owner');
      const staffProfileId = await makeStaffProfile(tenantId, memberId);
      const serviceId = await makeService(tenantId);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffProfileId}, ${serviceId}, ${tenantId})
      `;

      const duplicate = await captureError(
        () =>
          sqlDirect`
            insert into public.staff_services (staff_profile_id, service_id, tenant_id)
            values (${staffProfileId}, ${serviceId}, ${tenantId})
          `,
      );
      expect(duplicate.code).toBe('23505');

      await sqlDirect`delete from public.services where id = ${serviceId}`;
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n
        from public.staff_services where staff_profile_id = ${staffProfileId}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });

  it('cancellation_policies: version is unique per tenant, free across tenants', async () => {
    const tenantA = await makeTenant();
    const tenantB = await makeTenant();
    try {
      await makePolicy(tenantA, 1);

      const duplicate = await captureError(() => makePolicy(tenantA, 1));
      expect(duplicate.code).toBe('23505');

      const otherTenant = await makePolicy(tenantB, 1);
      expect(otherTenant).toBeTruthy();
    } finally {
      await deleteTenant(tenantA);
      await deleteTenant(tenantB);
    }
  });

  it('cancellation_policies late-fee check: percent requires bps', async () => {
    const tenantId = await makeTenant();
    try {
      const error = await captureError(
        () =>
          sqlDirect`
            insert into public.cancellation_policies
              (tenant_id, version, late_fee_type, late_fee_value_bps,
               no_show_fee_type, terms_text, terms_hash)
            values (${tenantId}, 9, 'percent', null, 'none', 'Terms', 'hash')
          `,
      );
      expect(error.code).toBe('23514');
    } finally {
      await deleteTenant(tenantId);
    }
  });

  it('tg_touch_updated_at bumps services.updated_at on update', async () => {
    const tenantId = await makeTenant();
    try {
      const serviceId = await makeService(tenantId);
      const [before] = await sqlDirect<{ updated_at: Date }[]>`
        select updated_at from public.services where id = ${serviceId}
      `;
      await new Promise((resolve) => setTimeout(resolve, 20));
      await sqlDirect`
        update public.services set name = 'Renamed' where id = ${serviceId}
      `;
      const [after] = await sqlDirect<{ updated_at: Date }[]>`
        select updated_at from public.services where id = ${serviceId}
      `;
      expect(before).toBeTruthy();
      expect(after).toBeTruthy();
      if (before && after) {
        expect(new Date(after.updated_at).getTime()).toBeGreaterThan(
          new Date(before.updated_at).getTime(),
        );
      }
    } finally {
      await deleteTenant(tenantId);
    }
  });
});

describe('catalog RLS (withTenant)', () => {
  it('owner inserts a service (service:write)', async () => {
    const tenantId = await makeTenant();
    const memberId = await makeMember(tenantId, 'owner', ownerUserId);
    try {
      const slug = serviceSlug();
      const insertedId = await withTenant(
        ownerCtx(tenantId, memberId, ownerUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            insert into public.services (tenant_id, name, slug, duration_minutes)
            values (${tenantId}, 'Owner Service', ${slug}, 30)
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows[0]?.id ?? '';
        },
      );
      expect(insertedId).toBeTruthy();
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.services where id = ${insertedId}
      `;
      expect(row?.n).toBe(1);
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });

  it('owner ctx selects only own-tenant services', async () => {
    const tenantA = await makeTenant();
    const tenantB = await makeTenant();
    const memberId = await makeMember(tenantA, 'owner', ownerUserId);
    try {
      const serviceA = await makeService(tenantA);
      const serviceB = await makeService(tenantB);

      const ids = await withTenant(
        ownerCtx(tenantA, memberId, ownerUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id::text as id from public.services order by id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(ids).toContain(serviceA);
      expect(ids).not.toContain(serviceB);
    } finally {
      await deleteTenantWithMembers(tenantA);
      await deleteTenant(tenantB);
    }
  });

  it('readonly member reads services but cannot insert one (42501)', async () => {
    const tenantId = await makeTenant();
    const memberId = await makeMember(tenantId, 'readonly', readonlyUserId);
    try {
      const seededId = await makeService(tenantId);
      const visible = await withTenant(
        readonlyCtx(tenantId, memberId, readonlyUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id::text as id from public.services order by id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(visible).toContain(seededId);

      const slug = serviceSlug();
      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(
          readonlyCtx(tenantId, memberId, readonlyUserId),
          async (ctx) => {
            await ctx.db.execute(sql`
              insert into public.services (tenant_id, name, slug, duration_minutes)
              values (${tenantId}, 'Readonly Service', ${slug}, 30)
            `);
          },
        );
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.services where slug = ${slug}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });

  it('service_addons RLS: owner (service:write) can link, readonly cannot (42501)', async () => {
    // Covers adaptation A1 in 0005: service_addons has no tenant_id
    // column, so its bespoke policies derive the tenant from the
    // parent services row (service_resources uses the same shape).
    const tenantId = await makeTenant();
    const ownerMemberId = await makeMember(tenantId, 'owner', ownerUserId);
    const readonlyMemberId = await makeMember(
      tenantId,
      'readonly',
      readonlyUserId,
    );
    try {
      const serviceId = await makeService(tenantId);
      const addonId = await makeAddon(tenantId);
      const addon2Id = await makeAddon(tenantId);

      await withTenant(
        ownerCtx(tenantId, ownerMemberId, ownerUserId),
        async (ctx) => {
          await ctx.db.execute(sql`
            insert into public.service_addons (service_id, addon_id)
            values (${serviceId}, ${addonId})
          `);
        },
      );
      const [linked] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n
        from public.service_addons where service_id = ${serviceId}
      `;
      expect(linked?.n).toBe(1);

      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(
          readonlyCtx(tenantId, readonlyMemberId, readonlyUserId),
          async (ctx) => {
            await ctx.db.execute(sql`
              insert into public.service_addons (service_id, addon_id)
              values (${serviceId}, ${addon2Id})
            `);
          },
        );
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });

  it('owner inserts and selects cancellation_policies (settings:write); foreign rows hidden', async () => {
    const tenantA = await makeTenant();
    const tenantB = await makeTenant();
    const memberId = await makeMember(tenantA, 'owner', ownerUserId);
    try {
      const foreignPolicyId = await makePolicy(tenantB, 1);

      const result = await withTenant(
        ownerCtx(tenantA, memberId, ownerUserId),
        async (ctx) => {
          const inserted = (await ctx.db.execute(sql`
            insert into public.cancellation_policies
              (tenant_id, version, late_fee_type, no_show_fee_type, terms_text, terms_hash)
            values (${tenantA}, 1, 'none', 'none', 'Owner terms', 'owner-hash')
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          const visible = (await ctx.db.execute(sql`
            select id::text as id from public.cancellation_policies order by id
          `)) as unknown as Array<{ id: string }>;
          return {
            insertedId: inserted[0]?.id ?? '',
            visibleIds: visible.map((row) => row.id),
          };
        },
      );
      expect(result.insertedId).toBeTruthy();
      expect(result.visibleIds).toContain(result.insertedId);
      expect(result.visibleIds).not.toContain(foreignPolicyId);

      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n
        from public.cancellation_policies where id = ${result.insertedId}
      `;
      expect(row?.n).toBe(1);
    } finally {
      await deleteTenantWithMembers(tenantA);
      await deleteTenant(tenantB);
    }
  });

  it('readonly member cannot insert a cancellation_policy (42501)', async () => {
    const tenantId = await makeTenant();
    const memberId = await makeMember(tenantId, 'readonly', readonlyUserId);
    try {
      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(
          readonlyCtx(tenantId, memberId, readonlyUserId),
          async (ctx) => {
            await ctx.db.execute(sql`
              insert into public.cancellation_policies
                (tenant_id, version, late_fee_type, no_show_fee_type, terms_text, terms_hash)
              values (${tenantId}, 1, 'none', 'none', 'Readonly terms', 'readonly-hash')
            `);
          },
        );
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n
        from public.cancellation_policies where tenant_id = ${tenantId}
      `;
      expect(row?.n).toBe(0);
    } finally {
      await deleteTenantWithMembers(tenantId);
    }
  });
});
