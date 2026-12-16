// Prerequisite: run `npm run db:reset` first (migrations through
// 0027 applied). Phase 5 M3 legs drive the availability domain
// (getAvailability / assertSlotBookable / resolveStaffForSlot)
// over the real DB with owner contexts, mirroring
// catalog.test.ts world-building. Times are Temporal all the way.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import {
  assertSlotBookable,
  getAvailability,
  resolveStaffForSlot,
  SlotUnavailableError,
} from '../../lib/domain/scheduling/availability';
import type { DayCandidate } from '../../lib/domain/scheduling/availability';
import { instantToZonedParts } from '../../lib/domain/scheduling/time';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import type { TenantContext } from '../../lib/domain/tenancy/context';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];

const ALL_DAY_HOURS = {
  mon: [['09:00', '17:00']],
  tue: [['09:00', '17:00']],
  wed: [['09:00', '17:00']],
  thu: [['09:00', '17:00']],
  fri: [['09:00', '17:00']],
  sat: [['09:00', '17:00']],
  sun: [['09:00', '17:00']],
};

interface World {
  tenantId: string;
  locationId: string;
  ownerUserId: string;
  ownerMemberId: string;
  ownerStaffId: string;
  // Location timezone (the zone all rules speak).
  timeZone: string;
  serviceId: string;
  serviceName: string;
}

