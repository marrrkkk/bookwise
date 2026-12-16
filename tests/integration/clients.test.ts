// Prerequisite: run `npm run db:reset` first (migrations through 0031
// applied). Phase 7 F2 proof for the clients domain + member
// handlers over the real DB, mirroring booking.test.ts world helpers
// (owner workspace via createTenant, UTC all-day location, owner
// staff, min_notice 0, dates at current_date + 2). Dedupe legs run
// through submitBooking on the privileged executor; merge/anonymise/
// list/notes legs run the clients domain under withTenant, with
// appointments inserted directly (source admin, frozen snapshots).
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  addClientNoteHandler,
  anonymiseClientHandler,
  createServiceHandler,
  getClientDetailHandler,
  linkClientAccountHandler,
  listClientsHandler,
  loadClientDetailData,
  loadClientsPageData,
  mergeClientsHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { ensureClient } from '../../lib/domain/booking/clients';
import { BookingError } from '../../lib/domain/booking/errors';
import type { SubmitResult } from '../../lib/domain/booking/submitBooking';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
import {
  addClientNote,
  deleteClientNote,
} from '../../lib/domain/clients/notes';
import {
  createClient,
  setClientBlocked,
  updateClient,
  type CreateClientInput,
} from '../../lib/domain/clients/admin';
import { getClientDetail } from '../../lib/domain/clients/detail';
import { listClients } from '../../lib/domain/clients/list';
import type { TenantContext } from '../../lib/domain/tenancy/context';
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

interface SimpleWorld extends Workspace {
  serviceId: string;
  staffId: string;
}

interface BookableWorld extends SimpleWorld {
  date: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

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
  const ownerEmail = `clients-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Clients ${suffix}`,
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

function ownerTenantInput(ws: Workspace) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

async function withOwner<T>(
  ws: Workspace,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  return withTenant(ownerTenantInput(ws), fn);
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

async function makeService(ws: Workspace): Promise<string> {
  const result = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`makeService failed: ${result.message}`);
  }
  return result.data.serviceId;
}

async function setupSimple(): Promise<SimpleWorld> {
  const ws = await makeWorkspace();
  const serviceId = await makeService(ws);
  const staffId = await ownerStaffProfileId(ws);
  return { ...ws, serviceId, staffId };
}

async function setupBookable(): Promise<BookableWorld> {
  const ws = await setupSimple();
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
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${ws.staffId}, ${ws.serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${ws.staffId}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) {
    throw new Error('setupBookable: no date returned');
  }
  return { ...ws, date: row.d.slice(0, 10) };
}

