// Prerequisite: run `npm run db:reset` first (migrations through 0038
// applied). Phase 8 P3 proof for the outbox + job runner + cron
// endpoint: dedupe (job-02), claim+run, stuck recovery (job-03),
// poison → dead (job-04), backoff (job-05), outbox dispatch,
// member-tenant emits under 0038, pay-14 cron auth, and the
// auto_complete / expire_pending handlers. Workspace scaffolding is
// the slim direct-SQL world from schema-phase8.test.ts.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { POST } from '../../app/api/webhooks/jobs/route';
import { getDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { nextDelayMs, maxAttemptsFor } from '../../lib/jobs/backoff';
import { dispatchOutbox } from '../../lib/jobs/dispatch';
import {
  emitOutbox,
  enqueueJob,
  type EnqueueJobResult,
} from '../../lib/jobs/enqueue';
import { resetStuckJobs, runDueJobs } from '../../lib/jobs/runner';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

interface World {
  tenantId: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
  serviceId: string;
  clientId: string;
  staffProfileId: string;
}

async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`jobs-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const [tenant] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${uniq('jobs-p8')}, 'Jobs Phase8 Test', 'UTC', 'USD')
    returning id
  `;
  if (!tenant) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(tenant.id);
  const [location] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenant.id}, 'Main', 'UTC')
    returning id
  `;
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenant.id}, 'appointment', 'Test Service', ${uniq('svc')}, 60, 1)
    returning id
  `;
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${tenant.id}, 'Test', ${`${uniq('c')}@example.test`}, ${`+1555${suffix}`})
    returning id
  `;
  const [ownerMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${ownerUserId}, ${`owner-${suffix}@example.test`}, 'Owner', 'owner')
    returning id
  `;
  const [staffMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${randomUUID()}, ${`m-${suffix}@example.test`}, 'Staff', 'staff')
    returning id
  `;
  const [staff] = staffMember
    ? await sqlDirect<{ id: string }[]>`
        insert into public.staff_profiles (tenant_id, member_id)
        values (${tenant.id}, ${staffMember.id})
        returning id
      `
    : [];
  if (!location || !service || !client || !ownerMember || !staff) {
    throw new Error('world fixture insert returned no row');
  }
  return {
    tenantId: tenant.id,
    ownerUserId,
    ownerMemberId: ownerMember.id,
    locationId: location.id,
    serviceId: service.id,
    clientId: client.id,
    staffProfileId: staff.id,
  };
}

function ownerCtx(world: World) {
  return {
    tenantId: world.tenantId,
    memberId: world.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: world.ownerUserId,
  };
}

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

function offsetHours(iso: string, hours: number): string {
  return Temporal.Instant.from(iso).add({ hours }).toString();
}

interface AppointmentOpts {
  status: string;
  startAt: string;
  endAt: string;
  createdAt?: string;
}

async function insertAppointment(
  world: World,
  opts: AppointmentOpts,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, duration_minutes, service_name,
      service_price_minor, status, source, created_at
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffProfileId}, ${world.clientId},
      ${opts.startAt}, ${opts.endAt}, 'UTC',
      60, 'Test Service', 1000,
      ${opts.status}, 'admin',
      coalesce(${opts.createdAt ?? null}::timestamptz, now())
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function insertHold(
  world: World,
  expiresAtOffsetMinutes: number,
): Promise<string> {
  const now = await dbNow();
  const start = offsetHours(now, 48);
  const end = offsetHours(now, 49);
  const expires = Temporal.Instant.from(now)
    .add({ minutes: expiresAtOffsetMinutes })
    .toString();
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.slot_holds (
      tenant_id, staff_profile_id, service_id, session_key, occupancy, expires_at
    )
    values (
      ${world.tenantId}, ${world.staffProfileId}, ${world.serviceId},
      ${uniq('session')}, tstzrange(${start}, ${end}, '[)'), ${expires}
    )
    returning id
  `;
  if (!row) {
    throw new Error('slot hold insert returned no row');
  }
  return row.id;
}