interface MakeWorldOpts {
  tenantTimeZone?: string;
  locationTimeZone?: string;
  durationMinutes?: number;
  maxPerClientPerDay?: number | null;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeService(
  ws: { tenantId: string },
  opts: MakeWorldOpts = {},
): Promise<{ serviceId: string; serviceName: string }> {
  const serviceName = `Service ${uniq('svc')}`;
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.services
      (tenant_id, kind, name, slug, duration_minutes, capacity,
       visibility, max_per_client_per_day)
    values (${ws.tenantId}, 'appointment', ${serviceName},
            ${uniq('svc')}, ${opts.durationMinutes ?? 60}, 1,
            'public', ${opts.maxPerClientPerDay ?? null})
    returning id
  `;
  if (!row) {
    throw new Error('makeService: insert returned no row');
  }
  return { serviceId: row.id, serviceName };
}

async function makeWorld(opts: MakeWorldOpts = {}): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `sched-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Scheduling ${suffix}`,
      timezone: opts.tenantTimeZone ?? 'UTC',
      currency: 'USD',
      locale: 'en-US',
    }),
  );
  tenantIds.push(result.tenantId);

  const [member] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.members
     where tenant_id = ${result.tenantId} and role = 'owner'
  `;
  const [location] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.locations
     where tenant_id = ${result.tenantId}
  `;
  const [profile] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${member?.id ?? ''}
  `;
  if (!member || !location || !profile) {
    throw new Error('makeWorld: owner member/location/profile missing');
  }

  const timeZone = opts.locationTimeZone ?? 'America/New_York';
  await sqlDirect`
    update public.locations
       set timezone = ${timeZone},
           hours = ${sqlDirect.json(ALL_DAY_HOURS)}
     where id = ${location.id}
  `;

  const partial = { tenantId: result.tenantId };
  const service = await makeService(partial, opts);
  return {
    tenantId: result.tenantId,
    locationId: location.id,
    ownerUserId,
    ownerMemberId: member.id,
    ownerStaffId: profile.id,
    timeZone,
    serviceId: service.serviceId,
    serviceName: service.serviceName,
  };
}

function ownerInput(ws: World) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

async function makeStaff(
  ws: World,
  opts: { position?: number } = {},
): Promise<string> {
  const userId = randomUUID();
  const email = `${uniq('staff')}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${userId}, ${email})
  `;
  authUserIds.push(userId);
  const [member] = await sqlDirect<{ id: string }[]>`
    insert into public.members
      (tenant_id, user_id, email, display_name, role, joined_at)
    values (${ws.tenantId}, ${userId}, ${email}, 'Staff Member', 'staff', now())
    returning id::text as id
  `;
  const [profile] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles
      (tenant_id, member_id, default_location_id, is_bookable, position)
    values (${ws.tenantId}, ${member?.id ?? ''}, ${ws.locationId}, true,
            ${opts.position ?? 0})
    returning id::text as id
  `;
  if (!profile) {
    throw new Error('makeStaff: profile insert returned no row');
  }
  return profile.id;
}

// Links a staff profile to a service and gives them 09:00-17:00
// rules on every weekday at this location.
async function setupDeliverer(
  ws: World,
  staffId: string,
  serviceId: string = ws.serviceId,
): Promise<void> {
  await sqlDirect`
    insert into public.staff_services
      (staff_profile_id, service_id, tenant_id)
    values (${staffId}, ${serviceId}, ${ws.tenantId})
    on conflict do nothing
  `;
  await sqlDirect`
    insert into public.availability_rules
      (tenant_id, staff_profile_id, location_id, weekday,
       start_time, end_time)
    select ${ws.tenantId}, ${staffId}, ${ws.locationId}, d::smallint,
           '09:00'::time, '17:00'::time
      from generate_series(0, 6) as d
  `;
}

async function makeClient(ws: World): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email)
    values (${ws.tenantId}, 'Casey',
            ${`${uniq('client')}@example.test`})
    returning id
  `;
  if (!row) {
    throw new Error('makeClient: insert returned no row');
  }
  return row.id;
}

async function makeResource(ws: World): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.resources (tenant_id, location_id, name, kind)
    values (${ws.tenantId}, ${ws.locationId}, ${uniq('Room')}, 'room')
    returning id
  `;
  if (!row) {
    throw new Error('makeResource: insert returned no row');
  }
  return row.id;
}

async function makeAppointment(
  ws: World,
  opts: {
    staffId: string;
    clientId: string;
    startAt: string;
    endAt: string;
    serviceId?: string;
    resourceId?: string;
  },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments
      (tenant_id, location_id, service_id, staff_profile_id, client_id,
       start_at, end_at, timezone, duration_minutes, service_name,
       service_price_minor, status, source)
    values (${ws.tenantId}, ${ws.locationId},
            ${opts.serviceId ?? ws.serviceId}, ${opts.staffId},
            ${opts.clientId},
            ${opts.startAt}::timestamptz, ${opts.endAt}::timestamptz,
            ${ws.timeZone}, 60, ${ws.serviceName}, 0,
            'confirmed', 'admin')
    returning id
  `;
  if (!row) {
    throw new Error('makeAppointment: insert returned no row');
  }
  if (opts.resourceId) {
    await sqlDirect`
      insert into public.appointment_resources
        (appointment_id, resource_id, tenant_id)
      values (${row.id}, ${opts.resourceId}, ${ws.tenantId})
    `;
  }
  return row.id;
}

