// Prerequisite: run `npm run db:reset` first (migrations through 0029
// applied). Phase 6 Task C1 proof for the appointment state machine
// over the real DB (L8 no-show timing, L9 undo windows, L11
// auto-complete), mirroring booking.test.ts workspace-building with a
// slim world: appointments are inserted directly with source 'admin'
// (skips the public policy-agreement check) at offsets from DB now(),
// and every status change goes through transitionAppointment.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { createServiceHandler } from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import {
  autoCompleteDue,
  getAvailableTransitions,
  transitionAppointment,
  TransitionRefusedError,
  type TransitionActor,
} from '../../lib/domain/appointments/transitions';
import type { AppointmentStatus } from '../../lib/domain/appointments/state';
import { createTenant } from '../../lib/domain/tenancy/createTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

interface World {
  tenantId: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
  serviceId: string;
  staffId: string;
  clientId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

const norm = (instant: string): string =>
  Temporal.Instant.from(instant).toString();

const addHours = (iso: string, hours: number): string =>
  Temporal.Instant.from(iso).add({ hours }).toString();

async function dbNow(): Promise<string> {
  const [row] = await sqlDirect<{ now_iso: string }[]>`
    select to_char(now() at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now_iso
  `;
  if (!row) {
    throw new Error('dbNow: no row');
  }
  return row.now_iso;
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

async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`trans-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: `trans-owner-${suffix}@example.test`,
      displayName: 'Olivia Owner',
      name: `Transitions ${suffix}`,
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
    throw new Error('makeWorld: owner member/location missing');
  }

  const session: SessionContext = {
    userId: ownerUserId,
    tenantId: result.tenantId,
    memberId: member.id,
    role: 'owner',
    actorType: 'member',
  };
  const service = await createServiceHandler(
    { resolveContext: async () => session },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  if (!service.ok) {
    throw new Error(`makeWorld service failed: ${service.message}`);
  }

  const [profile] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${member.id}
  `;
  if (!profile) {
    throw new Error('makeWorld: owner staff profile missing');
  }

  const phoneSuffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${result.tenantId}, 'Casey',
            ${`${uniq('client')}@example.test`}, ${`+1${phoneSuffix}`})
    returning id::text as id
  `;
  if (!client) {
    throw new Error('makeWorld: client insert returned no row');
  }

  return {
    tenantId: result.tenantId,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
    serviceId: service.data.serviceId,
    staffId: profile.id,
    clientId: client.id,
  };
}

interface InsertOptions {
  status: AppointmentStatus;
  startAt: string;
  endAt: string;
  confirmedAt?: string | null;
  checkedInAt?: string | null;
  completedAt?: string | null;
  noShowAt?: string | null;
  autoCompleted?: boolean;
}

async function insertAppointment(
  world: World,
  opts: InsertOptions,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor,
      status, source, confirmed_at, checked_in_at, completed_at,
      no_show_at, auto_completed
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffId}, ${world.clientId},
      ${opts.startAt}, ${opts.endAt}, 'UTC', ${opts.startAt},
      ${opts.endAt}, 60, 'Transitions service', 4500,
      ${opts.status}::public.appointment_status, 'admin',
      ${opts.confirmedAt ?? null},
      ${opts.checkedInAt ?? null}, ${opts.completedAt ?? null},
      ${opts.noShowAt ?? null}, ${opts.autoCompleted ?? false}
    )
    returning id::text as id
  `;
  if (!row) {
    throw new Error('insertAppointment: no row returned');
  }
  return row.id;
}

interface FetchedRow {
  status: string;
  confirmed_at: string | null;
  checked_in_at: string | null;
  completed_at: string | null;
  no_show_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  auto_completed: boolean;
}

async function fetchRow(id: string): Promise<FetchedRow> {
  const [row] = await sqlDirect<FetchedRow[]>`
    select status::text as status,
           to_char(confirmed_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as confirmed_at,
           to_char(checked_in_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as checked_in_at,
           to_char(completed_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as completed_at,
           to_char(no_show_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as no_show_at,
           to_char(cancelled_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cancelled_at,
           cancelled_by, cancellation_reason, auto_completed
      from public.appointments
     where id = ${id}
  `;
  if (!row) {
    throw new Error('fetchRow: no row');
  }
  return row;
}

