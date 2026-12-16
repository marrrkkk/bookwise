// Prerequisite: run `npm run db:reset` first (migrations through
// 0038 applied). Phase 8 P5 proof for calendar sync over the real
// DB with FakeCalendarPort: pull imports (availability loses the
// slot), transparent/own-pushed ignored, 410 full resync without
// duplicates, conflicts recorded with appointments untouched,
// suppression reopens slots, disconnect removes blocks, degraded
// after 3 push failures, push create/update/delete link behavior,
// two connections, and webhook legs pay-09/pay-10.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { POST as googleWebhookPOST } from '../../app/api/webhooks/google-calendar/route';
import { POST as microsoftWebhookPOST } from '../../app/api/webhooks/microsoft-graph/route';
import { getDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { loadCalendarData } from '../../lib/actions/handlers';
import {
  connectCalendar,
  createSyncPushHandler,
  disconnectCalendar,
  pullCalendar,
  pushAppointmentEvent,
  setBlockSuppressed,
  type SyncContext,
} from '../../lib/domain/sync/service';
import { getAvailability } from '../../lib/domain/scheduling/availability';
import { FakeCalendarPort } from '../../lib/integrations/calendar/fake';

process.env.ENCRYPTION_KEY ??= 'ab'.repeat(32);

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

const ALL_DAY_HOURS = {
  mon: [['09:00', '17:00']],
  tue: [['09:00', '17:00']],
  wed: [['09:00', '17:00']],
  thu: [['09:00', '17:00']],
  fri: [['09:00', '17:00']],
  sat: [['09:00', '17:00']],
  sun: [['09:00', '17:00']],
};

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

interface World {
  tenantId: string;
  locationId: string;
  ownerUserId: string;
  ownerMemberId: string;
  serviceId: string;
  clientId: string;
  staffProfileId: string;
}

async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`sync-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const [tenant] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${uniq('sync-p8')}, 'Sync Phase8 Test', 'UTC', 'USD')
    returning id
  `;
  if (!tenant) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(tenant.id);
  const [location] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone, hours)
    values (${tenant.id}, 'Main', 'UTC', ${sqlDirect.json(ALL_DAY_HOURS)})
    returning id
  `;
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenant.id}, 'appointment', 'Test Service', ${uniq('svc')}, 60, 1)
    returning id
  `;
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email)
    values (${tenant.id}, 'Casey', ${`${uniq('c')}@example.test`})
    returning id
  `;
  const [ownerMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${ownerUserId}, ${`owner-${suffix}@example.test`}, 'Owner', 'owner')
    returning id
  `;
  const [staffMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${randomUUID()}, ${`staff-${suffix}@example.test`}, 'Staff', 'staff')
    returning id
  `;
  const [staff] = staffMember
    ? await sqlDirect<{ id: string }[]>`
        insert into public.staff_profiles (tenant_id, member_id, default_location_id, is_bookable, position)
        values (${tenant.id}, ${staffMember.id}, ${location?.id ?? null}, true, 0)
        returning id
      `
    : [];
  if (
    !location ||
    !service ||
    !client ||
    !ownerMember ||
    !staffMember ||
    !staff
  ) {
    throw new Error('world fixture insert returned no row');
  }
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staff.id}, ${service.id}, ${tenant.id})
    on conflict do nothing
  `;
  await sqlDirect`
    insert into public.availability_rules
      (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
    select ${tenant.id}, ${staff.id}, ${location.id}, d::smallint, '09:00'::time, '17:00'::time
      from generate_series(0, 6) as d
  `;
  return {
    tenantId: tenant.id,
    locationId: location.id,
    ownerUserId,
    ownerMemberId: ownerMember.id,
    serviceId: service.id,
    clientId: client.id,
    staffProfileId: staff.id,
  };
}

async function dbNowISO(): Promise<string> {
  const [row] = await sqlDirect<{ now_iso: string }[]>`
    select to_char(now() at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now_iso
  `;
  return row?.now_iso ?? Temporal.Now.instant().toString();
}

async function futureDate(daysAhead: number): Promise<string> {
  const now = await dbNowISO();
  const today = Temporal.Instant.from(now)
    .toZonedDateTimeISO('UTC')
    .toPlainDate();
  return today.add({ days: daysAhead }).toString();
}

