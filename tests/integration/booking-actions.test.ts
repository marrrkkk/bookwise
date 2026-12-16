// Prerequisite: run `npm run db:reset` first (migrations through 0028
// applied). Phase 5 M5 proof for the action layer over the real DB:
// public booking handler cores (lib/actions/booking-handlers.ts, the
// functions behind lib/actions/booking.ts) driven with the REAL
// default deps (slug resolution + privileged runner), and the
// availability-editor member handlers (lib/actions/handlers.ts Phase
// 5 section) driven with fabricated SessionContexts, mirroring
// booking.test.ts world-building.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import {
  previewAvailabilityChangeHandler,
  saveAvailabilityRulesHandler,
  createServiceHandler,
} from '../../lib/actions/handlers';
import {
  previewManageHandler,
  submitBookingHandler,
} from '../../lib/actions/booking-handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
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

const weekdayOf = (date: string): number =>
  Temporal.PlainDate.from(date).dayOfWeek % 7;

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

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `actions-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Actions ${suffix}`,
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

// A second joined staff member + bookable profile (own-path actor).
async function insertStaffMember(
  ws: Workspace,
): Promise<{ memberId: string; userId: string; staffProfileId: string }> {
  const userId = randomUUID();
  const email = `${uniq('staff')}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${userId}, ${email})
  `;
  authUserIds.push(userId);
  const [member] = await sqlDirect<{ id: string }[]>`
    insert into public.members
      (tenant_id, user_id, email, display_name, role, joined_at)
    values (${ws.tenantId}, ${userId}, ${email}, 'Sam Staff', 'staff', now())
    returning id::text as id
  `;
  if (!member) {
    throw new Error('insertStaffMember: no member row');
  }
  const [profile] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id)
    values (${ws.tenantId}, ${member.id})
    returning id::text as id
  `;
  if (!profile) {
    throw new Error('insertStaffMember: no profile row');
  }
  return { memberId: member.id, userId, staffProfileId: profile.id };
}

function staffCtx(
  ws: Workspace,
  member: { memberId: string; userId: string },
): SessionContext {
  return {
    userId: member.userId,
    tenantId: ws.tenantId,
    memberId: member.memberId,
    role: 'staff',
    actorType: 'member',
  };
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

// Same bookable world as booking.test.ts: notice off, location open
// every weekday 00:00-23:59 (UTC), owner assigned with all-week rules.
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

function submitRaw(
  world: BookableWorld,
  startAt: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  return {
    slug: world.slug,
    serviceId: world.serviceId,
    locationId: world.locationId,
    staffId: world.staffId,
    startAt,
    firstName: 'Casey',
    email: `${uniq('client')}@example.test`,
    phone: `+1${suffix}`,
    idempotencyKey: randomUUID(),
    ...extra,
  };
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

describe('submitBookingHandler (public, real slug resolution)', () => {
  it(
    'confirmed submit returns a manage token; the token previews the booking',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);

      const result = await submitBookingHandler({}, submitRaw(world, slot));
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error(`submit failed: ${result.code} ${result.message}`);
      }
      expect(result.data.outcome).toBe('confirmed');
      if (result.data.outcome !== 'confirmed') {
        throw new Error('expected confirmed outcome');
      }
      expect(result.data.manageToken.length).toBeGreaterThan(0);
      expect(result.data.staffProfileId).toBe(world.staffId);

      const [row] = await sqlDirect<{ id: string }[]>`
        select id::text as id from public.appointments
         where id = ${result.data.appointmentId}
           and tenant_id = ${world.tenantId}
      `;
      expect(row?.id).toBe(result.data.appointmentId);

      const preview = await previewManageHandler(
        {},
        { token: result.data.manageToken },
      );
      expect(preview.ok).toBe(true);
      if (!preview.ok) {
        throw new Error(`preview failed: ${preview.code} ${preview.message}`);
      }
      expect(preview.data.appointmentId).toBe(result.data.appointmentId);
      expect(preview.data.status).toBe('confirmed');
      expect(preview.data.feeState).toBe('ready');
      expect(preview.data.outcome.kind).toBe('free');
      expect(preview.data.freeUntil).toBeTruthy();
    },
    TIMEOUT,
  );

  it(
    'idempotent replay: same payload twice returns the same appointment, one row',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const payload = submitRaw(world, atHour(world.date, 10));

      const first = await submitBookingHandler({}, payload);
      const second = await submitBookingHandler({}, payload);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) {
        throw new Error('idempotent submit failed unexpectedly');
      }
      if (
        first.data.outcome !== 'confirmed' ||
        second.data.outcome !== 'confirmed'
      ) {
        throw new Error('expected confirmed outcomes');
      }
      expect(second.data.appointmentId).toBe(first.data.appointmentId);

      const [count] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId}
           and idempotency_key = ${payload.idempotencyKey as string}
      `;
      expect(count?.n).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'slot race: domain-booked slot submitted via handler loses with slot_taken + alternatives',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);

      const booked = await withPrivileged(({ db }) =>
        submitBooking(
          { tenantId: world.tenantId, db },
          {
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            startAt: slot,
            firstName: 'First',
            email: `${uniq('winner')}@example.test`,
            phone: `+1555${randomUUID()
              .replace(/[^0-9]/g, '')
              .slice(0, 7)}`,
            idempotencyKey: randomUUID(),
          },
        ),
      );
      expect(booked.outcome).toBe('confirmed');

      const result = await submitBookingHandler({}, submitRaw(world, slot));
      expect(result.ok).toBe(false);
      if (result.ok) {
        throw new Error('expected the raced submit to lose the slot');
      }
      expect(result.code).toBe('slot_taken');
      expect(result.alternatives?.length).toBeGreaterThanOrEqual(1);
      expect(result.alternatives?.[0]?.startAt).toBeTruthy();
    },
    TIMEOUT,
  );

  it(
    'payment_required: deposit service refuses honestly and creates no appointment',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 1500,
      });

      const result = await submitBookingHandler(
        {},
        submitRaw(world, atHour(world.date, 10)),
      );
      expect(result.ok).toBe(false);
      if (result.ok) {
        throw new Error('expected payment_required refusal');
      }
      expect(result.code).toBe('payment_required');
      expect(result.message).toContain('takes a deposit online');

      const [count] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId}
      `;
      expect(count?.n).toBe(0);
    },
    TIMEOUT,
  );
});

describe('availability editor handlers', () => {
  it(
    'saveAvailabilityRules: owner saves + reads back; other-staff ctx is forbidden; staff saves own',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const weekday = weekdayOf(world.date);
      const otherStaff = await insertStaffMember(world);
      const payloadFor = (staffProfileId: string) => ({
        staffProfileId,
        locationId: world.locationId,
        weekday,
        ranges: [{ start: '09:00', end: '12:00' }],
      });

      const forbidden = await saveAvailabilityRulesHandler(
        { resolveContext: async () => staffCtx(world, otherStaff) },
        payloadFor(world.staffId),
      );
      expect(forbidden.ok).toBe(false);
      if (forbidden.ok) {
        throw new Error('expected other-staff save to be forbidden');
      }
      expect(forbidden.code).toBe('forbidden');

      const saved = await saveAvailabilityRulesHandler(
        { resolveContext: async () => ownerCtx(world) },
        payloadFor(world.staffId),
      );
      expect(saved.ok).toBe(true);
      if (!saved.ok) {
        throw new Error(`owner save failed: ${saved.code} ${saved.message}`);
      }
      expect(saved.data.saved).toBe(1);

      const rows = await sqlDirect<
        Array<{ start_time: string; end_time: string }>
      >`
        select start_time::text as start_time, end_time::text as end_time
          from public.availability_rules
         where tenant_id = ${world.tenantId}
           and staff_profile_id = ${world.staffId}
           and location_id = ${world.locationId}
           and weekday = ${weekday}
         order by start_time asc
      `;
      expect(rows).toEqual([{ start_time: '09:00:00', end_time: '12:00:00' }]);

      const ownSave = await saveAvailabilityRulesHandler(
        { resolveContext: async () => staffCtx(world, otherStaff) },
        {
          ...payloadFor(otherStaff.staffProfileId),
          ranges: [{ start: '08:00', end: '10:00' }],
        },
      );
      expect(ownSave.ok).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'previewAvailabilityChange: an appointment outside the proposed hours is counted',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const slot = atHour(world.date, 10);
      const booked = await withPrivileged(({ db }) =>
        submitBooking(
          { tenantId: world.tenantId, db },
          {
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            startAt: slot,
            firstName: 'Casey',
            email: `${uniq('preview')}@example.test`,
            phone: `+1555${randomUUID()
              .replace(/[^0-9]/g, '')
              .slice(0, 7)}`,
            idempotencyKey: randomUUID(),
          },
        ),
      );
      if (booked.outcome !== 'confirmed') {
        throw new Error(`expected confirmed booking, got ${booked.outcome}`);
      }

      const result = await previewAvailabilityChangeHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          staffProfileId: world.staffId,
          locationId: world.locationId,
          proposedByWeekday: {
            [weekdayOf(world.date)]: [{ start: '13:00', end: '17:00' }],
          },
        },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error(`preview failed: ${result.code} ${result.message}`);
      }
      expect(result.data.affectedCount).toBeGreaterThanOrEqual(1);
      expect(result.data.first[0]?.appointmentId).toBe(booked.appointmentId);
    },
    TIMEOUT,
  );
});