function pgCodeOf(error: unknown): string | undefined {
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

// The outbox append-only trigger fires on the tenant cascade for
// non-superuser connections, so cleanup disables it momentarily
// (0036/0037 pattern, as in policies.test.ts).
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.jobs where tenant_id = ${id}`;
  await sqlDirect`delete from public.slot_holds where tenant_id = ${id}`;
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

describe('jobs runner + outbox (job-02..05, pay-14)', () => {
  it(
    'job-02: five enqueues with one dedupe_key produce one row; only the first reports enqueued',
    async () => {
      const world = await makeWorld();
      const key = uniq('dedupe');
      const results = await withPrivileged(async ({ db }) => {
        const out: EnqueueJobResult[] = [];
        for (let i = 0; i < 5; i += 1) {
          out.push(
            await enqueueJob(db, {
              tenantId: world.tenantId,
              kind: 'hold.expire',
              payload: {},
              dedupeKey: key,
            }),
          );
        }
        return out;
      });
      expect(results[0]?.enqueued).toBe(true);
      expect(results[0]?.jobId).toBeTruthy();
      for (const rest of results.slice(1)) {
        expect(rest.enqueued).toBe(false);
        expect(rest.jobId).toBeNull();
      }
      const [row] = await sqlDirect<Array<{ n: number; max_attempts: number }>>`
        select count(*)::int as n, max(max_attempts) as max_attempts
          from public.jobs
         where tenant_id = ${world.tenantId} and dedupe_key = ${key}
      `;
      expect(row?.n).toBe(1);
      expect(row?.max_attempts).toBe(8);
    },
    TIMEOUT,
  );

  it(
    'claim+run: hold.expire deletes the expired hold, keeps the live one, emits slot.released, job done',
    async () => {
      const world = await makeWorld();
      const expiredHoldId = await insertHold(world, -1);
      const liveHoldId = await insertHold(world, 10);
      const { jobId } = await withPrivileged(({ db }) =>
        enqueueJob(db, {
          tenantId: world.tenantId,
          kind: 'hold.expire',
          payload: {},
          dedupeKey: uniq('hold-expire'),
        }),
      );
      if (!jobId) {
        throw new Error('hold.expire job was not enqueued');
      }

      const run = await runDueJobs();
      expect(run.done).toBeGreaterThanOrEqual(1);

      const holds = await sqlDirect<{ id: string }[]>`
        select id::text as id from public.slot_holds
         where tenant_id = ${world.tenantId}
      `;
      expect(holds.map((h) => h.id)).toEqual([liveHoldId]);

      const [event] = await sqlDirect<
        Array<{
          type: string;
          aggregate_id: string;
          payload: { staffProfileId: string; serviceId: string };
        }>
      >`
        select type, aggregate_id::text as aggregate_id, payload
          from public.outbox_events
         where tenant_id = ${world.tenantId} and type = 'slot.released'
      `;
      expect(event?.type).toBe('slot.released');
      expect(event?.aggregate_id).toBe(expiredHoldId);
      expect(event?.payload.staffProfileId).toBe(world.staffProfileId);
      expect(event?.payload.serviceId).toBe(world.serviceId);

      const [job] = await sqlDirect<{ state: string }[]>`
        select state::text as state from public.jobs where id = ${jobId}
      `;
      expect(job?.state).toBe('done');
    },
    TIMEOUT,
  );

  it(
    'job-03: stuck running job is reset to queued (attempts unchanged) and then runs',
    async () => {
      const world = await makeWorld();
      const { jobId } = await withPrivileged(({ db }) =>
        enqueueJob(db, {
          tenantId: world.tenantId,
          kind: 'hold.expire',
          payload: {},
          dedupeKey: uniq('stuck'),
        }),
      );
      if (!jobId) {
        throw new Error('stuck job was not enqueued');
      }
      await sqlDirect`
        update public.jobs
           set state = 'running', locked_by = 'dead-worker',
               locked_until = now() - interval '1 minute'
         where id = ${jobId}
      `;

      const now = await dbNow();
      const reset = await withPrivileged(({ db }) => resetStuckJobs(db, now));
      expect(reset).toBeGreaterThanOrEqual(1);

      const [before] = await sqlDirect<
        Array<{ state: string; attempts: number; locked_by: string | null }>
      >`
        select state::text as state, attempts, locked_by
          from public.jobs where id = ${jobId}
      `;
      expect(before?.state).toBe('queued');
      expect(before?.attempts).toBe(0);
      expect(before?.locked_by).toBeNull();

      await runDueJobs();
      const [after] = await sqlDirect<{ state: string }[]>`
        select state::text as state from public.jobs where id = ${jobId}
      `;
      expect(after?.state).toBe('done');
    },
    TIMEOUT,
  );

  it(
    'job-04: poison handler retries then parks dead at max_attempts=2, row retained',
    async () => {
      const world = await makeWorld();
      const { jobId } = await withPrivileged(({ db }) =>
        enqueueJob(db, {
          tenantId: world.tenantId,
          kind: 'hold.expire',
          payload: {},
          dedupeKey: uniq('poison'),
          maxAttempts: 2,
        }),
      );
      if (!jobId) {
        throw new Error('poison job was not enqueued');
      }
      const poison = {
        'hold.expire': async () => {
          throw new Error('boom');
        },
      };

      const first = await runDueJobs({ handlers: poison });
      expect(first.retried).toBe(1);
      const [afterFirst] = await sqlDirect<
        Array<{ state: string; attempts: number; last_error: string }>
      >`
        select state::text as state, attempts, last_error
          from public.jobs where id = ${jobId}
      `;
      expect(afterFirst?.state).toBe('queued');
      expect(afterFirst?.attempts).toBe(1);
      expect(afterFirst?.last_error).toContain('boom');

      // Backoff put run_at in the future; force it due for run two.
      await sqlDirect`update public.jobs set run_at = now() where id = ${jobId}`;
      const second = await runDueJobs({ handlers: poison });
      expect(second.dead).toBe(1);

      const [afterSecond] = await sqlDirect<
        Array<{ state: string; attempts: number; last_error: string }>
      >`
        select state::text as state, attempts, last_error
          from public.jobs where id = ${jobId}
      `;
      expect(afterSecond?.state).toBe('dead');
      expect(afterSecond?.attempts).toBe(2);
      expect(afterSecond?.last_error).toContain('boom');

      await runDueJobs({ handlers: poison });
      const [retained] = await sqlDirect<
        Array<{ state: string; attempts: number }>
      >`
        select state::text as state, attempts
          from public.jobs where id = ${jobId}
      `;
      expect(retained?.state).toBe('dead');
      expect(retained?.attempts).toBe(2);
    },
    TIMEOUT,
  );

  it('job-05: backoff is min(2^attempt s, 3600 s) ±20% jitter; max attempts per kind class', () => {
    const exact = () => 0.5;
    expect(nextDelayMs(0, 'notify.send', exact)).toBe(1_000);
    expect(nextDelayMs(1, 'notify.send', exact)).toBe(2_000);
    expect(nextDelayMs(2, 'sync.pull', exact)).toBe(4_000);
    expect(nextDelayMs(10, 'notify.send', exact)).toBe(1_024_000);
    expect(nextDelayMs(12, 'sync.pull', exact)).toBe(3_600_000);
    expect(nextDelayMs(30, 'notify.send', exact)).toBe(3_600_000);

    expect(nextDelayMs(0, 'notify.send', () => 0)).toBe(800);
    expect(nextDelayMs(12, 'sync.pull', () => 0)).toBe(2_880_000);
    expect(nextDelayMs(0, 'notify.send', () => 1)).toBe(1_200);
    const jittered = nextDelayMs(4, 'notify.send', () => 0.999);
    expect(jittered).toBeGreaterThanOrEqual(12_800);
    expect(jittered).toBeLessThanOrEqual(19_200);

    expect(maxAttemptsFor('notify.send')).toBe(8);
    expect(maxAttemptsFor('notify.schedule_appointment')).toBe(8);
    expect(maxAttemptsFor('hold.expire')).toBe(8);
    expect(maxAttemptsFor('sync.pull')).toBe(12);
    expect(maxAttemptsFor('sync.watch_renew')).toBe(12);
    expect(maxAttemptsFor('sync.push')).toBe(12);
    expect(maxAttemptsFor('payments.reconcile')).toBe(3);
    expect(maxAttemptsFor('payments.orphans')).toBe(3);
  });

  it(
    'dispatch: appointment.created becomes a notify.schedule_appointment job and runs (P4 handler)',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const appointmentId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: offsetHours(now, 24),
        endAt: offsetHours(now, 25),
      });
      const outboxId = await withPrivileged(({ db }) =>
        emitOutbox(db, {
          tenantId: world.tenantId,
          type: 'appointment.created',
          aggregateId: appointmentId,
          payload: { appointmentId },
        }),
      );

      const dispatched = await dispatchOutbox();
      expect(dispatched.processed).toBeGreaterThanOrEqual(1);
      expect(dispatched.enqueued).toBeGreaterThanOrEqual(1);

      const [job] = await sqlDirect<
        Array<{
          state: string;
          payload: { appointmentId: string; lifecycle: string };
        }>
      >`
        select state::text as state, payload from public.jobs
         where tenant_id = ${world.tenantId}
           and kind = 'notify.schedule_appointment'
      `;
      expect(job?.state).toBe('queued');
      expect(job?.payload.appointmentId).toBe(appointmentId);
      expect(job?.payload.lifecycle).toBe('created');

      const [event] = await sqlDirect<Array<{ dispatched_at: string | null }>>`
        select dispatched_at::text as dispatched_at
          from public.outbox_events where id = ${outboxId}
      `;
      expect(event?.dispatched_at).not.toBeNull();

      // notify.* handlers landed in P4: the runner now claims the
      // schedule job and it queues the confirmation delivery.
      await runDueJobs();
      const [jobAfter] = await sqlDirect<{ state: string }[]>`
        select state::text as state from public.jobs
         where tenant_id = ${world.tenantId}
           and kind = 'notify.schedule_appointment'
      `;
      expect(jobAfter?.state).toBe('done');
      const deliveries = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.notification_deliveries
         where tenant_id = ${world.tenantId} and appointment_id = ${appointmentId}
      `;
      expect(deliveries.map((d) => d.status)).toContain('queued');
    },
    TIMEOUT,
  );

  it(
    'member emit (0038): withTenant enqueueJob/emitOutbox insert for own tenant; other-tenant insert refused 42501',
    async () => {
      const world = await makeWorld();
      const other = await makeWorld();

      const emitted = await withTenant(ownerCtx(world), async (ctx) => {
        const job = await enqueueJob(ctx.db, {
          tenantId: world.tenantId,
          kind: 'notify.send',
          payload: { deliveryId: randomUUID() },
          dedupeKey: uniq('member-job'),
        });
        const aggregateId = randomUUID();
        const eventId = await emitOutbox(ctx.db, {
          tenantId: world.tenantId,
          type: 'appointment.created',
          aggregateId,
          payload: { appointmentId: aggregateId },
        });
        return { job, eventId };
      });
      expect(emitted.job.enqueued).toBe(true);
      expect(emitted.job.jobId).toBeTruthy();
      expect(emitted.eventId).toBeTruthy();

      let caught: unknown;
      try {
        await withTenant(ownerCtx(world), async (ctx) => {
          await enqueueJob(ctx.db, {
            tenantId: other.tenantId,
            kind: 'notify.send',
            payload: {},
            dedupeKey: uniq('member-foreign'),
          });
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeTruthy();
      expect(pgCodeOf(caught)).toBe('42501');
    },
    TIMEOUT,
  );

  it(
    'pay-14: cron route 401 with no secret configured and with wrong bearer; 202 + sweep jobs with the right bearer',
    async () => {
      const secret = uniq('cron-secret');
      const requestFor = (token: string, body?: unknown) =>
        new Request('http://localhost/api/webhooks/jobs', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body ?? { kind: 'all' }),
        });

      const savedSecret = process.env.CRON_SECRET;
      try {
        delete process.env.CRON_SECRET;
        const noSecret = await POST(requestFor('anything'));
        expect(noSecret.status).toBe(401);

        process.env.CRON_SECRET = secret;
        const wrong = await POST(requestFor('not-the-secret'));
        expect(wrong.status).toBe(401);

        const right = await POST(requestFor(secret));
        expect(right.status).toBe(202);
        const body = (await right.json()) as { enqueued: string[] };
        expect(body.enqueued).toContain('hold.expire');
        expect(body.enqueued).toContain('appointment.expire_pending');
        expect(body.enqueued).toContain('appointment.auto_complete');

        const [job] = await sqlDirect<
          Array<{ kind: string; dedupe_key: string }>
        >`
          select kind, dedupe_key from public.jobs
           where tenant_id is null and kind = 'hold.expire'
             and dedupe_key like 'hold.expire:%'
           order by created_at desc
           limit 1
        `;
        expect(job?.kind).toBe('hold.expire');
        expect(job?.dedupe_key).toMatch(/^hold\.expire:\d+$/);

        // Unregistered kinds (sync.* until P5) skip silently.
        const sync = await POST(requestFor(secret, { kind: 'sync.pull' }));
        expect(sync.status).toBe(202);
        const syncBody = (await sync.json()) as { enqueued: string[] };
        expect(syncBody.enqueued).toEqual([]);
      } finally {
        if (savedSecret === undefined) {
          delete process.env.CRON_SECRET;
        } else {
          process.env.CRON_SECRET = savedSecret;
        }
      }
    },
    TIMEOUT,
  );

  it(
    'appointment.auto_complete handler completes past-grace appointments only (auto_completed=true)',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const dueId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: offsetHours(now, -26),
        endAt: offsetHours(now, -25),
      });
      const recentId = await insertAppointment(world, {
        status: 'confirmed',
        startAt: offsetHours(now, 1),
        endAt: offsetHours(now, 2),
      });

      await withPrivileged(({ db }) =>
        enqueueJob(db, {
          tenantId: world.tenantId,
          kind: 'appointment.auto_complete',
          payload: {},
          dedupeKey: uniq('auto-complete'),
        }),
      );
      await runDueJobs();

      const rows = await sqlDirect<
        Array<{
          id: string;
          status: string;
          auto_completed: boolean;
          completed_at: string | null;
        }>
      >`
        select id::text as id, status::text as status, auto_completed,
               completed_at::text as completed_at
          from public.appointments
         where id in (${dueId}, ${recentId})
         order by start_at asc
      `;
      expect(rows[0]?.id).toBe(dueId);
      expect(rows[0]?.status).toBe('completed');
      expect(rows[0]?.auto_completed).toBe(true);
      expect(rows[0]?.completed_at).not.toBeNull();
      expect(rows[1]?.id).toBe(recentId);
      expect(rows[1]?.status).toBe('confirmed');
      expect(rows[1]?.auto_completed).toBe(false);
    },
    TIMEOUT,
  );

  it(
    'appointment.expire_pending handler cancels pending past the hold window (system) and leaves recent pending alone',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      // Bare tenants default hold_minutes=10.
      const staleId = await insertAppointment(world, {
        status: 'pending',
        startAt: offsetHours(now, 24 * 7),
        endAt: offsetHours(now, 24 * 7 + 1),
        createdAt: Temporal.Instant.from(now)
          .subtract({ minutes: 30 })
          .toString(),
      });
      const recentId = await insertAppointment(world, {
        status: 'pending',
        startAt: offsetHours(now, 24 * 8),
        endAt: offsetHours(now, 24 * 8 + 1),
      });

      await withPrivileged(({ db }) =>
        enqueueJob(db, {
          tenantId: world.tenantId,
          kind: 'appointment.expire_pending',
          payload: {},
          dedupeKey: uniq('expire-pending'),
        }),
      );
      await runDueJobs();

      const [stale] = await sqlDirect<
        Array<{ status: string; cancelled_by: string | null }>
      >`
        select status::text as status, cancelled_by
          from public.appointments where id = ${staleId}
      `;
      expect(stale?.status).toBe('cancelled');
      expect(stale?.cancelled_by).toBe('system');

      const [recent] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.appointments
         where id = ${recentId}
      `;
      expect(recent?.status).toBe('pending');

      const [event] = await sqlDirect<Array<{ type: string }>>`
        select type from public.outbox_events
         where tenant_id = ${world.tenantId}
           and aggregate_id = ${staleId}
           and type = 'appointment.cancelled'
      `;
      expect(event?.type).toBe('appointment.cancelled');
    },
    TIMEOUT,
  );
});
