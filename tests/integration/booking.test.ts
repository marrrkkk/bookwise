// Prerequisite: run `npm run db:reset` first (migrations through 0028
// applied). Phase 5 M4 proof for the booking domain (holds, submit
// transaction, manage tokens) over the real DB, mirroring
// catalog.test.ts workspace-building. Public-path calls run on the
// privileged executor ({tenantId, db}); one leg replays through
// withTenant to prove TenantContext structural compatibility.
import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { createServiceHandler } from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { createHold } from '../../lib/domain/booking/createHold';
import { BookingError } from '../../lib/domain/booking/errors';
import {
  cancelAppointment,
  getManageBooking,
  issueManageToken,
  previewCancellation,
  rescheduleAppointment,
  slotAlternatives,
} from '../../lib/domain/booking/manageBooking';
import type { SubmitResult } from '../../lib/domain/booking/submitBooking';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
import {
  bustAvailabilityCache,
  getAvailability,
} from '../../lib/domain/scheduling/availability';
import { createTenant } from '../../lib/domain/tenancy/createTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

interface Workspace {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

const norm = (instant: string): string =>
  Temporal.Instant.from(instant).toString();

async function deleteTenantWithMembers(id: string): Promise<void> {
  // Appointments/sessions restrict service/staff deletes, so clear them
  // before the tenant cascade (schema-scheduling.test.ts pattern).
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `book-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Booking ${suffix}`,
      timezone: 'UTC',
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
  if (!member || !location) {
    throw new Error('makeWorkspace: owner member/location missing');
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
  };
}

function ownerCtx(ws: Workspace): SessionContext {
  return {
    userId: ws.ownerUserId,
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner',
    actorType: 'member',
  };
}

function tenantInput(ws: Workspace) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

async function ownerStaffProfileId(ws: Workspace): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${ws.ownerMemberId}
  `;
  if (!row) {
    throw new Error('ownerStaffProfileId: no profile');
  }
  return row.id;
}

async function makeService(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const result = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
      ...overrides,
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`makeService failed: ${result.message}`);
  }
  return result.data.serviceId;
}

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
  date: string;
}

// A tenant the engine can offer slots for: notice window off, location
// open every weekday 00:00–23:59 (UTC), the owner staff member assigned
// to the service with a same-hours rule every weekday. Dates are the
// DB's current_date + 2 so no notice window can interfere.
async function setupBookable(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<BookableWorld> {
  await sqlDirect`
    update public.tenants set min_notice_minutes = 0 where id = ${ws.tenantId}
  `;
  const hours = Object.fromEntries(
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [
      day,
      [['00:00', '23:59']],
    ]),
  );
  await sqlDirect`
    update public.locations
       set hours = ${sqlDirect.json(hours)}
     where id = ${ws.locationId}
  `;
  const serviceId = await makeService(ws, overrides);
  const staffId = await ownerStaffProfileId(ws);
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staffId}, ${serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staffId}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) {
    throw new Error('setupBookable: no date returned');
  }
  return { ...ws, serviceId, staffId, date: row.d.slice(0, 10) };
}

const atHour = (date: string, hour: number): string =>
  `${date}T${String(hour).padStart(2, '0')}:00:00Z`;

function clientFields(tag: string): {
  firstName: string;
  email: string;
  phone: string;
} {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  return {
    firstName: 'Casey',
    email: `${tag}-${uniq('client')}@example.test`,
    phone: `+1${suffix}`,
  };
}

function bookPayload(
  world: BookableWorld,
  startAt: string,
  extra: Partial<Parameters<typeof submitBooking>[1]> = {},
): Parameters<typeof submitBooking>[1] {
  return {
    serviceId: world.serviceId,
    locationId: world.locationId,
    staffId: world.staffId,
    startAt,
    ...clientFields('book'),
    idempotencyKey: randomUUID(),
    ...extra,
  };
}

async function book(
  world: BookableWorld,
  payload: Parameters<typeof submitBooking>[1],
): Promise<SubmitResult> {
  return withPrivileged(({ db }) =>
    submitBooking({ tenantId: world.tenantId, db }, payload),
  );
}

function confirmed(
  result: SubmitResult,
): Extract<SubmitResult, { outcome: 'confirmed' }> {
  if (result.outcome !== 'confirmed') {
    throw new Error(`expected confirmed, got ${result.outcome}`);
  }
  return result;
}

function errorCodeOf(error: unknown): string | undefined {
  if (error instanceof BookingError) {
    return error.code;
  }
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

function collectStarts(node: unknown, out: Set<string>): void {
  if (typeof node === 'string') {
    try {
      out.add(norm(node));
    } catch {
      // Plain dates and zone names are not starts.
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectStarts(item, out);
    }
    return;
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (typeof record.startAt === 'string') {
      try {
        out.add(norm(record.startAt));
      } catch {
        // Unparseable startAt: ignore.
      }
      return;
    }
    for (const value of Object.values(record)) {
      collectStarts(value, out);
    }
  }
}

async function availableStarts(
  world: BookableWorld,
  sessionKey: string,
): Promise<string[]> {
  return withPrivileged(async ({ db }) => {
    const days = await getAvailability(
      {
        tenantId: world.tenantId,
        db,
        actorType: 'system',
        role: null,
        memberId: null,
        userId: null,
      },
      {
        tenantId: world.tenantId,
        locationId: world.locationId,
        serviceId: world.serviceId,
        staffIds: [world.staffId],
        dateFrom: world.date,
        dateTo: world.date,
        sessionKey,
      },
    );
    const out = new Set<string>();
    collectStarts(days as unknown, out);
    return [...out];
  });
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

describe('holds (book-27/book-28)', () => {
  it(
    'book-27: a hold hides the slot from other sessions, not its own; deleting the hold releases it',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);

      const hold = await withPrivileged(({ db }) =>
        createHold(
          { tenantId: world.tenantId, db },
          {
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            startAt: slot,
            sessionKey: 'session-a',
          },
        ),
      );
      expect(hold.staffProfileId).toBe(world.staffId);
      expect(hold.expiresAt).toBeTruthy();

      expect(await availableStarts(world, 'session-b')).not.toContain(
        norm(slot),
      );
      expect(await availableStarts(world, 'session-a')).toContain(norm(slot));

      // Release = delete the hold row (no domain release fn this phase);
      // bust the cache as the domain release path would.
      await sqlDirect`delete from public.slot_holds where id = ${hold.holdId}`;
      bustAvailabilityCache(world.tenantId);
      expect(await availableStarts(world, 'session-b')).toContain(norm(slot));
    },
    TIMEOUT,
  );

  it(
    'book-27: submit consumes the matching hold',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);
      await withPrivileged(({ db }) =>
        createHold(
          { tenantId: world.tenantId, db },
          {
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            startAt: slot,
            sessionKey: 'session-a',
          },
        ),
      );

      const result = confirmed(
        await book(
          world,
          bookPayload(world, slot, { sessionKey: 'session-a' }),
        ),
      );
      expect(result.staffProfileId).toBe(world.staffId);

      const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.slot_holds
       where tenant_id = ${world.tenantId} and session_key = 'session-a'
    `;
      expect(count?.n).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'book-28: an expired hold does not block submit',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);
      await sqlDirect`
      insert into public.slot_holds
        (tenant_id, staff_profile_id, service_id, session_key, occupancy, expires_at)
      values (${world.tenantId}, ${world.staffId}, ${world.serviceId}, 'stale',
              tstzrange(${slot}::timestamptz, ${atHour(world.date, 11)}::timestamptz, '[)'),
              now() - interval '1 minute')
    `;

      const result = confirmed(
        await book(world, bookPayload(world, slot, { sessionKey: 'fresh' })),
      );
      expect(result.appointmentId).toBeTruthy();
    },
    TIMEOUT,
  );
});

