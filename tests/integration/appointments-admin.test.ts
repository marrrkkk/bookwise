// Prerequisite: run `npm run db:reset` first (migrations through 0029
// applied, incl. the C1 state machine). Phase 6 C2 proof for the admin
// appointment domain + member handlers over the real DB, mirroring
// booking.test.ts world helpers (UTC all-day location, owner staff,
// min_notice 0, dates at current_date + 2).
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import {
  addServiceToAppointmentHandler,
  cancelAppointmentHandler,
  cancelClassSessionHandler,
  createAppointmentHandler,
  createClassSessionHandler,
  createSeriesHandler,
  createServiceHandler,
  createWalkInHandler,
  getAppointmentTransitionsHandler,
  moveAppointmentHandler,
  searchClientsHandler,
  setAppointmentNotesHandler,
  shortenAppointmentHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { cancelAppointment } from '../../lib/domain/booking/manageBooking';
import type { SubmitBookingPayload } from '../../lib/domain/booking/submitBooking';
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

interface StaffMember {
  userId: string;
  memberId: string;
  staffId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

const norm = (instant: string): string =>
  Temporal.Instant.from(instant).toString();

const atHour = (date: string, hour: number): string =>
  `${date}T${String(hour).padStart(2, '0')}:00:00Z`;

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
  const ownerEmail = `appt-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Appointments ${suffix}`,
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

function staffCtx(ws: Workspace, member: StaffMember): SessionContext {
  return {
    userId: member.userId,
    tenantId: ws.tenantId,
    memberId: member.memberId,
    role: 'staff',
    actorType: 'member',
  };
}

async function profileIdForMember(memberId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles where member_id = ${memberId}
  `;
  if (!row) throw new Error('profileIdForMember: no profile');
  return row.id;
}

async function makeStaffMember(ws: Workspace): Promise<StaffMember> {
  const suffix = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const email = `appt-staff-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${userId}, ${email})
  `;
  authUserIds.push(userId);
  const [member] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${ws.tenantId}, ${userId}, ${email}, 'Sam Staff', 'staff')
    returning id::text as id
  `;
  if (!member) throw new Error('makeStaffMember: insert returned no member');
  const [profile] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id, position)
    values (${ws.tenantId}, ${member.id}, 5)
    returning id::text as id
  `;
  if (!profile) throw new Error('makeStaffMember: insert returned no profile');
  return { userId, memberId: member.id, staffId: profile.id };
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

async function assignAndRules(
  ws: Workspace,
  staffId: string,
  serviceId: string,
  from: string,
  to: string,
): Promise<void> {
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staffId}, ${serviceId}, ${ws.tenantId})
    on conflict do nothing
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staffId}, ${ws.locationId}, ${weekday}, ${from}, ${to})
      on conflict do nothing
    `;
  }
}

async function baseDate(): Promise<string> {
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) throw new Error('baseDate: no date returned');
  return row.d.slice(0, 10);
}

