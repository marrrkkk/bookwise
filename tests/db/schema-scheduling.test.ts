// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0023 availability, 0024 clients, 0025 appointments,
// 0026 class sessions land after 0005/0013 and before 0027 views;
// scripts/db-init.sh must have created bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which bypasses
// RLS), mirroring tests/db/schema-catalog.test.ts. The RLS legs (staff
// own-or-all availability writes per 04 §4.3, appointments select
// narrowing per 04 §4.1, readonly client-write denial) run inside
// withTenant's app-pool transaction.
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
  'availability_rules',
  'availability_overrides',
  'time_off',
  'calendar_blocks',
  'clients',
  'appointments',
  'appointment_resources',
  'slot_holds',
  'occupancy',
  'resource_occupancy',
  'class_sessions',
  'class_attendees',
] as const;

const START = '2030-01-07T10:00:00Z';
const END = '2030-01-07T11:00:00Z';

let staffUserId = '';
let readonlyUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-sched'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Scheduling Test', 'UTC', 'USD')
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

async function makeStaff(tenantId: string): Promise<string> {
  return makeStaffProfile(tenantId, await makeMember(tenantId, 'staff'));
}

async function makeService(
  tenantId: string,
  kind: string = 'appointment',
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenantId}, ${kind}, 'Test Service', ${`svc-${uniqueSuffix()}`}, 60,
            ${kind === 'class' ? 8 : 1})
    returning id
  `;
  if (!row) {
    throw new Error('service insert returned no row');
  }
  return row.id;
}

async function makeClient(tenantId: string): Promise<string> {
  const suffix = uniqueSuffix();
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${tenantId}, 'Test', ${`c-${suffix}@example.test`}, ${`+1555${suffix}`})
    returning id
  `;
  if (!row) {
    throw new Error('client insert returned no row');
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

async function makePolicy(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.cancellation_policies
      (tenant_id, version, late_fee_type, no_show_fee_type, terms_text, terms_hash)
    values (${tenantId}, 1, 'none', 'none', 'Test terms', 'test-hash')
    returning id
  `;
  if (!row) {
    throw new Error('policy insert returned no row');
  }
  return row.id;
}

interface ApptOpts {
  status?: string;
  source?: string;
  start?: string;
  end?: string;
  bufferBefore?: number;
  bufferAfter?: number;
  policyVersionId?: string | null;
  policyAgreement?: string | null;
  classSessionId?: string | null;
}

async function makeAppointment(
  world: Awaited<ReturnType<typeof makeWorld>>,
  opts: ApptOpts = {},
  staffProfileId: string = world.staffId,
  serviceId: string = world.serviceId,
  clientId: string = world.clientId,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      class_session_id, start_at, end_at, timezone,
      buffer_before_minutes, buffer_after_minutes,
      duration_minutes, service_name, service_price_minor,
      status, source, policy_version_id, policy_agreement
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${serviceId}, ${staffProfileId},
      ${clientId}, ${opts.classSessionId ?? null},
      ${opts.start ?? START}, ${opts.end ?? END}, 'UTC',
      ${opts.bufferBefore ?? 0}, ${opts.bufferAfter ?? 0},
      60, 'Test Service', 1000,
      ${opts.status ?? 'confirmed'}, ${opts.source ?? 'admin'},
      ${opts.policyVersionId ?? null},
      ${opts.policyAgreement ?? null}::jsonb
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function makeWorld() {
  const tenantId = await makeTenant();
  const locationId = await makeLocation(tenantId);
  const staffId = await makeStaff(tenantId);
  const serviceId = await makeService(tenantId);
  const clientId = await makeClient(tenantId);
  return { tenantId, locationId, staffId, serviceId, clientId };
}

async function makeClassSession(
  world: Awaited<ReturnType<typeof makeWorld>>,
  serviceId: string,
  capacity: number,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.class_sessions (
      tenant_id, service_id, staff_profile_id, location_id,
      start_at, end_at, timezone, capacity
    )
    values (${world.tenantId}, ${serviceId}, ${world.staffId}, ${world.locationId},
            ${START}, ${END}, 'UTC', ${capacity})
    returning id
  `;
  if (!row) {
    throw new Error('class session insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-catalog.test.ts.)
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

// Appointments and class sessions restrict deletes on services/locations/
// staff, so remove them before the tenant cascade; the owner-guard trigger
// is momentarily disabled for the tenant delete (catalog cleanup pattern).
async function deleteWorld(tenantId: string): Promise<void> {
  await sqlDirect`delete from public.appointments where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${tenantId}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${tenantId}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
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

function readonlyCtx(tenantId: string, memberId: string) {
  return {
    tenantId,
    memberId,
    role: 'readonly' as const,
    actorType: 'member' as const,
    userId: readonlyUserId,
  };
}

beforeAll(async () => {
  staffUserId = randomUUID();
  readonlyUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${staffUserId}, ${`sched-staff-${uniqueSuffix()}@example.test`}),
           (${readonlyUserId}, ${`sched-readonly-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (staffUserId && readonlyUserId) {
      await sqlDirect`
        delete from auth.users where id in (${staffUserId}, ${readonlyUserId})
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('scheduling schema', () => {
  it('RLS is enabled on every 0023-0026 table', async () => {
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

  it('generated occupied columns are start-buffer_before / end+buffer_after', async () => {
    const world = await makeWorld();
    try {
      const appointmentId = await makeAppointment(world, {
        bufferBefore: 15,
        bufferAfter: 30,
      });
      const [row] = await sqlDirect<
        { before_secs: number; after_secs: number }[]
      >`
        select floor(extract(epoch from (start_at - occupied_start_at)))::int as before_secs,
               floor(extract(epoch from (occupied_end_at - end_at)))::int as after_secs
        from public.appointments where id = ${appointmentId}
      `;
      expect(row?.before_secs).toBe(900);
      expect(row?.after_secs).toBe(1800);
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('agreement check: public appointment without policy version + agreement fails 23514', async () => {
    const world = await makeWorld();
    try {
      const refused = await captureError(() =>
        makeAppointment(world, { source: 'public' }),
      );
      expect(refused.code).toBe('23514');

      const policyId = await makePolicy(world.tenantId);
      const accepted = await makeAppointment(world, {
        source: 'public',
        policyVersionId: policyId,
        policyAgreement: JSON.stringify({
          policyVersionId: policyId,
          termsHash: 'test-hash',
        }),
        start: '2030-01-07T12:00:00Z',
        end: '2030-01-07T13:00:00Z',
      });
      expect(accepted).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('occupancy exclusion rejects an overlapping direct insert and a double booking (23P01)', async () => {
    const world = await makeWorld();
    try {
      await makeAppointment(world);

      // End-to-end: a second confirmed appointment for the same staff at
      // the same time inserts via the sync trigger and hits the exclusion.
      const doubleBooked = await captureError(() => makeAppointment(world));
      expect(doubleBooked.code).toBe('23P01');

      // Direct probe: a cancelled appointment carries no occupancy row, so
      // a hand-inserted overlapping occupancy row must hit the constraint.
      const cancelledId = await makeAppointment(world, { status: 'cancelled' });
      const direct = await captureError(
        () =>
          sqlDirect`
            insert into public.occupancy
              (tenant_id, staff_profile_id, location_id, appointment_id, occupancy)
            values (${world.tenantId}, ${world.staffId}, ${world.locationId},
                    ${cancelledId},
                    tstzrange(${START}::timestamptz, ${END}::timestamptz, '[)'))
          `,
      );
      expect(direct.code).toBe('23P01');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('availability_rules overlap exclusion rejects a second rule for staff+weekday (23P01)', async () => {
    const world = await makeWorld();
    try {
      await sqlDirect`
        insert into public.availability_rules
          (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
        values (${world.tenantId}, ${world.staffId}, ${world.locationId}, 1, '09:00', '17:00')
      `;
      const overlap = await captureError(
        () =>
          sqlDirect`
            insert into public.availability_rules
              (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
            values (${world.tenantId}, ${world.staffId}, ${world.locationId}, 1, '16:00', '18:00')
          `,
      );
      expect(overlap.code).toBe('23P01');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('transition guard rejects illegal jumps (confirmed->pending, cancelled->confirmed)', async () => {
    const world = await makeWorld();
    try {
      const confirmedId = await makeAppointment(world);
      const backwards = await captureError(
        () =>
          sqlDirect`
            update public.appointments set status = 'pending' where id = ${confirmedId}
          `,
      );
      expect(backwards.code).toBe('23514');

      const cancelledId = await makeAppointment(world, {
        status: 'cancelled',
        start: '2030-01-07T12:00:00Z',
        end: '2030-01-07T13:00:00Z',
      });
      const revived = await captureError(
        () =>
          sqlDirect`
            update public.appointments set status = 'confirmed' where id = ${cancelledId}
          `,
      );
      expect(revived.code).toBe('23514');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('immutable snapshot rejects a price change on an existing appointment (23514)', async () => {
    const world = await makeWorld();
    try {
      const appointmentId = await makeAppointment(world);
      const error = await captureError(
        () =>
          sqlDirect`
            update public.appointments
            set service_price_minor = 9999
            where id = ${appointmentId}
          `,
      );
      expect(error.code).toBe('23514');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('slug lock: tenants.slug update is refused once an appointment exists (23514)', async () => {
    const world = await makeWorld();
    try {
      await makeAppointment(world);
      const error = await captureError(
        () =>
          sqlDirect`
            update public.tenants set slug = ${testSlug('renamed')}
            where id = ${world.tenantId}
          `,
      );
      expect(error.code).toBe('23514');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('FK restrict: deleting a service that has an appointment fails (23001)', async () => {
    const world = await makeWorld();
    try {
      await makeAppointment(world);
      const error = await captureError(
        () =>
          sqlDirect`delete from public.services where id = ${world.serviceId}`,
      );
      // ON DELETE RESTRICT raises restrict_violation (23001), not
      // foreign_key_violation (23503, which is NO ACTION).
      expect(error.code).toBe('23001');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('resource_occupancy exclusion rejects a second appointment on the same resource (23P01)', async () => {
    const world = await makeWorld();
    try {
      const otherStaffId = await makeStaff(world.tenantId);
      const resourceId = await makeResource(world.tenantId, world.locationId);
      const firstId = await makeAppointment(world);
      await sqlDirect`
        insert into public.appointment_resources (appointment_id, resource_id, tenant_id)
        values (${firstId}, ${resourceId}, ${world.tenantId})
      `;
      const [row] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.resource_occupancy
        where appointment_id = ${firstId}
      `;
      expect(row?.n).toBe(1);

      const secondId = await makeAppointment(world, {}, otherStaffId);
      const overlap = await captureError(
        () =>
          sqlDirect`
            insert into public.appointment_resources (appointment_id, resource_id, tenant_id)
            values (${secondId}, ${resourceId}, ${world.tenantId})
          `,
      );
      expect(overlap.code).toBe('23P01');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('class capacity trigger: attendee beyond capacity fails 23514 "class session is full"', async () => {
    const world = await makeWorld();
    try {
      const classServiceId = await makeService(world.tenantId, 'class');
      const sessionId = await makeClassSession(world, classServiceId, 2);

      // Distinct staff per attendee appointment so the staff occupancy
      // exclusion cannot mask the capacity trigger under test.
      for (let i = 0; i < 2; i += 1) {
        const attendeeStaffId = await makeStaff(world.tenantId);
        const clientId = await makeClient(world.tenantId);
        const appointmentId = await makeAppointment(
          world,
          { classSessionId: sessionId },
          attendeeStaffId,
          classServiceId,
          clientId,
        );
        await sqlDirect`
          insert into public.class_attendees
            (tenant_id, class_session_id, appointment_id, client_id)
          values (${world.tenantId}, ${sessionId}, ${appointmentId}, ${clientId})
        `;
      }

      const overflowStaffId = await makeStaff(world.tenantId);
      const overflowClientId = await makeClient(world.tenantId);
      const overflowAppointmentId = await makeAppointment(
        world,
        { classSessionId: sessionId },
        overflowStaffId,
        classServiceId,
        overflowClientId,
      );
      const full = await captureError(
        () =>
          sqlDirect`
            insert into public.class_attendees
              (tenant_id, class_session_id, appointment_id, client_id)
            values (${world.tenantId}, ${sessionId}, ${overflowAppointmentId}, ${overflowClientId})
          `,
      );
      expect(full.code).toBe('23514');
      expect(full.message).toContain('class session is full');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});

describe('scheduling RLS (withTenant)', () => {
  it("staff can insert their own availability rule but not another staff member's (§4.3)", async () => {
    const world = await makeWorld();
    const staffMemberId = await makeMember(
      world.tenantId,
      'staff',
      staffUserId,
    );
    const ownStaffId = await makeStaffProfile(world.tenantId, staffMemberId);
    try {
      const insertedId = await withTenant(
        staffCtx(world.tenantId, staffMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            insert into public.availability_rules
              (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
            values (${world.tenantId}, ${ownStaffId}, ${world.locationId}, 1, '09:00', '17:00')
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows[0]?.id ?? '';
        },
      );
      expect(insertedId).toBeTruthy();

      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(
          staffCtx(world.tenantId, staffMemberId),
          async (ctx) => {
            await ctx.db.execute(sql`
              insert into public.availability_rules
                (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
              values (${world.tenantId}, ${world.staffId}, ${world.locationId}, 2, '09:00', '17:00')
            `);
          },
        );
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('staff sees only their own appointments (§4.1 narrowing)', async () => {
    const world = await makeWorld();
    const staffMemberId = await makeMember(
      world.tenantId,
      'staff',
      staffUserId,
    );
    const ownStaffId = await makeStaffProfile(world.tenantId, staffMemberId);
    try {
      const ownId = await makeAppointment(world, {}, ownStaffId);
      const otherId = await makeAppointment(world, {}, world.staffId);

      const ids = await withTenant(
        staffCtx(world.tenantId, staffMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select id::text as id from public.appointments order by id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(ids).toContain(ownId);
      expect(ids).not.toContain(otherId);
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('readonly member cannot insert a client (42501)', async () => {
    const world = await makeWorld();
    const memberId = await makeMember(
      world.tenantId,
      'readonly',
      readonlyUserId,
    );
    try {
      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(readonlyCtx(world.tenantId, memberId), async (ctx) => {
          await ctx.db.execute(sql`
              insert into public.clients (tenant_id, first_name, email)
              values (${world.tenantId}, 'Readonly', ${`ro-${uniqueSuffix()}@example.test`})
            `);
        });
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});