describe('submit transaction (book-29/book-30/book-31/book-32)', () => {
  it(
    'book-29: same idempotency key returns the same appointment, one row',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const payload = bookPayload(world, atHour(world.date, 10));

      const first = confirmed(await book(world, payload));
      const second = confirmed(await book(world, payload));
      expect(second.appointmentId).toBe(first.appointmentId);

      // The TenantContext (withTenant) replay path is structurally the
      // same BookingContext: it must resolve identically.
      const replayed = await withTenant(tenantInput(world), async (ctx) =>
        submitBooking(ctx, payload),
      );
      expect(confirmed(replayed).appointmentId).toBe(first.appointmentId);

      const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.appointments
       where tenant_id = ${world.tenantId}
         and idempotency_key = ${payload.idempotencyKey}
    `;
      expect(count?.n).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'book-30: public submit snapshots the policy (v1 auto-created) and agreement',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const result = confirmed(
        await book(world, bookPayload(world, atHour(world.date, 10))),
      );

      const [row] = await sqlDirect<
        Array<{
          policy_version_id: string | null;
          policy_agreement: {
            policyVersionId: string;
            termsHash: string;
            acceptedAt: string;
          } | null;
        }>
      >`
      select policy_version_id::text as policy_version_id, policy_agreement
        from public.appointments where id = ${result.appointmentId}
    `;
      expect(row?.policy_version_id).toBeTruthy();
      expect(row?.policy_agreement?.policyVersionId).toBe(
        row?.policy_version_id,
      );
      expect(row?.policy_agreement?.termsHash).toBeTruthy();
      expect(row?.policy_agreement?.acceptedAt).toBeTruthy();

      const [policy] = await sqlDirect<{ version: number }[]>`
      select version from public.cancellation_policies
       where tenant_id = ${world.tenantId}
    `;
      expect(policy?.version).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'book-31: guest booking refused for public source; admin source still books',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await sqlDirect`
      update public.tenants set allow_guest_booking = false
       where id = ${world.tenantId}
    `;

      const refused = await book(
        world,
        bookPayload(world, atHour(world.date, 10)),
      );
      expect(refused.outcome).toBe('guest_booking_disabled');
      const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.appointments
       where tenant_id = ${world.tenantId}
    `;
      expect(count?.n).toBe(0);

      const admin = confirmed(
        await book(
          world,
          bookPayload(world, atHour(world.date, 11), { source: 'admin' }),
        ),
      );
      expect(admin.appointmentId).toBeTruthy();
    },
    TIMEOUT,
  );

  it(
    'book-32: a blocked client cannot book',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const blocked = clientFields('blocked');
      await sqlDirect`
      insert into public.clients
        (tenant_id, first_name, email, phone, is_blocked)
      values (${world.tenantId}, 'Blocked', ${blocked.email}, ${blocked.phone}, true)
    `;

      let caught: unknown;
      try {
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 10),
          ...blocked,
          idempotencyKey: randomUUID(),
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect(errorCodeOf(caught)).toBe('CONFLICT');
      expect((caught as Error).message).toContain('can no longer book online');

      const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.appointments
       where tenant_id = ${world.tenantId}
    `;
      expect(count?.n).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'parallel submits for one slot: exactly one confirmed, the loser is refused with alternatives',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);

      const settled = await Promise.allSettled([
        book(world, bookPayload(world, slot)),
        book(world, bookPayload(world, slot)),
      ]);
      const fulfilled = settled.filter((s) => s.status === 'fulfilled');
      const rejected = settled.filter((s) => s.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (fulfilled[0]?.status === 'fulfilled') {
        expect(fulfilled[0].value.outcome).toBe('confirmed');
      }
      if (rejected[0]?.status === 'rejected') {
        expect(['SLOT_TAKEN', '23P01']).toContain(
          errorCodeOf(rejected[0].reason),
        );
      }

      const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.appointments
       where tenant_id = ${world.tenantId} and start_at = ${slot}::timestamptz
    `;
      expect(count?.n).toBe(1);

      const alternatives = await withPrivileged(({ db }) =>
        slotAlternatives(
          { tenantId: world.tenantId, db },
          {
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            startAt: slot,
          },
        ),
      );
      expect(alternatives.length).toBeGreaterThan(0);
      expect(alternatives.map((a) => norm(a.startAt))).not.toContain(
        norm(slot),
      );
    },
    TIMEOUT,
  );
});