async function openLocationAllDay(ws: Workspace): Promise<void> {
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
    update public.locations set hours = ${sqlDirect.json(hours)}
     where id = ${ws.locationId}
  `;
}

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
  date: string;
}

async function setupBookable(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<BookableWorld> {
  await openLocationAllDay(ws);
  const serviceId = await makeService(ws, overrides);
  const staffId = await profileIdForMember(ws.ownerMemberId);
  await assignAndRules(ws, staffId, serviceId, '00:00', '23:59');
  return { ...ws, serviceId, staffId, date: await baseDate() };
}

interface NarrowWorld extends Workspace {
  serviceId: string;
  staffMember: StaffMember;
  date: string;
}

// Owner world where a second staff member works 09:00-17:00 only.
async function setupNarrowWorld(): Promise<NarrowWorld> {
  const ws = await makeWorkspace();
  await openLocationAllDay(ws);
  const serviceId = await makeService(ws);
  const staffMember = await makeStaffMember(ws);
  await assignAndRules(ws, staffMember.staffId, serviceId, '09:00', '17:00');
  return { ...ws, serviceId, staffMember, date: await baseDate() };
}

function clientLite(tag: string): {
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

interface AdminBookingData {
  appointmentId: string;
  staffProfileId: string;
  startAt: string;
  endAt: string;
  isOverride: boolean;
}

async function bookAdmin(
  world: BookableWorld,
  startAt: string,
  extra: Record<string, unknown> = {},
): Promise<AdminBookingData> {
  const result = await createAppointmentHandler(
    { resolveContext: async () => ownerCtx(world) },
    {
      client: clientLite('admin'),
      serviceId: world.serviceId,
      locationId: world.locationId,
      staffId: world.staffId,
      startAt,
      idempotencyKey: randomUUID(),
      ...extra,
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`bookAdmin failed: ${result.message}`);
  return result.data;
}

async function bookPublic(
  world: BookableWorld,
  startAt: string,
): Promise<string> {
  const payload: SubmitBookingPayload = {
    serviceId: world.serviceId,
    locationId: world.locationId,
    staffId: world.staffId,
    startAt,
    ...clientLite('seriesblock'),
    idempotencyKey: randomUUID(),
  };
  const result = await withPrivileged(({ db }) =>
    submitBooking({ tenantId: world.tenantId, db }, payload),
  );
  if (result.outcome !== 'confirmed') {
    throw new Error(`bookPublic: expected confirmed, got ${result.outcome}`);
  }
  return result.appointmentId;
}

async function appointmentRow(id: string): Promise<{
  status: string;
  duration_minutes: number;
  price_minor: number;
  start_at: string;
  end_at: string;
  is_override: boolean;
  rescheduled_to_id: string | null;
  series_id: string | null;
}> {
  const [row] = await sqlDirect<
    Array<{
      status: string;
      duration_minutes: number;
      price_minor: number;
      start_at: string;
      end_at: string;
      is_override: boolean;
      rescheduled_to_id: string | null;
      series_id: string | null;
    }>
  >`
    select status::text as status, duration_minutes,
           service_price_minor::int as price_minor,
           to_char(start_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SSZ') as start_at,
           to_char(end_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SSZ') as end_at,
           is_override, rescheduled_to_id::text as rescheduled_to_id,
           series_id::text as series_id
      from public.appointments where id = ${id}
  `;
  if (!row) throw new Error(`appointmentRow: missing ${id}`);
  return row;
}

async function countAppointments(world: Workspace): Promise<number> {
  const [row] = await sqlDirect<{ n: number }[]>`
    select count(*)::int as n from public.appointments
     where tenant_id = ${world.tenantId}
  `;
  return row?.n ?? 0;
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

describe('move conflict leaves the day unchanged (cal-24)', () => {
  it(
    'cal-24: moving into an occupied slot fails and writes nothing',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const moving = await bookAdmin(world, atHour(world.date, 10));
      const blocker = await bookAdmin(world, atHour(world.date, 11));

      const result = await moveAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          appointmentId: moving.appointmentId,
          newStartAt: atHour(world.date, 11),
        },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(['conflict', 'slot_taken']).toContain(result.code);
      }

      const after = await appointmentRow(moving.appointmentId);
      expect(after.status).toBe('confirmed');
      expect(norm(after.start_at)).toBe(norm(atHour(world.date, 10)));
      expect((await appointmentRow(blocker.appointmentId)).status).toBe(
        'confirmed',
      );
      expect(await countAppointments(world)).toBe(2);
      const [rescheduled] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId} and status = 'rescheduled'
      `;
      expect(rescheduled?.n).toBe(0);
    },
    TIMEOUT,
  );
});