const staffActor: TransitionActor = {
  kind: 'member',
  memberId: null,
  role: 'staff',
};
const managerActor: TransitionActor = {
  kind: 'member',
  memberId: null,
  role: 'manager',
};
const systemActor: TransitionActor = {
  kind: 'system',
  memberId: null,
  role: null,
};

function transition(
  world: World,
  appointmentId: string,
  to: AppointmentStatus,
  actor: TransitionActor,
  reason?: string,
) {
  return withPrivileged(({ db }) =>
    transitionAppointment(
      {
        tenantId: world.tenantId,
        db,
        actorType: actor.kind === 'member' ? 'member' : 'system',
        role: actor.role,
        memberId: actor.memberId,
        userId: null,
      },
      { appointmentId, to, actor, reason },
    ),
  );
}

function availableFor(
  world: World,
  appointmentId: string,
  actor: TransitionActor,
) {
  return withPrivileged(({ db }) =>
    getAvailableTransitions(
      {
        tenantId: world.tenantId,
        db,
        actorType: actor.kind === 'member' ? 'member' : 'system',
        role: actor.role,
        memberId: actor.memberId,
        userId: null,
      },
      appointmentId,
      actor,
    ),
  );
}

async function captureRefused(
  run: () => Promise<unknown>,
): Promise<TransitionRefusedError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof TransitionRefusedError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected TransitionRefusedError, but the call succeeded');
}

function sqlStateOf(error: unknown): string | undefined {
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

describe('check-in (guard inCheckInWindow)', () => {
  it(
    'happy path: status in_progress, checked_in_at stamped',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, 1);
      const id = await insertAppointment(world, {
        status: 'confirmed',
        startAt,
        endAt: addHours(startAt, 1),
      });

      const result = await transition(world, id, 'in_progress', staffActor);
      expect(result.status).toBe('in_progress');
      expect(result.availableFrom).not.toBeNull();
      expect(norm(result.availableFrom ?? '')).toBe(
        norm(addHours(startAt, -12)),
      );

      const row = await fetchRow(id);
      expect(row.status).toBe('in_progress');
      expect(row.checked_in_at).not.toBeNull();
    },
    TIMEOUT,
  );

  it(
    'more than 12h before start: refused with availableFrom = start-12h',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, 48);
      const id = await insertAppointment(world, {
        status: 'confirmed',
        startAt,
        endAt: addHours(startAt, 1),
      });

      const refused = await captureRefused(() =>
        transition(world, id, 'in_progress', staffActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect(norm(refused.availableFrom ?? '')).toBe(
        norm(addHours(startAt, -12)),
      );
      expect((await fetchRow(id)).status).toBe('confirmed');
    },
    TIMEOUT,
  );
});

describe('complete and no-show timing', () => {
  it(
    'complete before start refused (availableFrom=start); at/after start ok',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const futureStart = addHours(now, 2);
      const futureId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: futureStart,
        endAt: addHours(futureStart, 1),
      });
      const refused = await captureRefused(() =>
        transition(world, futureId, 'completed', staffActor),
      );
      expect(norm(refused.availableFrom ?? '')).toBe(norm(futureStart));

      const startedStart = addHours(now, -1);
      const startedId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: startedStart,
        endAt: addHours(startedStart, 1),
      });
      const result = await transition(
        world,
        startedId,
        'completed',
        staffActor,
      );
      expect(result.status).toBe('completed');
      const row = await fetchRow(startedId);
      expect(row.status).toBe('completed');
      expect(row.completed_at).not.toBeNull();
    },
    TIMEOUT,
  );

  it(
    'L8: no-show before end_at refused with availableFrom=end_at; after end ok',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const earlyStart = addHours(now, -1);
      const earlyEnd = addHours(now, 1);
      const earlyId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: earlyStart,
        endAt: earlyEnd,
      });
      const refused = await captureRefused(() =>
        transition(world, earlyId, 'no_show', staffActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect(norm(refused.availableFrom ?? '')).toBe(norm(earlyEnd));
      expect((await fetchRow(earlyId)).status).toBe('confirmed');

      const pastStart = addHours(now, -3);
      const pastId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: pastStart,
        endAt: addHours(pastStart, 1),
      });
      const result = await transition(world, pastId, 'no_show', staffActor);
      expect(result.status).toBe('no_show');
      const row = await fetchRow(pastId);
      expect(row.status).toBe('no_show');
      expect(row.no_show_at).not.toBeNull();
    },
    TIMEOUT,
  );
});