function atHour(date: string, hour: number): string {
  return `${date}T${String(hour).padStart(2, '0')}:00:00Z`;
}

async function availabilityStarts(
  world: World,
  date: string,
): Promise<string[]> {
  return withTenant(
    {
      tenantId: world.tenantId,
      memberId: world.ownerMemberId,
      role: 'owner' as const,
      actorType: 'member' as const,
      userId: world.ownerUserId,
    },
    async (ctx) => {
      const days = await getAvailability(
        ctx,
        {
          tenantId: world.tenantId,
          locationId: world.locationId,
          serviceId: world.serviceId,
          staffIds: [world.staffProfileId],
          dateFrom: date,
          dateTo: date,
        },
        { useCache: false },
      );
      return (days[0]?.candidates ?? []).map((c) => c.startAt);
    },
  );
}

function hasStart(starts: string[], date: string, hour: number): boolean {
  const prefix = `${date}T${String(hour).padStart(2, '0')}:00`;
  return starts.some((s) => s.startsWith(prefix));
}

async function insertAppointment(
  world: World,
  startAt: string,
  endAt: string,
  status = 'pending',
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, duration_minutes, service_name,
      service_price_minor, status, source
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffProfileId}, ${world.clientId},
      ${startAt}, ${endAt}, 'UTC', 60, 'Test Service', 1000,
      ${status}, 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function connect(
  world: World,
  fake: FakeCalendarPort,
  opts: {
    provider?: 'google' | 'microsoft';
    calendarId?: string;
    direction?: 'import' | 'export' | 'two_way';
  } = {},
): Promise<string> {
  const { connectionId } = await withPrivileged(async ({ db }) =>
    connectCalendar(
      { tenantId: world.tenantId, db } satisfies SyncContext,
      {
        staffProfileId: world.staffProfileId,
        provider: opts.provider ?? 'google',
        externalCalendarId: opts.calendarId ?? 'cal-1',
        accountEmail: 'staff@example.test',
        direction: opts.direction ?? 'two_way',
        accessToken: 'plain-access-token',
        refreshToken: 'plain-refresh-token',
        tokenExpiresAtISO: Temporal.Now.instant().add({ hours: 2 }).toString(),
      },
      fake,
    ),
  );
  return connectionId;
}

async function pull(
  world: World,
  connectionId: string,
  fake: FakeCalendarPort,
) {
  return withPrivileged(async ({ db }) =>
    pullCalendar({ tenantId: world.tenantId, db }, connectionId, fake),
  );
}

async function blockCount(world: World, connectionId: string): Promise<number> {
  const [row] = await sqlDirect<{ n: number }[]>`
    select count(*)::int as n
      from public.external_busy_blocks
     where tenant_id = ${world.tenantId} and connection_id = ${connectionId}
  `;
  return row?.n ?? 0;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.jobs where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  await sqlDirect`alter table public.outbox_events disable trigger tg_outbox_events__append_only`;
  try {
    await sqlDirect`delete from public.outbox_events where tenant_id = ${id}`;
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
    await sqlDirect`alter table public.outbox_events enable trigger tg_outbox_events__append_only`;
  }
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of [...authUserIds]) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
}, TIMEOUT);