describe('hours override (cal-25, O9)', () => {
  it(
    'cal-25: staff override refused; manager override books is_override; occupied override still refused',
    async () => {
      const world = await setupNarrowWorld();
      const early = atHour(world.date, 3);
      const lite = clientLite('override');

      const staffAttempt = await createAppointmentHandler(
        { resolveContext: async () => staffCtx(world, world.staffMember) },
        {
          client: lite,
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffMember.staffId,
          startAt: early,
          isOverride: true,
          overrideReason: 'Client requested an early start',
          idempotencyKey: randomUUID(),
        },
      );
      expect(staffAttempt.ok).toBe(false);
      if (!staffAttempt.ok) expect(staffAttempt.code).toBe('forbidden');

      const manager = await createAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: lite,
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffMember.staffId,
          startAt: early,
          isOverride: true,
          overrideReason: 'Client requested an early start',
          idempotencyKey: randomUUID(),
        },
      );
      expect(manager.ok).toBe(true);
      if (!manager.ok)
        throw new Error(`manager override failed: ${manager.message}`);
      expect(manager.data.isOverride).toBe(true);
      expect(
        (await appointmentRow(manager.data.appointmentId)).is_override,
      ).toBe(true);

      const occupied = await createAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: clientLite('override2'),
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffMember.staffId,
          startAt: early,
          isOverride: true,
          overrideReason: 'Double-book anyway',
          idempotencyKey: randomUUID(),
        },
      );
      expect(occupied.ok).toBe(false);
      if (!occupied.ok) expect(occupied.code).toBe('conflict');
      expect(await countAppointments(world)).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'O9: manager override without a reason is a validation failure',
    async () => {
      const world = await setupNarrowWorld();
      const result = await createAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: clientLite('noreason'),
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffMember.staffId,
          startAt: atHour(world.date, 4),
          isOverride: true,
          idempotencyKey: randomUUID(),
        },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('validation_failed');
      expect(await countAppointments(world)).toBe(0);
    },
    TIMEOUT,
  );
});

describe('walk-in (O6)', () => {
  it(
    'O6: walk-in creates the client and an in_progress appointment at now()',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const result = await createWalkInHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: { firstName: 'Wendy', phone: '+15551234567' },
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
        },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`walk-in failed: ${result.message}`);

      const [row] = await sqlDirect<
        Array<{
          status: string;
          source: string;
          checked_in_at: string | null;
          confirmed_at: string | null;
        }>
      >`
        select status::text as status, source::text as source,
               checked_in_at::text as checked_in_at,
               confirmed_at::text as confirmed_at
          from public.appointments where id = ${result.data.appointmentId}
      `;
      expect(row?.status).toBe('in_progress');
      expect(row?.source).toBe('walk_in');
      expect(row?.checked_in_at).toBeTruthy();
      expect(row?.confirmed_at).toBeTruthy();

      const [client] = await sqlDirect<{ first_name: string }[]>`
        select first_name from public.clients
         where tenant_id = ${world.tenantId} and phone = '+15551234567'
      `;
      expect(client?.first_name).toBe('Wendy');
    },
    TIMEOUT,
  );
});

describe('add-service and shorten (Ruling 5, L14)', () => {
  it(
    'add-service happy path: new row extends duration+price, old rescheduled',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const extraServiceId = await makeService(world, {
        durationMinutes: 30,
        priceMajor: '10.00',
      });
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${world.staffId}, ${extraServiceId}, ${world.tenantId})
      `;
      const booked = await bookAdmin(world, atHour(world.date, 10));

      const result = await addServiceToAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId, serviceId: extraServiceId },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`add-service failed: ${result.message}`);

      const fresh = await appointmentRow(result.data.newAppointmentId);
      expect(fresh.duration_minutes).toBe(90);
      expect(fresh.price_minor).toBe(5500);
      expect(norm(fresh.end_at)).toBe(
        norm(atHour(world.date, 11).replace(':00:00Z', ':30:00Z')),
      );
      const stale = await appointmentRow(booked.appointmentId);
      expect(stale.status).toBe('rescheduled');
      expect(stale.rescheduled_to_id).toBe(result.data.newAppointmentId);
    },
    TIMEOUT,
  );

  it(
    'L14: add-service pushing into the next appointment conflicts with its id',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const extraServiceId = await makeService(world, {
        durationMinutes: 30,
        priceMajor: '10.00',
      });
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${world.staffId}, ${extraServiceId}, ${world.tenantId})
      `;
      const first = await bookAdmin(world, atHour(world.date, 10));
      const next = await bookAdmin(world, atHour(world.date, 11));

      const result = await addServiceToAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: first.appointmentId, serviceId: extraServiceId },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('conflict');
        const details = result.details as
          { nextAppointmentId?: string } | undefined;
        expect(details?.nextAppointmentId).toBe(next.appointmentId);
      }
      const after = await appointmentRow(first.appointmentId);
      expect(after.status).toBe('confirmed');
      expect(after.duration_minutes).toBe(60);
      expect(await countAppointments(world)).toBe(2);
    },
    TIMEOUT,
  );

  it(
    'shorten: new row ends earlier at the same price, old rescheduled',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await bookAdmin(world, atHour(world.date, 10));

      const result = await shortenAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          appointmentId: booked.appointmentId,
          newEndAt: atHour(world.date, 10).replace(':00:00Z', ':30:00Z'),
        },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`shorten failed: ${result.message}`);

      const fresh = await appointmentRow(result.data.newAppointmentId);
      expect(fresh.duration_minutes).toBe(30);
      expect(fresh.price_minor).toBe(4500);
      expect((await appointmentRow(booked.appointmentId)).status).toBe(
        'rescheduled',
      );
    },
    TIMEOUT,
  );
});