function contact(tag: string): {
  firstName: string;
  email: string;
  phone: string;
} {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .padEnd(10, '7')
    .slice(0, 10);
  return {
    firstName: 'Casey',
    email: `${tag}-${uniq('client')}@example.test`,
    phone: `+1${suffix}`,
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

function confirmed(result: SubmitResult): Extract<SubmitResult, { outcome: 'confirmed' }> {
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

async function clientIdOfAppointment(appointmentId: string): Promise<string> {
  const [row] = await sqlDirect<{ client_id: string }[]>`
    select client_id::text as client_id
      from public.appointments where id = ${appointmentId}
  `;
  if (!row) throw new Error('clientIdOfAppointment: no row');
  return row.client_id;
}

async function makeClient(
  ws: SimpleWorld,
  input: CreateClientInput,
): Promise<string> {
  const result = await withOwner<{ clientId: string; created: boolean }>(
    ws,
    async (ctx) => createClient(ctx, input),
  );
  expect(result.created).toBe(true);
  return result.clientId;
}

async function directAppointment(
  ws: SimpleWorld,
  clientId: string,
  opts: {
    status: string;
    priceMinor: number;
    addonsTotalMinor?: number;
    offsetHours: number;
  },
): Promise<string> {
  const [row] = await sqlDirect<
    Array<{ start_at: string; end_at: string }>
  >`
    select to_char((now() + (${opts.offsetHours}::int * interval '1 hour'))
                    at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SSZ') as start_at,
           to_char((now() + (${opts.offsetHours}::int * interval '1 hour')
                    + interval '1 hour')
                    at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SSZ') as end_at
  `;
  if (!row) throw new Error('directAppointment: no window');
  const [inserted] = await sqlDirect<Array<{ id: string }>>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone,
      occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source
    )
    values (
      ${ws.tenantId}, ${ws.locationId}, ${ws.serviceId}, ${ws.staffId},
      ${clientId}, ${row.start_at}::timestamptz, ${row.end_at}::timestamptz,
      'UTC', ${row.start_at}::timestamptz, ${row.end_at}::timestamptz,
      60, 'Direct service', ${opts.priceMinor},
      ${opts.addonsTotalMinor ?? 0},
      ${opts.status}::public.appointment_status, 'admin'
    )
    returning id::text as id
  `;
  if (!inserted) throw new Error('directAppointment: insert returned no row');
  return inserted.id;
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

describe('dedupe C1-C3 (amended)', () => {
  it(
    'C1: booking with an existing email reuses the same client record',
    async () => {
      const world = await setupBookable();
      const first = contact('c1');
      const booked1 = confirmed(
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 10),
          ...first,
          idempotencyKey: randomUUID(),
        }),
      );
      const second = contact('c1b');
      const booked2 = confirmed(
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 11),
          firstName: first.firstName,
          email: first.email,
          phone: second.phone,
          idempotencyKey: randomUUID(),
        }),
      );
      expect(await clientIdOfAppointment(booked2.appointmentId)).toBe(
        await clientIdOfAppointment(booked1.appointmentId),
      );
      const [count] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.clients
         where tenant_id = ${world.tenantId} and email = ${first.email}
      `;
      expect(count?.n).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'C2-amended: booking with the same phone but a different email REUSES the client (no duplicate)',
    async () => {
      const world = await setupBookable();
      const first = contact('c2');
      const booked1 = confirmed(
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 10),
          ...first,
          idempotencyKey: randomUUID(),
        }),
      );
      const booked2 = confirmed(
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 11),
          firstName: first.firstName,
          email: `${uniq('other')}@example.test`,
          phone: first.phone,
          idempotencyKey: randomUUID(),
        }),
      );
      expect(await clientIdOfAppointment(booked2.appointmentId)).toBe(
        await clientIdOfAppointment(booked1.appointmentId),
      );
      const [count] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.clients
         where tenant_id = ${world.tenantId} and phone = ${first.phone}
      `;
      expect(count?.n).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'C3: two simultaneous bookings with the same new email create one client row',
    async () => {
      const world = await setupBookable();
      const shared = contact('c3');
      const other = contact('c3other');
      const results = await Promise.all([
        book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 10),
          ...shared,
          idempotencyKey: randomUUID(),
        }),
        book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 11),
          firstName: shared.firstName,
          email: shared.email,
          phone: other.phone,
          idempotencyKey: randomUUID(),
        }),
      ]);
      const a = confirmed(results[0]!);
      const b = confirmed(results[1]!);
      expect(await clientIdOfAppointment(b.appointmentId)).toBe(
        await clientIdOfAppointment(a.appointmentId),
      );
      const [count] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.clients
         where tenant_id = ${world.tenantId} and email = ${shared.email}
      `;
      expect(count?.n).toBe(1);
    },
    TIMEOUT,
  );
});