describe('manager undo windows (L9 / Ruling 8)', () => {
  it(
    'staff undo refused and sees no undo actions; manager within 24h ok both ways',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, -3);
      const id = await insertAppointment(world, {
        status: 'completed',
        startAt,
        endAt: addHours(startAt, 1),
        completedAt: addHours(now, -1),
      });

      const refused = await captureRefused(() =>
        transition(world, id, 'no_show', staffActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect(refused.availableFrom).toBeNull();
      expect(await availableFor(world, id, staffActor)).toEqual([]);

      const undone = await transition(world, id, 'no_show', managerActor);
      expect(undone.status).toBe('no_show');
      let row = await fetchRow(id);
      expect(row.status).toBe('no_show');
      expect(row.no_show_at).not.toBeNull();

      const restored = await transition(world, id, 'completed', managerActor);
      expect(restored.status).toBe('completed');
      row = await fetchRow(id);
      expect(row.status).toBe('completed');
      expect(row.completed_at).not.toBeNull();
    },
    TIMEOUT,
  );

  it(
    'manager undo more than 24h after completion refused; actions disappear',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, -27);
      const id = await insertAppointment(world, {
        status: 'completed',
        startAt,
        endAt: addHours(startAt, 1),
        completedAt: addHours(now, -25),
      });

      const refused = await captureRefused(() =>
        transition(world, id, 'no_show', managerActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect(refused.availableFrom).toBeNull();
      expect(await availableFor(world, id, managerActor)).toEqual([]);
      expect((await fetchRow(id)).status).toBe('completed');
    },
    TIMEOUT,
  );

  it(
    'auto-completed row: manager to no_show within 7d ok, beyond 7d refused',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const okStart = addHours(now, -24 * 3 - 1);
      const okId = await insertAppointment(world, {
        status: 'completed',
        startAt: okStart,
        endAt: addHours(okStart, 1),
        completedAt: addHours(now, -24 * 3),
        autoCompleted: true,
      });
      const result = await transition(world, okId, 'no_show', managerActor);
      expect(result.status).toBe('no_show');
      expect((await fetchRow(okId)).no_show_at).not.toBeNull();

      const lateStart = addHours(now, -24 * 8 - 1);
      const lateId = await insertAppointment(world, {
        status: 'completed',
        startAt: lateStart,
        endAt: addHours(lateStart, 1),
        completedAt: addHours(now, -24 * 8),
        autoCompleted: true,
      });
      const refused = await captureRefused(() =>
        transition(world, lateId, 'no_show', managerActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect((await fetchRow(lateId)).status).toBe('completed');
    },
    TIMEOUT,
  );
});

describe('terminal rows and the DB backstop', () => {
  it(
    'cancelled refuses every transition; direct to rescheduled refused; SQL jump still 23514',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, -2);
      const cancelledId = await insertAppointment(world, {
        status: 'cancelled',
        startAt,
        endAt: addHours(startAt, 1),
      });

      const refused = await captureRefused(() =>
        transition(world, cancelledId, 'completed', managerActor),
      );
      expect(refused.code).toBe('TRANSITION_REFUSED');
      expect(refused.availableFrom).toBeNull();
      expect(await availableFor(world, cancelledId, managerActor)).toEqual([]);

      const liveStart = addHours(now, 4);
      const liveId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: liveStart,
        endAt: addHours(liveStart, 1),
      });
      const directReschedule = await captureRefused(() =>
        transition(world, liveId, 'rescheduled', staffActor),
      );
      expect(directReschedule.code).toBe('TRANSITION_REFUSED');

      let caught: unknown;
      try {
        await sqlDirect`
          update public.appointments
             set status = 'in_progress'
           where id = ${cancelledId}
        `;
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeTruthy();
      expect(sqlStateOf(caught)).toBe('23514');
    },
    TIMEOUT,
  );
});