describe('notes split', () => {
  it(
    'client and internal notes update independently; null clears',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await bookAdmin(world, atHour(world.date, 10), {
        clientNote: 'Prefers a quiet chair',
        internalNote: 'VIP flag',
      });

      const updated = await setAppointmentNotesHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          appointmentId: booked.appointmentId,
          internalNote: 'Updated internal',
        },
      );
      expect(updated.ok).toBe(true);

      const [row] = await sqlDirect<
        Array<{ client_note: string | null; internal_note: string | null }>
      >`
        select client_note, internal_note from public.appointments
         where id = ${booked.appointmentId}
      `;
      expect(row?.client_note).toBe('Prefers a quiet chair');
      expect(row?.internal_note).toBe('Updated internal');

      const cleared = await setAppointmentNotesHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId, clientNote: null },
      );
      expect(cleared.ok).toBe(true);
      const [after] = await sqlDirect<{ client_note: string | null }[]>`
        select client_note from public.appointments
         where id = ${booked.appointmentId}
      `;
      expect(after?.client_note).toBeNull();
    },
    TIMEOUT,
  );
});

describe('series (Ruling 2)', () => {
  it(
    'all-or-nothing: one blocked occurrence inserts zero series rows',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const secondDate = Temporal.PlainDate.from(world.date)
        .add({ weeks: 1 })
        .toString();
      await bookPublic(world, atHour(secondDate, 10));

      const result = await createSeriesHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: clientLite('series'),
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          firstStartAt: atHour(world.date, 10),
          everyWeeks: 1,
          count: 3,
        },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('conflict');
        const details = result.details as
          { conflicts?: Array<{ date: string }> } | undefined;
        expect(details?.conflicts?.map((c) => c.date)).toContain(secondDate);
      }
      expect(await countAppointments(world)).toBe(1);
      const [seriesRows] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId} and series_id is not null
      `;
      expect(seriesRows?.n).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'book-available-only: the conflict-free subset shares one series_id',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const secondDate = Temporal.PlainDate.from(world.date)
        .add({ weeks: 1 })
        .toString();
      await bookPublic(world, atHour(secondDate, 10));

      const result = await createSeriesHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: clientLite('seriesopen'),
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          firstStartAt: atHour(world.date, 10),
          everyWeeks: 1,
          count: 3,
          bookAvailableOnly: true,
        },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`series failed: ${result.message}`);
      expect(result.data.created).toHaveLength(2);
      expect(result.data.skipped).toHaveLength(1);

      const [seriesRows] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId}
           and series_id = ${result.data.seriesId}
      `;
      expect(seriesRows?.n).toBe(2);
    },
    TIMEOUT,
  );
});

