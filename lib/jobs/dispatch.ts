import { sql, type SQL } from 'drizzle-orm';
import { withPrivileged } from '@/lib/db/privileged';
import { enqueueJob } from './enqueue';
import type { PrivilegedRunner } from './runner';

// Outbox dispatcher (§3 ordering rule): in ONE privileged
// transaction, claim the oldest undispatched event per aggregate
// (window over coalesce(aggregate_id, id), so null-aggregate events
// claim by their own id and never block each other), map each event
// type to its job, enqueue, and stamp dispatched_at — all in the
// same tx, so an event is never marked dispatched without its job
// (or vice versa). Enqueue and the stamp commit or roll back
// together; a re-dispatch after rollback re-derives the same
// dedupe_key and stays idempotent.
//
// Phase 8 mapping: appointment.created/.cancelled/.rescheduled →
// notify.schedule_appointment (P4 interprets the lifecycle).
// appointment.created/.rescheduled/.cancelled/.completed additionally
// fan out sync.push per active export/two_way connection of the
// appointment's staff member (P5; cancelled → op delete). Everything
// else is marked dispatched with no job: slot.released (waitlist
// Phase 12), appointment.no_show/.confirmed (review.request Phase
// 12) and outbound webhooks (Phase 12) register their mapping in the
// phase that owns the consumer, before those consumers have
// production events to lose. Jobs for unregistered kinds simply wait
// queued — the runner claim filter skips them.

export interface DispatchOutboxDeps {
  withDb?: PrivilegedRunner;
  nowISO?: string;
  batchSize?: number;
}

export interface DispatchOutboxResult {
  processed: number;
  enqueued: number;
}

const DISPATCH_BATCH_SIZE = 20;

const LIFECYCLE_BY_TYPE: Record<string, string> = {
  'appointment.created': 'created',
  'appointment.cancelled': 'cancelled',
  'appointment.rescheduled': 'rescheduled',
};

const SYNC_PUSH_TYPES = new Set([
  'appointment.created',
  'appointment.rescheduled',
  'appointment.cancelled',
  'appointment.completed',
]);

interface OutboxRow {
  id: string;
  tenant_id: string;
  type: string;
  aggregate_id: string | null;
  payload: Record<string, unknown>;
}

function nowSql(nowISO?: string): SQL {
  return nowISO ? sql`${nowISO}::timestamptz` : sql`now()`;
}

function payloadText(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function appointmentIdFor(row: OutboxRow): string | null {
  if (row.type === 'appointment.rescheduled') {
    return (
      payloadText(row.payload, 'newAppointmentId') ??
      payloadText(row.payload, 'appointmentId') ??
      row.aggregate_id
    );
  }
  return row.aggregate_id ?? payloadText(row.payload, 'appointmentId');
}

export async function dispatchOutbox(
  deps: DispatchOutboxDeps = {},
): Promise<DispatchOutboxResult> {
  const withDb = deps.withDb ?? withPrivileged;
  const batchSize = deps.batchSize ?? DISPATCH_BATCH_SIZE;
  const result: DispatchOutboxResult = { processed: 0, enqueued: 0 };

  await withDb(async ({ db }) => {
    const rows = (await db.execute(sql`
      select e.id::text as id, e.tenant_id::text as tenant_id,
             e.type, e.aggregate_id::text as aggregate_id, e.payload
        from public.outbox_events e
        join (
          select id
            from (
              select id,
                     row_number() over (
                       partition by coalesce(aggregate_id, id)
                       order by created_at asc, id asc
                     ) as rn,
                     created_at
                from public.outbox_events
               where dispatched_at is null
            ) oldest_per_aggregate
           where rn = 1
           order by created_at asc, id asc
           limit ${batchSize}
        ) picked on picked.id = e.id
       order by e.created_at asc, e.id asc
          for update of e skip locked
    `)) as unknown as OutboxRow[];

    for (const row of rows) {
      const lifecycle = LIFECYCLE_BY_TYPE[row.type];
      const appointmentId = lifecycle ? appointmentIdFor(row) : null;
      if (lifecycle && appointmentId) {
        const enqueued = await enqueueJob(db, {
          tenantId: row.tenant_id,
          kind: 'notify.schedule_appointment',
          payload: { appointmentId, lifecycle },
          dedupeKey: `notify.schedule_appointment:${appointmentId}:${lifecycle}`,
        });
        if (enqueued.enqueued) {
          result.enqueued += 1;
        }
      }
      if (SYNC_PUSH_TYPES.has(row.type)) {
        const syncAppointmentId =
          appointmentId ??
          payloadText(row.payload, 'appointmentId') ??
          row.aggregate_id;
        if (syncAppointmentId) {
          const staffRows = (await db.execute(sql`
            select staff_profile_id::text as staff_profile_id
              from public.appointments
             where id = ${syncAppointmentId} and tenant_id = ${row.tenant_id}
             limit 1
          `)) as unknown as Array<{ staff_profile_id: string }>;
          const staffProfileId = staffRows[0]?.staff_profile_id;
          if (staffProfileId) {
            const connectionRows = (await db.execute(sql`
              select id::text as id
                from public.calendar_connections
               where tenant_id = ${row.tenant_id}
                 and staff_profile_id = ${staffProfileId}
                 and revoked_at is null
                 and direction in ('export', 'two_way')
               order by id asc
            `)) as unknown as Array<{ id: string }>;
            const op =
              row.type === 'appointment.cancelled' ? 'delete' : 'upsert';
            for (const connection of connectionRows) {
              // op rides the dedupe key: jobs.dedupe_key is unique
              // forever (0036), so a created-upsert key would block
              // the later cancel-delete for the same pair.
              const enqueued = await enqueueJob(db, {
                tenantId: row.tenant_id,
                kind: 'sync.push',
                payload: {
                  appointmentId: syncAppointmentId,
                  connectionId: connection.id,
                  op,
                },
                dedupeKey: `sync.push:${syncAppointmentId}:${connection.id}:${op}`,
              });
              if (enqueued.enqueued) {
                result.enqueued += 1;
              }
            }
          }
        }
      }
      await db.execute(sql`
        update public.outbox_events
           set dispatched_at = ${nowSql(deps.nowISO)}
         where id = ${row.id}
      `);
      result.processed += 1;
    }
  });
  return result;
}
