// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0043 reporting lands last;
// scripts/db-init.sh must have created bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which bypasses
// RLS but NOT triggers), mirroring tests/db/schema-commerce.test.ts. The
// revoked-access legs run inside withTenant's app-pool transaction: the
// authenticated role holds no grant on any 0043 object (migration A2/A3),
// so a 42501 there proves the privileged-only shape, not a policy.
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

const START = '2030-01-07T10:00:00Z';
const END = '2030-01-07T11:00:00Z';

let ownerUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-reporting'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Reporting Test', 'UTC', 'USD')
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
  userId: string,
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

interface World {
  tenantId: string;
  locationId: string;
  serviceId: string;
  clientId: string;
  staffProfileId: string;
}

async function makeWorld(): Promise<World> {
  const tenantId = await makeTenant();
  const [location] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenantId}, 'Main', 'UTC')
    returning id
  `;
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenantId}, 'appointment', 'Test Service', ${`svc-${uniqueSuffix()}`}, 60, 1)
    returning id
  `;
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${tenantId}, 'Test', ${`c-${uniqueSuffix()}@example.test`}, ${`+1555${uniqueSuffix()}`})
    returning id
  `;
  const staffMemberId = await makeMember(tenantId, 'staff', randomUUID());
  const [staff] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id)
    values (${tenantId}, ${staffMemberId})
    returning id
  `;
  if (!location || !service || !client || !staff) {
    throw new Error('world fixture insert returned no row');
  }
  return {
    tenantId,
    locationId: location.id,
    serviceId: service.id,
    clientId: client.id,
    staffProfileId: staff.id,
  };
}