describe('cancel and reschedule', () => {
  it(
    'cancel frees the slot; a second cancel conflicts',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);
      const first = confirmed(await book(world, bookPayload(world, slot)));

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          first.appointmentId,
          'client',
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');

      const again = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          first.appointmentId,
          'client',
        ),
      );
      expect(again.outcome).toBe('conflict');

      const rebooked = confirmed(await book(world, bookPayload(world, slot)));
      expect(rebooked.appointmentId).not.toBe(first.appointmentId);
    },
    TIMEOUT,
  );

  it(
    'reschedule into a taken slot throws and leaves the old appointment untouched; a free slot moves it',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const moving = confirmed(
        await book(world, bookPayload(world, atHour(world.date, 10))),
      );
      confirmed(await book(world, bookPayload(world, atHour(world.date, 11))));

      let caught: unknown;
      try {
        await withPrivileged(({ db }) =>
          rescheduleAppointment(
            { tenantId: world.tenantId, db },
            moving.appointmentId,
            { newStartAt: atHour(world.date, 11) },
          ),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeTruthy();
      expect(['SLOT_TAKEN', '23P01']).toContain(errorCodeOf(caught));

      const [after] = await sqlDirect<{ status: string }[]>`
      select status::text as status from public.appointments
       where id = ${moving.appointmentId}
    `;
      expect(after?.status).toBe('confirmed');
      const [total] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.appointments
       where tenant_id = ${world.tenantId}
    `;
      expect(total?.n).toBe(2);

      const moved = await withPrivileged(({ db }) =>
        rescheduleAppointment(
          { tenantId: world.tenantId, db },
          moving.appointmentId,
          { newStartAt: atHour(world.date, 12) },
        ),
      );
      expect(moved.outcome).toBe('rescheduled');
      if (moved.outcome !== 'rescheduled') {
        throw new Error('expected rescheduled outcome');
      }
      const [oldRow] = await sqlDirect<
        Array<{ status: string; rescheduled_to_id: string | null }>
      >`
      select status::text as status, rescheduled_to_id::text as rescheduled_to_id
        from public.appointments where id = ${moving.appointmentId}
    `;
      expect(oldRow?.status).toBe('rescheduled');
      expect(oldRow?.rescheduled_to_id).toBe(moved.newAppointmentId);
      const [newRow] = await sqlDirect<
        Array<{ status: string; start_at: string }>
      >`
      select status::text as status,
             to_char(start_at at time zone 'UTC',
                     'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_at
        from public.appointments where id = ${moved.newAppointmentId}
    `;
      expect(newRow?.status).toBe('confirmed');
      expect(norm(newRow?.start_at ?? '')).toBe(norm(atHour(world.date, 12)));
    },
    TIMEOUT,
  );
});

describe('class seats', () => {
  it(
    'capacity 2: two seats confirm, the third returns class_full',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        kind: 'class',
        capacity: 2,
      });
      const [session] = await sqlDirect<{ id: string }[]>`
      insert into public.class_sessions
        (tenant_id, service_id, staff_profile_id, location_id,
         start_at, end_at, timezone, capacity)
      values (${world.tenantId}, ${world.serviceId}, ${world.staffId},
              ${world.locationId}, ${atHour(world.date, 10)},
              ${atHour(world.date, 11)}, 'UTC', 2)
      returning id
    `;
      if (!session) {
        throw new Error('class session insert returned no row');
      }
      const seat = (extra: Partial<Parameters<typeof submitBooking>[1]> = {}) =>
        bookPayload(world, atHour(world.date, 10), {
          classSessionId: session.id,
          ...extra,
        });

      expect(confirmed(await book(world, seat())).appointmentId).toBeTruthy();
      expect(confirmed(await book(world, seat())).appointmentId).toBeTruthy();

      const third = await book(world, seat());
      expect(third.outcome).toBe('class_full');

      const [attendees] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.class_attendees
       where class_session_id = ${session.id} and status <> 'cancelled'
    `;
      expect(attendees?.n).toBe(2);
    },
    TIMEOUT,
  );
});