describe('calendar sync (P5, fake port)', () => {
  it(
    'pull imports a busy block; availability loses the slot; tokens encrypted at rest',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const fake = new FakeCalendarPort('google');
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-1',
        summary: 'Dentist',
        startAtISO: atHour(date, 10),
        endAtISO: atHour(date, 11),
        isAllDay: false,
      });
      const connectionId = await connect(world, fake);

      const [conn] = await sqlDirect<
        Array<{
          access_token_encrypted: string;
          refresh_token_encrypted: string;
        }>
      >`
        select access_token_encrypted, refresh_token_encrypted
          from public.calendar_connections where id = ${connectionId}
      `;
      expect(conn?.access_token_encrypted.startsWith('enc:v1:')).toBe(true);
      expect(conn?.access_token_encrypted).not.toContain('plain-access-token');
      expect(conn?.refresh_token_encrypted.startsWith('enc:v1:')).toBe(true);

      const result = await pull(world, connectionId, fake);
      expect(result.imported).toBe(1);
      expect(await blockCount(world, connectionId)).toBe(1);

      const starts = await availabilityStarts(world, date);
      expect(hasStart(starts, date, 10)).toBe(false);
      expect(hasStart(starts, date, 11)).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'pull ignores transparent events (free is not busy)',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const fake = new FakeCalendarPort('google');
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-free',
        summary: 'Maybe lunch',
        startAtISO: atHour(date, 10),
        endAtISO: atHour(date, 11),
        isAllDay: false,
        transparent: true,
      });
      const connectionId = await connect(world, fake);
      await pull(world, connectionId, fake);
      expect(await blockCount(world, connectionId)).toBe(0);
      const starts = await availabilityStarts(world, date);
      expect(hasStart(starts, date, 10)).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'pull ignores our own pushed events (no double block)',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const fake = new FakeCalendarPort('google');
      const appointmentId = await insertAppointment(
        world,
        atHour(date, 14),
        atHour(date, 15),
      );
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-own',
        summary: 'Test Service — Casey',
        startAtISO: atHour(date, 14),
        endAtISO: atHour(date, 15),
        isAllDay: false,
      });
      const connectionId = await connect(world, fake);
      await sqlDirect`
        insert into public.appointment_external_events
          (tenant_id, appointment_id, connection_id, provider_event_id)
        values (${world.tenantId}, ${appointmentId}, ${connectionId}, 'ext-own')
      `;
      await pull(world, connectionId, fake);
      expect(await blockCount(world, connectionId)).toBe(0);
    },
    TIMEOUT,
  );

  it(
    '410 clears the sync token and full-resyncs once, no duplicates',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(3);
      const fake = new FakeCalendarPort('google');
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-a',
        summary: 'A',
        startAtISO: atHour(date, 10),
        endAtISO: atHour(date, 11),
        isAllDay: false,
      });
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-b',
        summary: 'B',
        startAtISO: atHour(date, 13),
        endAtISO: atHour(date, 14),
        isAllDay: false,
      });
      const connectionId = await connect(world, fake);
      await pull(world, connectionId, fake);
      expect(await blockCount(world, connectionId)).toBe(2);

      fake.goneOnce = true;
      const result = await pull(world, connectionId, fake);
      expect(result.imported).toBe(2);
      expect(await blockCount(world, connectionId)).toBe(2);
    },
    TIMEOUT,
  );

  it(
    'conflict recorded + appointment untouched + banner data; suppression reopens the slot',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(4);
      const fake = new FakeCalendarPort('google');
      const appointmentId = await insertAppointment(
        world,
        atHour(date, 10),
        atHour(date, 11),
        'confirmed',
      );
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-overlap',
        summary: 'Personal overlap',
        startAtISO: atHour(date, 10),
        endAtISO: atHour(date, 11),
        isAllDay: false,
      });
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-afternoon',
        summary: 'Afternoon busy',
        startAtISO: atHour(date, 13),
        endAtISO: atHour(date, 14),
        isAllDay: false,
      });
      const connectionId = await connect(world, fake);
      const result = await pull(world, connectionId, fake);
      expect(result.conflicts).toBe(1);

      const [appt] = await sqlDirect<
        Array<{ status: string; start_iso: string }>
      >`
        select status::text as status,
               to_char(start_at at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_iso
          from public.appointments where id = ${appointmentId}
      `;
      expect(appt?.status).toBe('confirmed');
      expect(
        Temporal.Instant.from(appt?.start_iso ?? '').epochMilliseconds,
      ).toBe(Temporal.Instant.from(atHour(date, 10)).epochMilliseconds);

      const [conflict] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.sync_conflicts
         where tenant_id = ${world.tenantId}
           and appointment_id = ${appointmentId}
           and resolved_at is null
      `;
      expect(conflict?.n).toBe(1);

      const calendar = await loadCalendarData(
        {
          resolveContext: async () => ({
            userId: world.ownerUserId,
            tenantId: world.tenantId,
            memberId: world.ownerMemberId,
            role: 'owner' as const,
            actorType: 'member' as const,
          }),
        },
        {
          fromISO: atHour(date, 0),
          toISO: atHour(date, 23),
          staffIds: [world.staffProfileId],
        },
      );
      expect(calendar.syncConflicts).toHaveLength(1);
      expect(calendar.syncConflicts[0]?.appointmentId).toBe(appointmentId);

      // Suppression hides the afternoon block; the slot returns.
      const startsBefore = await availabilityStarts(world, date);
      expect(hasStart(startsBefore, date, 13)).toBe(false);
      const [block] = await sqlDirect<Array<{ id: string }>>`
        select id::text as id from public.external_busy_blocks
         where tenant_id = ${world.tenantId}
           and provider_event_id = 'ext-afternoon'
      `;
      await withPrivileged(async ({ db }) =>
        setBlockSuppressed(
          { tenantId: world.tenantId, db },
          { blockId: block!.id, suppressed: true },
        ),
      );
      const startsAfter = await availabilityStarts(world, date);
      expect(hasStart(startsAfter, date, 13)).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'disconnect removes blocks and the slot returns; appointment history kept',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const fake = new FakeCalendarPort('google');
      fake.seedEvent('cal-1', {
        providerEventId: 'ext-disc',
        summary: 'Busy',
        startAtISO: atHour(date, 12),
        endAtISO: atHour(date, 13),
        isAllDay: false,
      });
      const connectionId = await connect(world, fake);
      await pull(world, connectionId, fake);
      expect(hasStart(await availabilityStarts(world, date), date, 12)).toBe(
        false,
      );

      await withPrivileged(async ({ db }) =>
        disconnectCalendar(
          { tenantId: world.tenantId, db },
          connectionId,
          fake,
        ),
      );
      expect(await blockCount(world, connectionId)).toBe(0);
      const [conn] = await sqlDirect<Array<{ revoked: boolean }>>`
        select revoked_at is not null as revoked
          from public.calendar_connections where id = ${connectionId}
      `;
      expect(conn?.revoked).toBe(true);
      expect(hasStart(await availabilityStarts(world, date), date, 12)).toBe(
        true,
      );
    },
    TIMEOUT,
  );

  it(
    'push create stores the link; reschedule updates the same external event; cancel deletes it',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(5);
      const fake = new FakeCalendarPort('google');
      const appointmentId = await insertAppointment(
        world,
        atHour(date, 10),
        atHour(date, 11),
        'confirmed',
      );
      const connectionId = await connect(world, fake, {
        direction: 'two_way',
      });

      const created = await withPrivileged(async ({ db }) =>
        pushAppointmentEvent(
          { tenantId: world.tenantId, db },
          { appointmentId, connectionId, op: 'upsert' },
          fake,
        ),
      );
      expect(created.providerEventId).not.toBeNull();
      expect(fake.eventCount('cal-1')).toBe(1);
      const storedAfterCreate = fake.events.get('cal-1')!;
      const externalId = [...storedAfterCreate.keys()][0]!;
      expect(storedAfterCreate.get(externalId)?.summary).toBe(
        'Test Service — Casey',
      );

      await sqlDirect`
        update public.appointments
           set start_at = ${atHour(date, 12)}, end_at = ${atHour(date, 13)}
         where id = ${appointmentId}
      `;
      await withPrivileged(async ({ db }) =>
        pushAppointmentEvent(
          { tenantId: world.tenantId, db },
          { appointmentId, connectionId, op: 'upsert' },
          fake,
        ),
      );
      expect(fake.callsFor('updateEvent')).toHaveLength(1);
      expect(fake.eventCount('cal-1')).toBe(1);
      expect(
        Temporal.Instant.from(
          storedAfterCreate.get(externalId)?.startAtISO ?? '',
        ).epochMilliseconds,
      ).toBe(Temporal.Instant.from(atHour(date, 12)).epochMilliseconds);

      await withPrivileged(async ({ db }) =>
        pushAppointmentEvent(
          { tenantId: world.tenantId, db },
          { appointmentId, connectionId, op: 'delete' },
          fake,
        ),
      );
      expect(fake.eventCount('cal-1')).toBe(0);
      const [link] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.appointment_external_events
         where tenant_id = ${world.tenantId} and connection_id = ${connectionId}
      `;
      expect(link?.n).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'degraded after 3 consecutive push failures (job handler direct calls)',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const fake = new FakeCalendarPort('google');
      fake.failNext('createEvent', new Error('provider boom'), 3);
      const appointmentId = await insertAppointment(
        world,
        atHour(date, 10),
        atHour(date, 11),
        'confirmed',
      );
      const connectionId = await connect(world, fake, { direction: 'export' });
      const handler = createSyncPushHandler({
        portForProvider: () => fake,
      });
      for (const attempt of [0, 1, 2]) {
        await withPrivileged(async ({ db }) => {
          const run = handler({
            tenantId: world.tenantId,
            db,
            jobId: randomUUID(),
            kind: 'sync.push',
            payload: { appointmentId, connectionId, op: 'upsert' },
            attempt,
          });
          if (attempt < 2) {
            await expect(run).rejects.toThrow();
          } else {
            await run;
          }
        });
      }
      const [conn] = await sqlDirect<Array<{ is_degraded: boolean }>>`
        select is_degraded from public.calendar_connections
         where id = ${connectionId}
      `;
      expect(conn?.is_degraded).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'two connections for one member both apply, no interference',
    async () => {
      const world = await makeWorld();
      const date = await futureDate(2);
      const googleFake = new FakeCalendarPort('google');
      googleFake.seedEvent('gcal', {
        providerEventId: 'g-1',
        summary: 'G busy',
        startAtISO: atHour(date, 10),
        endAtISO: atHour(date, 11),
        isAllDay: false,
      });
      const msFake = new FakeCalendarPort('microsoft');
      msFake.seedEvent('mcal', {
        providerEventId: 'm-1',
        summary: 'M busy',
        startAtISO: atHour(date, 13),
        endAtISO: atHour(date, 14),
        isAllDay: false,
      });
      const gConn = await connect(world, googleFake, {
        provider: 'google',
        calendarId: 'gcal',
      });
      const mConn = await connect(world, msFake, {
        provider: 'microsoft',
        calendarId: 'mcal',
      });
      await pull(world, gConn, googleFake);
      await pull(world, mConn, msFake);
      expect(await blockCount(world, gConn)).toBe(1);
      expect(await blockCount(world, mConn)).toBe(1);
      const starts = await availabilityStarts(world, date);
      expect(hasStart(starts, date, 10)).toBe(false);
      expect(hasStart(starts, date, 13)).toBe(false);
      expect(hasStart(starts, date, 15)).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'pay-09: google webhook sync state -> 204 and no pull job; exists -> 204 + one pull job',
    async () => {
      const world = await makeWorld();
      const fake = new FakeCalendarPort('google');
      const connectionId = await connect(world, fake, {
        direction: 'import',
      });
      const [conn] = await sqlDirect<Array<{ channel_id: string }>>`
        select channel_id from public.calendar_connections
         where id = ${connectionId}
      `;
      const channelId = conn!.channel_id;
      const countPulls = async (): Promise<number> => {
        const [row] = await sqlDirect<Array<{ n: number }>>`
          select count(*)::int as n from public.jobs
           where tenant_id = ${world.tenantId} and kind = 'sync.pull'
             and payload ->> 'connectionId' = ${connectionId}
        `;
        return row?.n ?? 0;
      };
      const before = await countPulls();

      const syncResponse = await googleWebhookPOST(
        new Request('http://localhost/api/webhooks/google-calendar', {
          method: 'POST',
          headers: {
            'x-goog-channel-token': channelId,
            'x-goog-resource-state': 'sync',
          },
        }),
      );
      expect(syncResponse.status).toBe(204);
      expect(await countPulls()).toBe(before);

      await sqlDirect`
        delete from public.jobs
         where tenant_id = ${world.tenantId} and kind = 'sync.pull'
      `;
      const existsResponse = await googleWebhookPOST(
        new Request('http://localhost/api/webhooks/google-calendar', {
          method: 'POST',
          headers: {
            'x-goog-channel-token': channelId,
            'x-goog-resource-state': 'exists',
          },
        }),
      );
      expect(existsResponse.status).toBe(204);
      expect(await countPulls()).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'pay-10: google webhook bad channel token -> 403; microsoft validationToken echoes',
    async () => {
      const bad = await googleWebhookPOST(
        new Request('http://localhost/api/webhooks/google-calendar', {
          method: 'POST',
          headers: {
            'x-goog-channel-token': 'not-a-real-channel',
            'x-goog-resource-state': 'exists',
          },
        }),
      );
      expect(bad.status).toBe(403);

      const validation = await microsoftWebhookPOST(
        new Request(
          'http://localhost/api/webhooks/microsoft-graph?validationToken=tok123',
          { method: 'POST' },
        ),
      );
      expect(validation.status).toBe(200);
      expect(await validation.text()).toBe('tok123');
    },
    TIMEOUT,
  );
});