async function makeCompletedAppointment(world: World): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone,
      duration_minutes, service_name, service_price_minor,
      status, source
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffProfileId}, ${world.clientId},
      ${START}, ${END}, 'UTC',
      60, 'Test Service', 1000,
      'completed', 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function makeFinalisedVisit(
  world: World,
  appointmentId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.visits (
      tenant_id, appointment_id, client_id, staff_profile_id, location_id,
      currency, status, subtotal_minor, total_minor, finalised_at
    )
    values (
      ${world.tenantId}, ${appointmentId}, ${world.clientId},
      ${world.staffProfileId}, ${world.locationId},
      'USD', 'finalised', 12345, 12345, ${START}
    )
    returning id
  `;
  if (!row) {
    throw new Error('visit insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-commerce.)
async function captureError(
  run: () => PromiseLike<unknown>,
): Promise<{ code?: string; message: string }> {
  try {
    await run();
  } catch (error) {
    // Drizzle wraps PG errors (possibly nested): walk the cause chain.
    let cur: unknown = error;
    for (let hop = 0; hop < 5 && cur; hop += 1) {
      const err = cur as { code?: string; message?: string; cause?: unknown };
      if (err.code) {
        return { code: err.code, message: err.message ?? String(error) };
      }
      cur = err.cause;
    }
    const err = error as { message?: string };
    return { code: undefined, message: err.message ?? String(error) };
  }
  throw new Error('expected the statement to fail, but it succeeded');
}

// The tg_members__ensure_owner trigger would block the tenant cascade
// (schema-commerce cleanup pattern), so it is momentarily disabled.
// 0043's own tables ride the tenant cascade (FK on delete cascade;
// funnel appointment/service links are set-null, never blockers).
async function deleteWorld(tenantId: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${tenantId}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

function ownerCtx(tenantId: string, memberId: string) {
  return {
    tenantId,
    memberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ownerUserId,
  };
}

beforeAll(async () => {
  ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`reporting-owner-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (ownerUserId) {
      await sqlDirect`
        delete from auth.users where id = ${ownerUserId}
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('reporting schema (0043)', () => {
  it('materialized views exist with unique indexes enabling CONCURRENTLY refresh', async () => {
    const views = await sqlDirect<{ matviewname: string }[]>`
      select matviewname
      from pg_matviews
      where schemaname = 'public'
        and matviewname in ('mv_visits_daily', 'mv_occupancy_daily')
    `;
    expect(views.map((row) => row.matviewname).sort()).toEqual([
      'mv_occupancy_daily',
      'mv_visits_daily',
    ]);

    const indexes = await sqlDirect<
      { tablename: string; indexname: string; indexdef: string }[]
    >`
      select tablename, indexname, indexdef
      from pg_indexes
      where schemaname = 'public'
        and indexname in ('uq_mv_visits_daily', 'uq_mv_occupancy_daily')
    `;
    expect(indexes.map((row) => row.indexname).sort()).toEqual([
      'uq_mv_occupancy_daily',
      'uq_mv_visits_daily',
    ]);
    for (const row of indexes) {
      expect(row.indexdef).toMatch(/unique index/i);
    }
    // Adaptation A1: CONCURRENTLY refresh requires a column-only unique
    // index (no expressions), so the visits index is expression-free.
    const visitsIndex = indexes.find(
      (row) => row.indexname === 'uq_mv_visits_daily',
    );
    expect(visitsIndex?.indexdef.toLowerCase()).not.toContain('coalesce');
  });

  it('REFRESH MATERIALIZED VIEW CONCURRENTLY works for both MVs', async () => {
    // On a fresh CI database the views hold no rows yet (created WITH
    // DATA over empty source tables); a populated view must refresh
    // concurrently just the same, which is what the unique indexes
    // above guarantee. CONCURRENTLY cannot run in a transaction block,
    // so these go over the direct connection as single statements.
    await sqlDirect`
      refresh materialized view concurrently public.mv_visits_daily
    `;
    await sqlDirect`
      refresh materialized view concurrently public.mv_occupancy_daily
    `;
  });

  it('booking_funnel_events: valid kinds insert; a kind outside the closed list is 23514', async () => {
    const world = await makeWorld();
    try {
      const [row] = await sqlDirect<{ id: string }[]>`
        insert into public.booking_funnel_events (
          tenant_id, kind, session_key
        )
        values (
          ${world.tenantId}, 'page_viewed', ${`sess-${uniqueSuffix()}`}
        )
        returning id
      `;
      expect(row?.id).toBeTruthy();

      const badKind = await captureError(
        () =>
          sqlDirect`
            insert into public.booking_funnel_events (
              tenant_id, kind, session_key
            )
            values (
              ${world.tenantId}, 'bogus_kind', ${`sess-${uniqueSuffix()}`}
            )
          `,
      );
      expect(badKind.code).toBe('23514');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('privileged-only shape: RLS enabled on the new tables; authenticated select on funnel/meta/MVs/client_stats is 42501', async () => {
    const world = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    try {
      const rows = await sqlDirect<
        { relname: string; relrowsecurity: boolean }[]
      >`
        select c.relname, c.relrowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relname in ('booking_funnel_events', 'reporting_meta')
      `;
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.relrowsecurity)).toBe(true);

      // 0045 grants member SELECT on funnel events + client_stats
      // (tenant-pinned policies / invoker RLS); reporting_meta and the
      // MVs stay privileged-only (42501 for authenticated).
      for (const statement of [
        'select id from public.booking_funnel_events limit 1',
        'select client_id from public.client_stats limit 1',
      ] as const) {
        await withTenant(
          ownerCtx(world.tenantId, ownerMemberId),
          async (ctx) => {
            await ctx.db.execute(sql.raw(statement));
          },
        );
      }
      const selects = [
        'select tenant_id from public.reporting_meta limit 1',
        'select tenant_id from public.mv_visits_daily limit 1',
        'select tenant_id from public.mv_occupancy_daily limit 1',
      ] as const;
      for (const statement of selects) {
        const err = await captureError(() =>
          withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
            await ctx.db.execute(sql.raw(statement));
          }),
        );
        expect(err.code, statement).toBe('42501');
      }
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('client_stats returns the seeded completed visit and lifetime minor total', async () => {
    const world = await makeWorld();
    try {
      const appointmentId = await makeCompletedAppointment(world);
      await makeFinalisedVisit(world, appointmentId);

      const [row] = await sqlDirect<
        {
          client_id: string;
          completed_visits: string;
          lifetime_minor: string;
          last_visit_at: string | null;
        }[]
      >`
        select client_id,
               completed_visits::text as completed_visits,
               lifetime_minor::text as lifetime_minor,
               last_visit_at::text as last_visit_at
        from public.client_stats
        where tenant_id = ${world.tenantId} and client_id = ${world.clientId}
      `;
      expect(row?.client_id).toBe(world.clientId);
      expect(row?.completed_visits).toBe('1');
      expect(row?.lifetime_minor).toBe('12345');
      expect(row?.last_visit_at).not.toBeNull();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});