describe('class sessions (Ruling 4, L13)', () => {
  it(
    'create + cancel cascade: attendee appointment and seat are cancelled',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        kind: 'class',
        capacity: 2,
      });
      const session = await createClassSessionHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          serviceId: world.serviceId,
          staffProfileId: world.staffId,
          locationId: world.locationId,
          startAt: atHour(world.date, 10),
          endAt: atHour(world.date, 11),
          capacity: 2,
        },
      );
      expect(session.ok).toBe(true);
      if (!session.ok) throw new Error(`session failed: ${session.message}`);

      const seat = await createAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          client: clientLite('classseat'),
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          classSessionId: session.data.classSessionId,
          startAt: atHour(world.date, 10),
          idempotencyKey: randomUUID(),
        },
      );
      expect(seat.ok).toBe(true);
      if (!seat.ok) throw new Error(`seat failed: ${seat.message}`);

      const cancelled = await cancelClassSessionHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          classSessionId: session.data.classSessionId,
          reason: 'Instructor ill',
        },
      );
      expect(cancelled.ok).toBe(true);
      if (!cancelled.ok) throw new Error(`cancel failed: ${cancelled.message}`);
      expect(cancelled.data.cancelled).toBe(1);

      const [sessionRow] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.class_sessions
         where id = ${session.data.classSessionId}
      `;
      expect(sessionRow?.status).toBe('cancelled');
      expect((await appointmentRow(seat.data.appointmentId)).status).toBe(
        'cancelled',
      );
      const [attendee] = await sqlDirect<{ status: string }[]>`
        select status from public.class_attendees
         where appointment_id = ${seat.data.appointmentId}
      `;
      expect(attendee?.status).toBe('cancelled');
    },
    TIMEOUT,
  );

  it(
    'L13: one attendee cancels via cancelAppointment, session stays and the seat frees',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        kind: 'class',
        capacity: 2,
      });
      const session = await createClassSessionHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          serviceId: world.serviceId,
          staffProfileId: world.staffId,
          locationId: world.locationId,
          startAt: atHour(world.date, 10),
          endAt: atHour(world.date, 11),
          capacity: 1,
        },
      );
      expect(session.ok).toBe(true);
      if (!session.ok) throw new Error(`session failed: ${session.message}`);

      const seatFor = (tag: string) =>
        createAppointmentHandler(
          { resolveContext: async () => ownerCtx(world) },
          {
            client: clientLite(tag),
            serviceId: world.serviceId,
            locationId: world.locationId,
            staffId: world.staffId,
            classSessionId: session.data.classSessionId,
            startAt: atHour(world.date, 10),
            idempotencyKey: randomUUID(),
          },
        );

      const first = await seatFor('l13a');
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error(`first seat failed: ${first.message}`);

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          first.data.appointmentId,
          'business',
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');

      const [sessionRow] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.class_sessions
         where id = ${session.data.classSessionId}
      `;
      expect(sessionRow?.status).toBe('confirmed');
      const [attendee] = await sqlDirect<{ status: string }[]>`
        select status from public.class_attendees
         where appointment_id = ${first.data.appointmentId}
      `;
      expect(attendee?.status).toBe('cancelled');

      const second = await seatFor('l13b');
      expect(second.ok).toBe(true);
    },
    TIMEOUT,
  );
});

describe('search, transitions, own-scoping', () => {
  it(
    'searchClients: exact email hit in the top 5; empty query returns []',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const lite = clientLite('search');
      await bookAdmin(world, atHour(world.date, 10), { client: lite });

      const hit = await searchClientsHandler(
        { resolveContext: async () => ownerCtx(world) },
        { query: lite.email },
      );
      expect(hit.ok).toBe(true);
      if (!hit.ok) throw new Error(`search failed: ${hit.message}`);
      expect(hit.data.clients.map((c) => c.email)).toContain(lite.email);

      const empty = await searchClientsHandler(
        { resolveContext: async () => ownerCtx(world) },
        { query: '   ' },
      );
      expect(empty.ok).toBe(true);
      if (empty.ok) expect(empty.data.clients).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    'transitions handler: check-in is offered for an in-window confirmed row',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const [nowRow] = await sqlDirect<{ next_hour: string }[]>`
        select to_char((date_trunc('hour', now()) + interval '1 hour')
                       at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS"Z"') as next_hour
      `;
      if (!nowRow) throw new Error('transitions: no next hour');
      const booked = await bookAdmin(world, nowRow.next_hour);

      const result = await getAppointmentTransitionsHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`transitions failed: ${result.message}`);
      const checkIn = result.data.transitions.find(
        (t) => t.to === 'in_progress',
      );
      expect(checkIn).toBeTruthy();
      expect(checkIn).toHaveProperty('availableFrom');
    },
    TIMEOUT,
  );

  it(
    "own-scoping: staff cancelling another staff member's appointment is forbidden",
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const staffMember = await makeStaffMember(world);
      const booked = await bookAdmin(world, atHour(world.date, 10));

      const result = await cancelAppointmentHandler(
        { resolveContext: async () => staffCtx(world, staffMember) },
        { appointmentId: booked.appointmentId, reason: 'Not mine' },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('forbidden');
      expect((await appointmentRow(booked.appointmentId)).status).toBe(
        'confirmed',
      );
    },
    TIMEOUT,
  );
});