describe('merge C4', () => {
  it(
    'C4: merge re-points appointments/notes/submissions, applies field choices, anonymises the loser, and writes merge_log + audit rows',
    async () => {
      const world = await setupSimple();
      const keeperInfo = contact('keeper');
      const loserInfo = contact('loser');
      const keeperId = await makeClient(world, {
        firstName: 'Keeper',
        lastName: 'One',
        email: keeperInfo.email,
        phone: '+15550001001',
      });
      const loserId = await makeClient(world, {
        firstName: 'Loser',
        lastName: 'Two',
        email: loserInfo.email,
        phone: '+15550001002',
      });
      // Deterministic "older record" for resolver defaults.
      await sqlDirect`
        update public.clients set created_at = '2025-01-01T00:00:00Z'::timestamptz
         where id = ${keeperId}
      `;
      await sqlDirect`
        update public.clients set created_at = '2025-06-01T00:00:00Z'::timestamptz
         where id = ${loserId}
      `;

      await directAppointment(world, keeperId, {
        status: 'completed',
        priceMinor: 4500,
        addonsTotalMinor: 500,
        offsetHours: -72,
      });
      const loserAppt1 = await directAppointment(world, loserId, {
        status: 'completed',
        priceMinor: 3000,
        offsetHours: -96,
      });
      await directAppointment(world, loserId, {
        status: 'confirmed',
        priceMinor: 2000,
        addonsTotalMinor: 100,
        offsetHours: 96,
      });

      await withOwner(world, async (ctx) => {
        await addClientNote(ctx, {
          clientId: keeperId,
          visibility: 'internal',
          body: 'Keeper note',
        });
        await addClientNote(ctx, {
          clientId: loserId,
          visibility: 'client_visible',
          body: 'Loser note',
        });
      });

      const [form] = await sqlDirect<Array<{ id: string }>>`
        insert into public.forms (tenant_id, name, is_required)
        values (${world.tenantId}, 'Intake form', true)
        returning id::text as id
      `;
      if (!form) throw new Error('merge test: form insert returned no row');
      await sqlDirect`
        insert into public.form_submissions
          (tenant_id, form_id, client_id, appointment_id, answers, encrypted)
        values (
          ${world.tenantId}, ${form.id}, ${loserId}, ${loserAppt1},
          '{"field-1":{"value":"allergy"}}'::jsonb, false
        )
      `;

      const merged = await mergeClientsHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          keeperId,
          loserId,
          fieldChoices: { phone: 'loser' },
        },
      );
      expect(merged.ok).toBe(true);
      if (!merged.ok) throw new Error(`merge failed: ${merged.message}`);
      expect(merged.data.keeperId).toBe(keeperId);
      expect(merged.data.moved).toEqual({
        appointments: 2,
        class_attendees: 0,
        client_notes: 1,
        form_submissions: 1,
        client_accounts: 0,
      });

      const [keeperRow] = await sqlDirect<
        Array<{ first_name: string; email: string | null; phone: string | null }>
      >`
        select first_name, email::text as email, phone
          from public.clients where id = ${keeperId}
      `;
      expect(keeperRow?.first_name).toBe('Keeper');
      expect(keeperRow?.email).toBe(keeperInfo.email);
      expect(keeperRow?.phone).toBe('+15550001002');

      const [loserRow] = await sqlDirect<
        Array<{
          first_name: string;
          email: string | null;
          phone: string | null;
          anonymised_at: string | null;
        }>
      >`
        select first_name, email::text as email, phone,
               anonymised_at::text as anonymised_at
          from public.clients where id = ${loserId}
      `;
      expect(loserRow?.first_name).toBe('Removed');
      expect(loserRow?.email).toBeNull();
      expect(loserRow?.phone).toBeNull();
      expect(loserRow?.anonymised_at).toBeTruthy();

      const [apptCount] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId} and client_id = ${keeperId}
      `;
      expect(apptCount?.n).toBe(3);
      const [noteCount] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.client_notes
         where tenant_id = ${world.tenantId} and client_id = ${keeperId}
      `;
      expect(noteCount?.n).toBe(2);
      const [subCount] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.form_submissions
         where tenant_id = ${world.tenantId} and client_id = ${keeperId}
      `;
      expect(subCount?.n).toBe(1);

      const [log] = await sqlDirect<Array<{ moved: string }>>`
        select moved::text as moved
          from public.client_merge_log
         where tenant_id = ${world.tenantId}
           and kept_client_id = ${keeperId}
           and merged_client_id = ${loserId}
      `;
      expect(log).toBeTruthy();
      expect(JSON.parse(log!.moved)).toEqual(merged.data.moved);

      const [audit] = await sqlDirect<Array<{ metadata: string }>>`
        select metadata::text as metadata
          from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'client.merge' and entity_id = ${keeperId}
      `;
      expect(audit).toBeTruthy();
      expect(audit!.metadata).toContain(loserId);
      expect(audit!.metadata).toMatch(/"appointments":\s*2/);

      const detail = await withOwner<Awaited<ReturnType<typeof getClientDetail>>>(
        world,
        async (ctx) => getClientDetail(ctx, keeperId),
      );
      expect(detail.history).toHaveLength(3);
      expect(detail.notes.map((n) => n.body)).toEqual(
        expect.arrayContaining(['Keeper note', 'Loser note']),
      );
      expect(detail.submissions).toHaveLength(1);
      expect(detail.submissions[0]?.formName).toBe('Intake form');
      expect(detail.submissions[0]).not.toHaveProperty('answers');
    },
    TIMEOUT,
  );
});

describe('anonymise + blocked', () => {
  it(
    'anonymise: contact gone, appointments retained, audit written, and the freed email creates a NEW client',
    async () => {
      const world = await setupSimple();
      const info = contact('anon');
      const clientId = await makeClient(world, {
        firstName: 'Gone',
        lastName: 'Soon',
        email: info.email,
        phone: info.phone,
        city: 'Oldtown',
        birthDate: '1990-04-02',
      });
      await directAppointment(world, clientId, {
        status: 'completed',
        priceMinor: 1200,
        offsetHours: -24,
      });

      const result = await anonymiseClientHandler(
        { resolveContext: async () => ownerCtx(world) },
        { clientId },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`anonymise failed: ${result.message}`);

      const [row] = await sqlDirect<
        Array<{
          first_name: string;
          last_name: string | null;
          email: string | null;
          phone: string | null;
          city: string | null;
          birth_date: string | null;
          anonymised_at: string | null;
        }>
      >`
        select first_name, last_name, email::text as email, phone, city,
               birth_date::text as birth_date, anonymised_at::text as anonymised_at
          from public.clients where id = ${clientId}
      `;
      expect(row?.first_name).toBe('Removed');
      expect(row?.last_name).toBeNull();
      expect(row?.email).toBeNull();
      expect(row?.phone).toBeNull();
      expect(row?.city).toBeNull();
      expect(row?.birth_date).toBeNull();
      expect(row?.anonymised_at).toBeTruthy();

      const [count] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.appointments
         where tenant_id = ${world.tenantId} and client_id = ${clientId}
      `;
      expect(count?.n).toBe(1);

      const [audit] = await sqlDirect<Array<{ n: number }>>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'client.anonymise' and entity_id = ${clientId}
      `;
      expect(audit?.n).toBe(1);

      let caught: unknown;
      try {
        await withOwner(world, async (ctx) => getClientDetail(ctx, clientId));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect(errorCodeOf(caught)).toBe('NOT_FOUND');

      const fresh = await withPrivileged(({ db }) =>
        ensureClient(
          { tenantId: world.tenantId, db },
          { firstName: 'Fresh', email: info.email, phone: info.phone },
        ),
      );
      expect(fresh.created).toBe(true);
      expect(fresh.id).not.toBe(clientId);
    },
    TIMEOUT,
  );

  it(
    'blocked (book-32 re-verify): setClientBlocked refuses submitBooking, unblock books again',
    async () => {
      const world = await setupBookable();
      const info = contact('blocked');
      const clientId = await makeClient(world, {
        firstName: info.firstName,
        email: info.email,
        phone: info.phone,
      });

      await withOwner(world, async (ctx) =>
        setClientBlocked(ctx, clientId, true, 'Repeated no-shows'),
      );

      let caught: unknown;
      try {
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 10),
          ...info,
          idempotencyKey: randomUUID(),
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect(errorCodeOf(caught)).toBe('CONFLICT');
      expect((caught as Error).message).toContain('can no longer book online');

      await withOwner(world, async (ctx) =>
        setClientBlocked(ctx, clientId, false),
      );
      const booked = confirmed(
        await book(world, {
          serviceId: world.serviceId,
          locationId: world.locationId,
          staffId: world.staffId,
          startAt: atHour(world.date, 11),
          ...info,
          idempotencyKey: randomUUID(),
        }),
      );
      expect(await clientIdOfAppointment(booked.appointmentId)).toBe(clientId);
    },
    TIMEOUT,
  );
});

describe('list search, sorts, cursor', () => {
  it(
    'list: email exact, name substring, normalised phone, anonymised excluded, -lifetime order, keyset pages',
    async () => {
      const world = await setupSimple();
      const aliceId = await makeClient(world, {
        firstName: 'Alice',
        lastName: 'Cruz',
        email: `${uniq('alice')}@example.test`,
        phone: '+15550100111',
      });
      const bobId = await makeClient(world, {
        firstName: 'Bob',
        lastName: 'Cruz',
        email: `${uniq('bob')}@example.test`,
        phone: '+15550100222',
      });
      const carolId = await makeClient(world, {
        firstName: 'Carol',
        lastName: 'Danvers',
        email: `${uniq('carol')}@example.test`,
        phone: '+15550100333',
      });
      await sqlDirect`
        update public.clients set created_at = '2025-01-01T00:00:00Z'::timestamptz
         where id = ${aliceId}
      `;
      await sqlDirect`
        update public.clients set created_at = '2025-02-01T00:00:00Z'::timestamptz
         where id = ${bobId}
      `;
      await sqlDirect`
        update public.clients set created_at = '2025-03-01T00:00:00Z'::timestamptz
         where id = ${carolId}
      `;
      await sqlDirect`
        insert into public.clients
          (tenant_id, first_name, last_name, email, phone, anonymised_at)
        values (
          ${world.tenantId}, 'Ghost', 'Removedcase',
          ${`${uniq('ghost')}@example.test`}, '+15550100999', now()
        )
      `;

      await directAppointment(world, aliceId, {
        status: 'completed',
        priceMinor: 10000,
        offsetHours: -72,
      });
      await directAppointment(world, aliceId, {
        status: 'confirmed',
        priceMinor: 0,
        offsetHours: 72,
      });
      await directAppointment(world, bobId, {
        status: 'completed',
        priceMinor: 1000,
        offsetHours: -72,
      });
      await directAppointment(world, carolId, {
        status: 'completed',
        priceMinor: 5000,
        offsetHours: -72,
      });

      const aliceEmail = (
        await sqlDirect<Array<{ email: string }>>`
          select email::text as email from public.clients where id = ${aliceId}
        `
      )[0]!.email;

      const byEmail = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) => listClients(ctx, { query: aliceEmail }),
      );
      expect(byEmail.clients.map((c) => c.id)).toEqual([aliceId]);

      const byName = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) => listClients(ctx, { query: 'cruz' }),
      );
      expect(new Set(byName.clients.map((c) => c.id))).toEqual(
        new Set([aliceId, bobId]),
      );

      const byPhone = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) => listClients(ctx, { query: '+1 (555) 010-0222' }),
      );
      expect(byPhone.clients.map((c) => c.id)).toEqual([bobId]);

      const ghost = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) => listClients(ctx, { query: 'Ghost' }),
      );
      expect(ghost.clients).toHaveLength(0);

      const lifetime =
        await withOwner<Awaited<ReturnType<typeof listClients>>>(
          world,
          async (ctx) => listClients(ctx, { sort: '-lifetime' }),
        );
      expect(lifetime.clients.map((c) => c.id)).toEqual([
        aliceId,
        carolId,
        bobId,
      ]);
      expect(lifetime.clients.map((c) => c.spendMinor)).toEqual([
        10000, 5000, 1000,
      ]);
      expect(lifetime.clients[0]?.visitsCount).toBe(1);
      expect(lifetime.clients[0]?.nextAt).toBeTruthy();
      expect(lifetime.clients[0]?.lastVisitAt).toBeTruthy();

      const page1 = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) => listClients(ctx, { limit: 2 }),
      );
      expect(page1.clients.map((c) => c.id)).toEqual([carolId, bobId]);
      expect(page1.nextCursor).toBeTruthy();
      const page2 = await withOwner<Awaited<ReturnType<typeof listClients>>>(
        world,
        async (ctx) =>
          listClients(ctx, { limit: 2, cursor: page1.nextCursor }),
      );
      expect(page2.clients.map((c) => c.id)).toEqual([aliceId]);
      expect(page2.nextCursor).toBeNull();
    },
    TIMEOUT,
  );
});

describe('notes + tenant isolation', () => {
  it(
    'notes: add/list/delete under the owner tenant; another tenant gets NOT_FOUND for the same client',
    async () => {
      const worldA = await setupSimple();
      const worldB = await setupSimple();
      const info = contact('notes');
      const clientId = await makeClient(worldA, {
        firstName: info.firstName,
        email: info.email,
        phone: info.phone,
      });

      // createClient dedupes by email; updateClient strips phone
      // formatting to the stored booking-pipeline form.
      const dupe = await withOwner<{ clientId: string; created: boolean }>(
        worldA,
        async (ctx) =>
          createClient(ctx, {
            firstName: 'Someone Else',
            email: info.email,
            phone: '+15550100000',
          }),
      );
      expect(dupe).toEqual({ clientId, created: false });
      await withOwner(worldA, async (ctx) =>
        updateClient(ctx, clientId, {
          city: 'Newtown',
          phone: '+1 (555) 010-0999',
        }),
      );

      const viaHandler = await addClientNoteHandler(
        { resolveContext: async () => ownerCtx(worldA) },
        {
          clientId,
          visibility: 'internal',
          body: 'Internal note',
        },
      );
      expect(viaHandler.ok).toBe(true);
      if (!viaHandler.ok) throw new Error(`note handler failed: ${viaHandler.message}`);

      const internal = viaHandler.data;
      await withOwner(worldA, async (ctx) =>
        addClientNote(ctx, {
          clientId,
          visibility: 'client_visible',
          body: 'Visible note',
        }),
      );

      const before = await withOwner<
        Awaited<ReturnType<typeof getClientDetail>>
      >(worldA, async (ctx) => getClientDetail(ctx, clientId));
      expect(before.notes.map((n) => n.body)).toEqual(
        expect.arrayContaining(['Internal note', 'Visible note']),
      );
      expect(before.client.email).toBe(info.email);
      expect(before.client.city).toBe('Newtown');
      expect(before.client.phone).toBe('+15550100999');

      const listed = await listClientsHandler(
        { resolveContext: async () => ownerCtx(worldA) },
        { query: info.email },
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.data.clients.map((c) => c.id)).toEqual([clientId]);
      }
      const detailViaHandler = await getClientDetailHandler(
        { resolveContext: async () => ownerCtx(worldA) },
        { clientId },
      );
      expect(detailViaHandler.ok).toBe(true);
      if (detailViaHandler.ok) {
        expect(detailViaHandler.data.client.id).toBe(clientId);
      }
      const loadedList = await loadClientsPageData(
        { resolveContext: async () => ownerCtx(worldA) },
        { query: info.email },
      );
      expect(loadedList.clients.map((c) => c.id)).toEqual([clientId]);
      const loadedDetail = await loadClientDetailData(
        { resolveContext: async () => ownerCtx(worldA) },
        clientId,
      );
      expect(loadedDetail.client.id).toBe(clientId);

      await withOwner(worldA, async (ctx) =>
        deleteClientNote(ctx, internal.id),
      );
      const after = await withOwner<Awaited<ReturnType<typeof getClientDetail>>>(
        worldA,
        async (ctx) => getClientDetail(ctx, clientId),
      );
      expect(after.notes.map((n) => n.body)).toEqual(['Visible note']);

      let caught: unknown;
      try {
        await withOwner(worldB, async (ctx) =>
          getClientDetail(ctx, clientId),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect(errorCodeOf(caught)).toBe('NOT_FOUND');

      const otherList = await withOwner<
        Awaited<ReturnType<typeof listClients>>
      >(worldB, async (ctx) => listClients(ctx, { query: info.email }));
      expect(otherList.clients).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    'linkClientAccount: privileged email lookup links an auth user; unknown email is not_found; relinking conflicts',
    async () => {
      const world = await setupSimple();
      const info = contact('link');
      const clientId = await makeClient(world, {
        firstName: info.firstName,
        email: info.email,
        phone: info.phone,
      });
      const linkedUserId = randomUUID();
      const linkedEmail = `${uniq('linked')}@example.test`;
      await sqlDirect`
        insert into auth.users (id, email) values (${linkedUserId}, ${linkedEmail})
      `;
      authUserIds.push(linkedUserId);

      const linked = await linkClientAccountHandler(
        { resolveContext: async () => ownerCtx(world) },
        { clientId, userEmail: linkedEmail },
      );
      expect(linked.ok).toBe(true);
      if (!linked.ok) throw new Error(`link failed: ${linked.message}`);
      expect(linked.data.clientId).toBe(clientId);
      expect(linked.data.userId).toBe(linkedUserId);

      const [account] = await sqlDirect<Array<{ user_id: string }>>`
        select user_id::text as user_id
          from public.client_accounts
         where tenant_id = ${world.tenantId} and client_id = ${clientId}
      `;
      expect(account?.user_id).toBe(linkedUserId);

      const relinked = await linkClientAccountHandler(
        { resolveContext: async () => ownerCtx(world) },
        { clientId, userEmail: linkedEmail },
      );
      expect(relinked.ok).toBe(false);
      if (!relinked.ok) expect(relinked.code).toBe('conflict');

      const unknown = await linkClientAccountHandler(
        { resolveContext: async () => ownerCtx(world) },
        { clientId, userEmail: `${uniq('nobody')}@example.test` },
      );
      expect(unknown.ok).toBe(false);
      if (!unknown.ok) {
        expect(unknown.code).toBe('not_found');
        expect(unknown.message).toBe('No user with that email');
      }
    },
    TIMEOUT,
  );
});
