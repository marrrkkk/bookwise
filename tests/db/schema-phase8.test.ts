// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0034 calendar sync, 0035 notifications and 0036
// outbox/jobs land last; scripts/db-init.sh must have created
// bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which bypasses
// RLS but NOT triggers), mirroring tests/db/schema-clients-forms.test.ts.
// The RLS legs (jobs/outbox grant-less for authenticated, deliveries
// settings:read/write policies) run inside withTenant's app-pool
// transaction with the fixture user ids, exactly as there.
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
  'calendar_connections',
  'external_busy_blocks',
  'appointment_external_events',
  'sync_conflicts',
  'notification_templates',
  'notification_deliveries',
  'outbox_events',
  'jobs',
] as const;

const START = '2030-01-07T10:00:00Z';
const END = '2030-01-07T11:00:00Z';

let ownerUserId = '';
let staffUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-p8'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Phase8 Test', 'UTC', 'USD')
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

async function makeAppointment(world: World): Promise<string> {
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
      'confirmed', 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function makeConnection(world: World): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.calendar_connections (
      tenant_id, staff_profile_id, provider, external_calendar_id
    )
    values (${world.tenantId}, ${world.staffProfileId}, 'google', ${`cal-${uniqueSuffix()}@example.test`})
    returning id
  `;
  if (!row) {
    throw new Error('connection insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-clients-forms.)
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

// Drizzle wraps PG errors in .cause; unwrap the chain.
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

async function capturePgError(
  run: () => PromiseLike<unknown>,
): Promise<{ code?: string; message: string }> {
  try {
    await run();
  } catch (error) {
    return pgError(error);
  }
  throw new Error('expected the statement to fail, but it succeeded');
}

// The outbox append-only trigger (0036 A1) refuses DELETEs even from the
// superuser connection and would also block the tenant cascade, so it is
// momentarily disabled for cleanup — the tg_members__ensure_owner pattern
// from schema-clients-forms. Children go before the tenant cascade.
async function deleteWorld(tenantId: string): Promise<void> {
  await sqlDirect`alter table public.outbox_events disable trigger tg_outbox_events__append_only`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.notification_deliveries where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.outbox_events where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.jobs where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.sync_conflicts where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.appointment_external_events where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.external_busy_blocks where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.calendar_connections where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.notification_templates where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.appointments where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.tenants where id = ${tenantId}`;
  } finally {
    await sqlDirect`alter table public.outbox_events enable trigger tg_outbox_events__append_only`;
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

function staffCtx(tenantId: string, memberId: string) {
  return {
    tenantId,
    memberId,
    role: 'staff' as const,
    actorType: 'member' as const,
    userId: staffUserId,
  };
}

beforeAll(async () => {
  ownerUserId = randomUUID();
  staffUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`p8-owner-${uniqueSuffix()}@example.test`}),
           (${staffUserId}, ${`p8-staff-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (ownerUserId && staffUserId) {
      await sqlDirect`
        delete from auth.users where id in (${ownerUserId}, ${staffUserId})
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('phase 8 schema (0034/0035/0036)', () => {
  it('RLS is enabled on every 0034/0035/0036 table', async () => {
    const rows = await sqlDirect<
      { relname: string; relrowsecurity: boolean }[]
    >`
      select c.relname, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname
    `;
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

  it('0038: authenticated via withTenant cannot read jobs/outbox content (42501); id-only select returns own-tenant rows', async () => {
    const world = await makeWorld();
    const otherWorld = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    try {
      const [job] = await sqlDirect<{ id: string }[]>`
        insert into public.jobs (tenant_id, kind, dedupe_key)
        values (${world.tenantId}, 'test.kind', ${`job-${uniqueSuffix()}`})
        returning id::text as id
      `;
      const [event] = await sqlDirect<{ id: string }[]>`
        insert into public.outbox_events (tenant_id, type, payload)
        values (${world.tenantId}, 'test.event', ${sqlDirect.json({})})
        returning id::text as id
      `;
      if (!job || !event) {
        throw new Error('job/outbox insert returned no row');
      }
      // A second tenant's rows must never surface through id selects.
      await sqlDirect`
        insert into public.jobs (tenant_id, kind, dedupe_key)
        values (${otherWorld.tenantId}, 'test.kind', ${`job-${uniqueSuffix()}`})
      `;
      await sqlDirect`
        insert into public.outbox_events (tenant_id, type, payload)
        values (${otherWorld.tenantId}, 'test.event', ${sqlDirect.json({})})
      `;

      // Row content stays privileged-only: no SELECT grant beyond id.
      const contentColumn = { jobs: 'kind', outbox_events: 'type' } as const;
      for (const table of ['jobs', 'outbox_events'] as const) {
        const err = await capturePgError(() =>
          withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
            await ctx.db.execute(sql`
              select ${sql.raw(contentColumn[table])}
                from public.${sql.raw(table)} limit 1
            `);
          }),
        );
        expect(err.code, `${table} content select`).toBe('42501');
        expect(err.message).toContain('permission denied');
      }

      // id-only select (the 0038 RETURNING grant) sees own tenant only.
      const ownJobIds = await withTenant(
        ownerCtx(world.tenantId, ownerMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id::text as id from public.jobs
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(ownJobIds).toEqual([job.id]);
      const ownEventIds = await withTenant(
        ownerCtx(world.tenantId, ownerMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id::text as id from public.outbox_events
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(ownEventIds).toEqual([event.id]);
    } finally {
      await deleteWorld(otherWorld.tenantId);
      await deleteWorld(world.tenantId);
    }
  });

  it('jobs.dedupe_key unique: second insert with the same key fails 23505', async () => {
    const world = await makeWorld();
    try {
      const key = `job-dedupe-${uniqueSuffix()}`;
      await sqlDirect`
        insert into public.jobs (tenant_id, kind, dedupe_key)
        values (${world.tenantId}, 'test.kind', ${key})
      `;
      const err = await captureError(
        () =>
          sqlDirect`
            insert into public.jobs (tenant_id, kind, dedupe_key)
            values (${world.tenantId}, 'test.kind', ${key})
          `,
      );
      expect(err.code).toBe('23505');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('outbox append-only (0036 A1): payload/type updates and DELETE refused 23514; dispatched_at/attempts updates allowed', async () => {
    const world = await makeWorld();
    try {
      const [row] = await sqlDirect<{ id: string }[]>`
        insert into public.outbox_events (tenant_id, type, payload)
        values (${world.tenantId}, 'appointment.created', ${sqlDirect.json({ appointmentId: 'x' })})
        returning id
      `;
      if (!row) {
        throw new Error('outbox insert returned no row');
      }
      const id = row.id;

      // Refusals run as authenticated (withTenant): sqlDirect is the
      // postgres superuser, which 0037 deliberately bypasses.
      const ownerUser = randomUUID();
      const ownerMemberId = await makeMember(
        world.tenantId,
        'owner',
        ownerUser,
      );
      const ownerInput = {
        tenantId: world.tenantId,
        memberId: ownerMemberId,
        role: 'owner' as const,
        actorType: 'member' as const,
        userId: ownerUser,
      };
      const payloadErr = await captureError(() =>
        withTenant(ownerInput, async (ctx) => {
          await ctx.db.execute(sql`
            update public.outbox_events set payload = ${JSON.stringify({ tampered: true })}::jsonb
            where id = ${id}
          `);
        }),
      );
      expect(payloadErr.code).toBe('23514');

      const typeErr = await captureError(() =>
        withTenant(ownerInput, async (ctx) => {
          await ctx.db.execute(sql`
            update public.outbox_events set type = 'appointment.cancelled'
            where id = ${id}
          `);
        }),
      );
      expect(typeErr.code).toBe('23514');

      // dispatched_at/attempts/last_error are the mutable bookkeeping
      // columns: this update must succeed (a throw fails the test).
      await sqlDirect`
        update public.outbox_events
        set dispatched_at = now(), attempts = attempts + 1, last_error = null
        where id = ${id}
      `;
      const [after] = await sqlDirect<
        { dispatched_at: string | null; attempts: number }[]
      >`
        select dispatched_at, attempts from public.outbox_events where id = ${id}
      `;
      expect(after?.dispatched_at).not.toBeNull();
      expect(after?.attempts).toBe(1);

      const deleteErr = await captureError(() =>
        withTenant(ownerInput, async (ctx) => {
          await ctx.db.execute(sql`
            delete from public.outbox_events where id = ${id}
          `);
        }),
      );
      // Authenticated has no DELETE grant (42501); the trigger's 23514
      // is the privileged-role backstop, bypassed only for superuser.
      expect(deleteErr.code).toBe('42501');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('calendar_connections partial unique: duplicate active triple 23505; revoked row allows re-add', async () => {
    const world = await makeWorld();
    try {
      const externalCalendarId = `cal-${uniqueSuffix()}@example.test`;
      const [first] = await sqlDirect<{ id: string }[]>`
        insert into public.calendar_connections (
          tenant_id, staff_profile_id, provider, external_calendar_id
        )
        values (${world.tenantId}, ${world.staffProfileId}, 'google', ${externalCalendarId})
        returning id
      `;
      if (!first) {
        throw new Error('connection insert returned no row');
      }

      const err = await captureError(
        () =>
          sqlDirect`
            insert into public.calendar_connections (
              tenant_id, staff_profile_id, provider, external_calendar_id
            )
            values (${world.tenantId}, ${world.staffProfileId}, 'google', ${externalCalendarId})
          `,
      );
      expect(err.code).toBe('23505');

      await sqlDirect`
        update public.calendar_connections set revoked_at = now() where id = ${first.id}
      `;
      const [readded] = await sqlDirect<{ id: string }[]>`
        insert into public.calendar_connections (
          tenant_id, staff_profile_id, provider, external_calendar_id
        )
        values (${world.tenantId}, ${world.staffProfileId}, 'google', ${externalCalendarId})
        returning id
      `;
      expect(readded?.id).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('external_busy_blocks: (connection_id, provider_event_id) unique 23505; GiST suppression index exists', async () => {
    const world = await makeWorld();
    try {
      const connectionId = await makeConnection(world);
      const eventId = `evt-${uniqueSuffix()}`;
      const insertBlock = () => sqlDirect`
        insert into public.external_busy_blocks (
          tenant_id, connection_id, staff_profile_id, provider_event_id, interval
        )
        values (
          ${world.tenantId}, ${connectionId}, ${world.staffProfileId}, ${eventId},
          tstzrange(${START}, ${END}, '[)')
        )
      `;
      await insertBlock();
      const err = await captureError(insertBlock);
      expect(err.code).toBe('23505');

      const indexes = await sqlDirect<{ indexdef: string }[]>`
        select indexdef from pg_indexes
        where schemaname = 'public'
          and tablename = 'external_busy_blocks'
          and indexname = 'idx_external_busy_blocks__staff_range'
      `;
      expect(indexes).toHaveLength(1);
      const def = (indexes[0]?.indexdef ?? '').toLowerCase();
      expect(def).toContain('gist');
      expect(def).toContain('suppression = false');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('Ruling 13 tables: appointment_external_events unique per connection; sync_conflicts resolution check 23514', async () => {
    const world = await makeWorld();
    try {
      const appointmentId = await makeAppointment(world);
      const connectionId = await makeConnection(world);
      const providerEventId = `evt-${uniqueSuffix()}`;

      await sqlDirect`
        insert into public.appointment_external_events (
          tenant_id, appointment_id, connection_id, provider_event_id
        )
        values (${world.tenantId}, ${appointmentId}, ${connectionId}, ${providerEventId})
      `;
      const dupErr = await captureError(
        () =>
          sqlDirect`
            insert into public.appointment_external_events (
              tenant_id, appointment_id, connection_id, provider_event_id
            )
            values (${world.tenantId}, ${appointmentId}, ${connectionId}, ${providerEventId})
          `,
      );
      expect(dupErr.code).toBe('23505');

      const badResolution = await captureError(
        () =>
          sqlDirect`
            insert into public.sync_conflicts (
              tenant_id, appointment_id, connection_id, external_event_id, resolution
            )
            values (${world.tenantId}, ${appointmentId}, ${connectionId}, ${providerEventId}, 'deleted')
          `,
      );
      expect(badResolution.code).toBe('23514');

      const [conflict] = await sqlDirect<{ id: string }[]>`
        insert into public.sync_conflicts (
          tenant_id, appointment_id, connection_id, external_event_id
        )
        values (${world.tenantId}, ${appointmentId}, ${connectionId}, ${providerEventId})
        returning id
      `;
      expect(conflict?.id).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('tenants Ruling 11 defaults: booleans false, quiet hours 21:00/08:00; clients.email_bounced_at null', async () => {
    const tenantId = await makeTenant();
    try {
      const [row] = await sqlDirect<
        {
          auto_charge_no_show_fee: boolean;
          require_card: boolean;
          sms_enabled: boolean;
          quiet_hours_start: string;
          quiet_hours_end: string;
        }[]
      >`
        select auto_charge_no_show_fee, require_card, sms_enabled,
               quiet_hours_start::text as quiet_hours_start,
               quiet_hours_end::text as quiet_hours_end
        from public.tenants where id = ${tenantId}
      `;
      expect(row?.auto_charge_no_show_fee).toBe(false);
      expect(row?.require_card).toBe(false);
      expect(row?.sms_enabled).toBe(false);
      expect(String(row?.quiet_hours_start)).toContain('21:00');
      expect(String(row?.quiet_hours_end)).toContain('08:00');

      const [client] = await sqlDirect<{ email_bounced_at: string | null }[]>`
        insert into public.clients (tenant_id, first_name, email, phone)
        values (${tenantId}, 'Bounce', ${`b-${uniqueSuffix()}@example.test`}, '+15550000000')
        returning email_bounced_at
      `;
      expect(client?.email_bounced_at).toBeNull();
    } finally {
      await deleteWorld(tenantId);
    }
  });

  it('ck_notification_templates__body: email without subject 23514; sms without body_text 23514; valid email ok', async () => {
    const world = await makeWorld();
    try {
      const noSubject = await captureError(
        () =>
          sqlDirect`
            insert into public.notification_templates (
              tenant_id, event, channel, body_html
            )
            values (${world.tenantId}, 'booking_confirmed', 'email', '<p>hi</p>')
          `,
      );
      expect(noSubject.code).toBe('23514');

      const noBody = await captureError(
        () =>
          sqlDirect`
            insert into public.notification_templates (
              tenant_id, event, channel
            )
            values (${world.tenantId}, 'reminder', 'sms')
          `,
      );
      expect(noBody.code).toBe('23514');

      const [ok] = await sqlDirect<{ id: string }[]>`
        insert into public.notification_templates (
          tenant_id, event, channel, subject, body_html
        )
        values (${world.tenantId}, 'booking_confirmed', 'email', 'Confirmed', '<p>hi</p>')
        returning id
      `;
      expect(ok?.id).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('notification_deliveries: dedupe unique 23505; owner (settings:*) can insert+see, staff sees none and insert 42501', async () => {
    const world = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    const staffMemberId = await makeMember(
      world.tenantId,
      'staff',
      staffUserId,
    );
    try {
      const dedupeKey = `delivery-${uniqueSuffix()}`;
      await sqlDirect`
        insert into public.notification_deliveries (
          tenant_id, channel, to_address, status, dedupe_key
        )
        values (${world.tenantId}, 'email', 'a@example.test', 'queued', ${dedupeKey})
      `;
      const dupErr = await captureError(
        () =>
          sqlDirect`
            insert into public.notification_deliveries (
              tenant_id, channel, to_address, status, dedupe_key
            )
            values (${world.tenantId}, 'email', 'a@example.test', 'queued', ${dedupeKey})
          `,
      );
      expect(dupErr.code).toBe('23505');

      // Owner holds settings:read + settings:write: insert and select pass.
      const ownerInserted = await withTenant(
        ownerCtx(world.tenantId, ownerMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            insert into public.notification_deliveries (
              tenant_id, channel, to_address, status, dedupe_key
            )
            values (${world.tenantId}, 'email', 'owner@example.test', 'queued', ${`delivery-${uniqueSuffix()}`})
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows[0]?.id ?? '';
        },
      );
      expect(ownerInserted).toBeTruthy();

      const staffSeen = await withTenant(
        staffCtx(world.tenantId, staffMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id from public.notification_deliveries
            where tenant_id = ${world.tenantId}
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(staffSeen).toEqual([]);

      const staffErr = await capturePgError(() =>
        withTenant(staffCtx(world.tenantId, staffMemberId), async (ctx) => {
          await ctx.db.execute(sql`
            insert into public.notification_deliveries (
              tenant_id, channel, to_address, status, dedupe_key
            )
            values (${world.tenantId}, 'email', 'staff@example.test', 'queued', ${`delivery-${uniqueSuffix()}`})
          `);
        }),
      );
      expect(staffErr.code).toBe('42501');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});