describe('manage tokens', () => {
  it(
    'issue → read round-trips; wrong and expired tokens read null; preview math uses the stored policy',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);
      const booked = confirmed(await book(world, bookPayload(world, slot)));

      const issued = await withPrivileged(({ db }) =>
        issueManageToken(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(issued.token.length).toBeGreaterThan(0);
      expect(Temporal.Instant.from(issued.expiresAt).epochNanoseconds).toBe(
        // Instant.add rejects date units; 30 days + the 60m service as minutes.
        Temporal.Instant.from(slot).add({ minutes: 60 + 43200 })
          .epochNanoseconds,
      );

      const view = await withPrivileged(({ db }) =>
        getManageBooking({ tenantId: world.tenantId, db }, issued.token),
      );
      expect(view?.appointmentId).toBe(booked.appointmentId);
      expect(view?.status).toBe('confirmed');
      expect(view?.priceMinor).toBe(4500);
      expect(view?.policyFreeCancelHours).toBe(24);

      const wrong = await withPrivileged(({ db }) =>
        getManageBooking({ tenantId: world.tenantId, db }, 'not-a-real-token'),
      );
      expect(wrong).toBeNull();

      const expiredPlain = 'expired-token';
      const expiredHash = createHash('sha256')
        .update(expiredPlain)
        .digest('hex');
      await sqlDirect`
      insert into public.appointment_manage_tokens
        (tenant_id, appointment_id, token_hash, expires_at)
      values (${world.tenantId}, ${booked.appointmentId}, ${expiredHash},
              now() - interval '1 day')
    `;
      const expired = await withPrivileged(({ db }) =>
        getManageBooking({ tenantId: world.tenantId, db }, expiredPlain),
      );
      expect(expired).toBeNull();

      const preview = await withPrivileged(({ db }) =>
        previewCancellation(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(preview.feeState).toBe('ready');
      expect(preview.outcome).toEqual({ kind: 'free' });
      expect(preview.freeUntil).toBeTruthy();
      expect(
        Temporal.Instant.from(preview.freeUntil ?? '').epochNanoseconds,
      ).toBe(
        Temporal.Instant.from(slot).subtract({ hours: 24 }).epochNanoseconds,
      );
    },
    TIMEOUT,
  );
});