// A plain date `offsetDays` from today in the given zone, asked of
// the DB so fixtures never depend on the test runner's clock/zone.
async function futureLocalDate(
  timeZone: string,
  offsetDays: number,
): Promise<string> {
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((now() at time zone ${timeZone})::date
            + ${offsetDays}::int)::text as d
  `;
  if (!row) {
    throw new Error('futureLocalDate: no row');
  }
  return row.d;
}

function localInstant(date: string, time: string, timeZone: string): string {
  return Temporal.PlainDateTime.from(`${date}T${time}:00`)
    .toZonedDateTime(timeZone)
    .toInstant()
    .toString();
}

function hasStartAt(
  candidates: readonly DayCandidate[] | undefined,
  instant: string,
): boolean {
  const wanted = Temporal.Instant.from(instant).epochNanoseconds;
  return (candidates ?? []).some(
    (candidate) =>
      Temporal.Instant.from(candidate.startAt).epochNanoseconds === wanted,
  );
}

async function avail(
  ws: World,
  input: {
    serviceId?: string;
    staffIds?: string[] | 'any';
    dateFrom: string;
    dateTo?: string;
    sessionKey?: string;
  },
  opts?: { useCache?: boolean },
) {
  return withTenant(ownerInput(ws), (ctx) =>
    getAvailability(
      ctx,
      {
        tenantId: ws.tenantId,
        locationId: ws.locationId,
        serviceId: input.serviceId ?? ws.serviceId,
        staffIds: input.staffIds ?? [ws.ownerStaffId],
        dateFrom: input.dateFrom,
        dateTo: input.dateTo ?? input.dateFrom,
        sessionKey: input.sessionKey,
      },
      // Tests mutate busy state between calls; the cache is proven
      // separately (sched-q-01 counts with it explicitly off).
      opts ?? { useCache: false },
    ),
  );
}

// Drizzle wraps PG errors in .cause; unwrap the chain.
function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
    await getDirectDb().$client.end();
  }
});

describe('sched-tz-01: tenant zone never wins over the location zone', () => {
  it('Manila tenant, London location: slots at London wall times', async () => {
    const ws = await makeWorld({
      tenantTimeZone: 'Asia/Manila',
      locationTimeZone: 'Europe/London',
    });
    await setupDeliverer(ws, ws.ownerStaffId);

    const date = await futureLocalDate('Europe/London', 7);
    const days = await avail(ws, {
      dateFrom: date,
      staffIds: [ws.ownerStaffId],
    });
    expect(days).toHaveLength(1);
    const first = days[0]?.candidates[0];
    expect(first).toBeTruthy();
    if (!first) return;
    expect(instantToZonedParts(first.startAt, 'Europe/London')).toMatchObject({
      date,
      hour: 9,
      minute: 0,
    });
    // 09:00 in London is 17:00 in Manila — same instant, and the
    // engine produced the London reading, not a Manila 09:00.
    expect(instantToZonedParts(first.startAt, 'Asia/Manila')).toMatchObject({
      hour: 17,
      minute: 0,
    });
  });
});

describe('sched-res-01/02: resource requirements', () => {
  it('sched-res-01: a required room occupied by another staff member removes slots', async () => {
    const ws = await makeWorld();
    const otherStaffId = await makeStaff(ws, { position: 1 });
    await setupDeliverer(ws, ws.ownerStaffId);
    await setupDeliverer(ws, otherStaffId);
    const roomId = await makeResource(ws);
    await sqlDirect`
      insert into public.service_resources
        (service_id, resource_id, requirement)
      values (${ws.serviceId}, ${roomId}, 'required')
    `;
    const clientId = await makeClient(ws);
    const date = await futureLocalDate(ws.timeZone, 7);
    await makeAppointment(ws, {
      staffId: otherStaffId,
      clientId,
      startAt: localInstant(date, '10:00', ws.timeZone),
      endAt: localInstant(date, '11:00', ws.timeZone),
      resourceId: roomId,
    });

    const days = await avail(ws, {
      dateFrom: date,
      staffIds: [ws.ownerStaffId],
    });
    const candidates = days[0]?.candidates;
    expect(
      hasStartAt(candidates, localInstant(date, '09:00', ws.timeZone)),
    ).toBe(true);
    expect(
      hasStartAt(candidates, localInstant(date, '10:00', ws.timeZone)),
    ).toBe(false);
    expect(
      hasStartAt(candidates, localInstant(date, '11:00', ws.timeZone)),
    ).toBe(true);
  });

  it('sched-res-02: an optional room occupied by another staff member keeps slots', async () => {
    const ws = await makeWorld();
    const otherStaffId = await makeStaff(ws, { position: 1 });
    await setupDeliverer(ws, ws.ownerStaffId);
    await setupDeliverer(ws, otherStaffId);
    const roomId = await makeResource(ws);
    await sqlDirect`
      insert into public.service_resources
        (service_id, resource_id, requirement)
      values (${ws.serviceId}, ${roomId}, 'optional')
    `;
    const clientId = await makeClient(ws);
    const date = await futureLocalDate(ws.timeZone, 7);
    await makeAppointment(ws, {
      staffId: otherStaffId,
      clientId,
      startAt: localInstant(date, '10:00', ws.timeZone),
      endAt: localInstant(date, '11:00', ws.timeZone),
      resourceId: roomId,
    });

    const days = await avail(ws, {
      dateFrom: date,
      staffIds: [ws.ownerStaffId],
    });
    expect(
      hasStartAt(days[0]?.candidates, localInstant(date, '10:00', ws.timeZone)),
    ).toBe(true);
  });
});

describe('sched-any-01/02: the any-staff case', () => {
  it('sched-any-01: two free staff collapse to one candidate with staffCount 2', async () => {
    const ws = await makeWorld();
    const secondStaffId = await makeStaff(ws, { position: 1 });
    await setupDeliverer(ws, ws.ownerStaffId);
    await setupDeliverer(ws, secondStaffId);

    const date = await futureLocalDate(ws.timeZone, 7);
    const days = await avail(ws, { dateFrom: date, staffIds: 'any' });
    const candidates = days[0]?.candidates ?? [];
    const nineAm = localInstant(date, '09:00', ws.timeZone);
    const atNine = candidates.filter(
      (candidate) =>
        Temporal.Instant.from(candidate.startAt).epochNanoseconds ===
        Temporal.Instant.from(nineAm).epochNanoseconds,
    );
    expect(atNine).toHaveLength(1);
    expect(atNine[0]?.staffProfileId).toBeNull();
    expect(atNine[0]?.staffCount).toBe(2);
  });

  it('sched-any-02: least-loaded staff wins resolution over position', async () => {
    const ws = await makeWorld();
    const freeStaffId = await makeStaff(ws, { position: 5 });
    await setupDeliverer(ws, ws.ownerStaffId);
    await setupDeliverer(ws, freeStaffId);
    const clientId = await makeClient(ws);
    const date = await futureLocalDate(ws.timeZone, 7);
    // Owner (position 0) already carries 60 busy minutes that day.
    await makeAppointment(ws, {
      staffId: ws.ownerStaffId,
      clientId,
      startAt: localInstant(date, '12:00', ws.timeZone),
      endAt: localInstant(date, '13:00', ws.timeZone),
    });
    const startAt = localInstant(date, '14:00', ws.timeZone);

    const resolved = await withTenant(ownerInput(ws), (ctx) =>
      resolveStaffForSlot(ctx, {
        serviceId: ws.serviceId,
        locationId: ws.locationId,
        startAt,
      }),
    );
    expect(resolved?.staffProfileId).toBe(freeStaffId);
    expect(resolved?.durationMinutes).toBe(60);
    expect(resolved?.timezone).toBe(ws.timeZone);
  });
});

describe('sched-hold-01/02/03: holds and sessions', () => {
  it("another session's live hold removes; own session sees it; expired does not", async () => {
    const ws = await makeWorld();
    await setupDeliverer(ws, ws.ownerStaffId);
    const date = await futureLocalDate(ws.timeZone, 7);
    const startAt = localInstant(date, '10:00', ws.timeZone);
    const endAt = localInstant(date, '11:00', ws.timeZone);
    await sqlDirect`
      insert into public.slot_holds
        (tenant_id, staff_profile_id, service_id, session_key,
         occupancy, expires_at)
      values (${ws.tenantId}, ${ws.ownerStaffId}, ${ws.serviceId},
              'sess-other',
              tstzrange(${startAt}::timestamptz, ${endAt}::timestamptz, '[)'),
              now() + interval '10 minutes')
    `;

    // sched-hold-01: no session (or another session) — busy.
    const strangers = await avail(ws, { dateFrom: date });
    expect(hasStartAt(strangers[0]?.candidates, startAt)).toBe(false);

    // sched-hold-02: the owning session sees its hold as free.
    const own = await avail(ws, {
      dateFrom: date,
      sessionKey: 'sess-other',
    });
    expect(hasStartAt(own[0]?.candidates, startAt)).toBe(true);

    // sched-hold-03: expired holds never block anyone.
    await sqlDirect`
      update public.slot_holds
         set expires_at = now() - interval '1 minute'
       where tenant_id = ${ws.tenantId}
    `;
    const afterExpiry = await avail(ws, { dateFrom: date });
    expect(hasStartAt(afterExpiry[0]?.candidates, startAt)).toBe(true);
  });
});

describe('sched-limit-01 (assert leg): per-client daily limit', () => {
  it('a client already booked that day is refused; another client is not', async () => {
    const ws = await makeWorld({ maxPerClientPerDay: 1 });
    await setupDeliverer(ws, ws.ownerStaffId);
    const bookedClientId = await makeClient(ws);
    const otherClientId = await makeClient(ws);
    const date = await futureLocalDate(ws.timeZone, 7);
    await makeAppointment(ws, {
      staffId: ws.ownerStaffId,
      clientId: bookedClientId,
      startAt: localInstant(date, '09:00', ws.timeZone),
      endAt: localInstant(date, '10:00', ws.timeZone),
    });
    const startAt = localInstant(date, '11:00', ws.timeZone);

    let caught: unknown;
    try {
      await withTenant(ownerInput(ws), (ctx) =>
        assertSlotBookable(ctx, {
          serviceId: ws.serviceId,
          locationId: ws.locationId,
          staffId: ws.ownerStaffId,
          startAt,
          clientId: bookedClientId,
        }),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SlotUnavailableError);
    expect((caught as SlotUnavailableError).code).toBe('SLOT_TAKEN');
    expect((caught as Error).message).toBe('That time was just taken.');

    const asserted = await withTenant(ownerInput(ws), (ctx) =>
      assertSlotBookable(ctx, {
        serviceId: ws.serviceId,
        locationId: ws.locationId,
        staffId: ws.ownerStaffId,
        startAt,
        clientId: otherClientId,
      }),
    );
    expect(asserted.staffProfileId).toBe(ws.ownerStaffId);
    expect(asserted.durationMinutes).toBe(60);
  });
});

describe('sched-q-01/02: query budget and plans', () => {
  it('sched-q-01: getAvailability issues at most 3 statements', async () => {
    const ws = await makeWorld();
    await setupDeliverer(ws, ws.ownerStaffId);
    const date = await futureLocalDate(ws.timeZone, 7);

    const outcome = await withTenant(ownerInput(ws), async (ctx) => {
      let count = 0;
      const countingCtx = {
        ...ctx,
        db: {
          execute: (...args: unknown[]) => {
            count += 1;
            return (ctx.db.execute as (...a: unknown[]) => Promise<unknown>)(
              ...args,
            );
          },
        },
      } as unknown as TenantContext;
      const days = await getAvailability(
        countingCtx,
        {
          tenantId: ws.tenantId,
          locationId: ws.locationId,
          serviceId: ws.serviceId,
          staffIds: [ws.ownerStaffId],
          dateFrom: date,
          dateTo: date,
        },
        { useCache: false },
      );
      return { count, days };
    });
    expect(outcome.days).toHaveLength(1);
    expect(outcome.count).toBeGreaterThanOrEqual(1);
    expect(outcome.count).toBeLessThanOrEqual(3);
  });

  it('sched-q-02: with enable_seqscan=off the answer is unchanged', async () => {
    const ws = await makeWorld();
    await setupDeliverer(ws, ws.ownerStaffId);
    const date = await futureLocalDate(ws.timeZone, 7);
    const control = await avail(ws, { dateFrom: date });

    const scanned = await withTenant(ownerInput(ws), async (ctx) => {
      await ctx.db.execute(sql`set local enable_seqscan = off`);
      return getAvailability(
        ctx,
        {
          tenantId: ws.tenantId,
          locationId: ws.locationId,
          serviceId: ws.serviceId,
          staffIds: [ws.ownerStaffId],
          dateFrom: date,
          dateTo: date,
        },
        { useCache: false },
      );
    });
    expect(scanned[0]?.candidates[0]?.startAt).toBe(
      control[0]?.candidates[0]?.startAt,
    );
    expect(scanned[0]?.candidates.length).toBe(control[0]?.candidates.length);
  });
});

describe('sched-perf-01: 12 staff x 14 days any-staff under 400ms', () => {
  it('measures getAvailability and prints the milliseconds', async () => {
    const ws = await makeWorld();
    await setupDeliverer(ws, ws.ownerStaffId);
    for (let i = 1; i < 12; i += 1) {
      const staffId = await makeStaff(ws, { position: i });
      await setupDeliverer(ws, staffId);
    }
    const dateFrom = await futureLocalDate(ws.timeZone, 7);
    const dateTo = Temporal.PlainDate.from(dateFrom)
      .add({ days: 13 })
      .toString();

    const measured = await withTenant(ownerInput(ws), async (ctx) => {
      const startedAt = performance.now();
      const days = await getAvailability(
        ctx,
        {
          tenantId: ws.tenantId,
          locationId: ws.locationId,
          serviceId: ws.serviceId,
          staffIds: 'any',
          dateFrom,
          dateTo,
        },
        { useCache: false },
      );
      return { days, ms: performance.now() - startedAt };
    });
    // eslint-disable-next-line no-console
    console.log(`sched-perf-01: ${measured.ms.toFixed(1)}ms`);
    expect(measured.days).toHaveLength(14);
    expect(measured.ms).toBeLessThan(400);
  }, 30000);
});

describe('parallel race leg: exclusion constraint decides', () => {
  it('two transactions assert the same slot; exactly one inserts (other 23P01)', async () => {
    const ws = await makeWorld();
    await setupDeliverer(ws, ws.ownerStaffId);
    const firstClientId = await makeClient(ws);
    const secondClientId = await makeClient(ws);
    const date = await futureLocalDate(ws.timeZone, 7);
    const startAt = localInstant(date, '10:00', ws.timeZone);
    const endAt = localInstant(date, '11:00', ws.timeZone);

    // Both transactions must pass assert before either inserts:
    // assert passing twice is by design (it is not the guarantee),
    // the occupancy exclusion is.
    let arrived = 0;
    let releaseBarrier: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    async function attempt(clientId: string): Promise<string> {
      return withTenant(ownerInput(ws), async (ctx) => {
        await assertSlotBookable(ctx, {
          serviceId: ws.serviceId,
          locationId: ws.locationId,
          staffId: ws.ownerStaffId,
          startAt,
          clientId,
        });
        arrived += 1;
        if (arrived === 2) {
          releaseBarrier();
        }
        await barrier;
        await ctx.db.execute(sql`
            insert into public.appointments
              (tenant_id, location_id, service_id, staff_profile_id,
               client_id, start_at, end_at, timezone, duration_minutes,
               service_name, service_price_minor, status, source)
            values (${ws.tenantId}, ${ws.locationId}, ${ws.serviceId},
                    ${ws.ownerStaffId}, ${clientId},
                    ${startAt}::timestamptz, ${endAt}::timestamptz,
                    ${ws.timeZone}, 60, ${ws.serviceName}, 0,
                    'confirmed', 'admin')
          `);
        return 'ok';
      });
    }

    const results = await Promise.allSettled([
      attempt(firstClientId),
      attempt(secondClientId),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason;
    // Loser is refused by the exclusion constraint (23P01) or, when the
    // two inserts deadlock on GiST checks, by deadlock detection
    // (40P01) — both prove exactly-one-wins; handler maps both.
    expect(['23P01', '40P01']).toContain(pgErrorCode(reason));
  }, 30000);
});