describe('autoCompleteDue (L11)', () => {
  it(
    'flips confirmed rows ended >24h ago with stamps + count; leaves recent rows',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const oldStart = addHours(now, -26);
      const oldId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: oldStart,
        endAt: addHours(oldStart, 1),
      });
      const recentStart = addHours(now, -2);
      const recentId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: recentStart,
        endAt: addHours(recentStart, 1),
      });

      const result = await withPrivileged(({ db }) =>
        autoCompleteDue({
          tenantId: world.tenantId,
          db,
          actorType: 'system',
          role: null,
          memberId: null,
          userId: null,
        }),
      );
      expect(result.completed).toBe(1);

      const oldRow = await fetchRow(oldId);
      expect(oldRow.status).toBe('completed');
      expect(oldRow.auto_completed).toBe(true);
      expect(oldRow.completed_at).not.toBeNull();

      const recentRow = await fetchRow(recentId);
      expect(recentRow.status).toBe('confirmed');
      expect(recentRow.auto_completed).toBe(false);
    },
    TIMEOUT,
  );
});

describe('getAvailableTransitions for a future confirmed appointment', () => {
  it(
    'includes check-in/complete/no-show with availableFrom and cancel without',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = addHours(now, 48);
      const endAt = addHours(startAt, 1);
      const id = await insertAppointment(world, {
        status: 'confirmed',
        startAt,
        endAt,
      });

      const actions = await availableFor(world, id, staffActor);
      const byTo = new Map(actions.map((a) => [a.to, a]));
      expect([...byTo.keys()].sort()).toEqual([
        'cancelled',
        'completed',
        'in_progress',
        'no_show',
      ]);

      const checkIn = byTo.get('in_progress');
      expect(checkIn).toBeTruthy();
      expect(norm(checkIn?.availableFrom ?? '')).toBe(
        norm(addHours(startAt, -12)),
      );
      expect(norm(byTo.get('completed')?.availableFrom ?? '')).toBe(
        norm(startAt),
      );
      expect(norm(byTo.get('no_show')?.availableFrom ?? '')).toBe(norm(endAt));

      const cancel = byTo.get('cancelled');
      expect(cancel?.availableFrom).toBeNull();
      expect(cancel?.needsReason).toBe(false);
      for (const action of actions) {
        expect(action.blockedReason).toBeNull();
        expect(action.needsReason).toBe(false);
      }
    },
    TIMEOUT,
  );
});

describe('confirm and cancel stamps', () => {
  it(
    'pending->confirmed stamps confirmed_at; in_progress cancel needs a reason; system cancel stamps cancelled_by=system',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();

      const pendingStart = addHours(now, 24);
      const pendingId = await insertAppointment(world, {
        status: 'pending',
        startAt: pendingStart,
        endAt: addHours(pendingStart, 1),
      });
      const confirmed = await transition(
        world,
        pendingId,
        'confirmed',
        staffActor,
      );
      expect(confirmed.status).toBe('confirmed');
      expect(confirmed.availableFrom).toBeNull();
      expect((await fetchRow(pendingId)).confirmed_at).not.toBeNull();

      const liveStart = addHours(now, -1);
      const liveId = await insertAppointment(world, {
        status: 'in_progress',
        startAt: liveStart,
        endAt: addHours(liveStart, 1),
        checkedInAt: liveStart,
      });
      const noReason = await captureRefused(() =>
        transition(world, liveId, 'cancelled', staffActor),
      );
      expect(noReason.message).toBe('A reason is required.');

      const cancelled = await transition(
        world,
        liveId,
        'cancelled',
        staffActor,
        'Client asked to stop',
      );
      expect(cancelled.status).toBe('cancelled');
      const liveRow = await fetchRow(liveId);
      expect(liveRow.cancelled_at).not.toBeNull();
      expect(liveRow.cancelled_by).toBe('business');
      expect(liveRow.cancellation_reason).toBe('Client asked to stop');

      const sysStart = addHours(now, 30);
      const sysId = await insertAppointment(world, {
        status: 'pending',
        startAt: sysStart,
        endAt: addHours(sysStart, 1),
      });
      await transition(world, sysId, 'cancelled', systemActor);
      const sysRow = await fetchRow(sysId);
      expect(sysRow.status).toBe('cancelled');
      expect(sysRow.cancelled_by).toBe('system');
    },
    TIMEOUT,
  );
});
