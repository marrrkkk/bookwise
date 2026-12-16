import { sql } from 'drizzle-orm';
import { autoCompleteDue } from '@/lib/domain/appointments/transitions';
import { bustAvailabilityCache } from '@/lib/domain/scheduling/availability';
import {
  handleNotifySchedule,
  handleNotifySend,
} from '@/lib/domain/notifications/service';
import {
  handleSyncPull,
  handleSyncPush,
  handleSyncWatchRenew,
} from '@/lib/domain/sync/service';
import { chargeFeeById } from '@/lib/domain/payments/fees';
import {
  reconcilePayments,
  sweepOrphanPayments,
  syncPayouts,
} from '@/lib/domain/payments/ops';
import type { StripePort } from '@/lib/domain/payments/port';
import { getDirectDb } from '@/lib/db/client';
import { createStripePort } from '@/lib/integrations/stripe';
import { emitOutbox } from './enqueue';
import type { JobHandler, JobKind } from './types';

// Registered handlers (07-jobs-and-notifications §4). notify.send /
// notify.schedule_appointment landed in P4 (domain/notifications);
// sync.pull / sync.watch_renew / sync.push landed in P5
// (domain/sync/service); payments.charge_fee landed in Phase 9 M6
// (domain/payments/fees); payments.orphans / payouts.sync /
// payments.reconcile landed in M7 (domain/payments/ops);
// reports.refresh landed in Phase 10 (below).

const HOLD_EXPIRE_BATCH_LIMIT = 100;
const EXPIRE_PENDING_BATCH_LIMIT = 100;
const AUTO_COMPLETE_TENANT_LIMIT = 100;

interface ExpiredHoldRow {
  id: string;
  tenant_id: string;
  staff_profile_id: string;
  service_id: string;
}

// hold.expire (every 60s): global sweep on the privileged runner.
// Each deleted hold pins its own tenant in the DELETE and emits
// slot.released (aggregate = the hold id) in the same transaction.
export const holdExpireHandler: JobHandler = async (ctx) => {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, tenant_id::text as tenant_id,
           staff_profile_id::text as staff_profile_id,
           service_id::text as service_id
      from public.slot_holds
     where expires_at <= now()
     order by expires_at asc, id asc
     limit ${HOLD_EXPIRE_BATCH_LIMIT}
  `)) as unknown as ExpiredHoldRow[];

  const tenants = new Set<string>();
  for (const row of rows) {
    const deleted = (await ctx.db.execute(sql`
      delete from public.slot_holds
       where id = ${row.id} and tenant_id = ${row.tenant_id}
       returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    if (!deleted[0]) {
      continue;
    }
    await emitOutbox(ctx.db, {
      tenantId: row.tenant_id,
      type: 'slot.released',
      aggregateId: row.id,
      payload: {
        slotHoldId: row.id,
        staffProfileId: row.staff_profile_id,
        serviceId: row.service_id,
        reason: 'expired',
      },
    });
    tenants.add(row.tenant_id);
  }
  for (const tenantId of tenants) {
    bustAvailabilityCache(tenantId);
  }
};

interface PendingAppointmentRow {
  id: string;
  tenant_id: string;
}

// appointment.expire_pending (every 5 min): cancel pending
// appointments past their tenant hold window (created_at +
// hold_minutes < now()), whatever the source — the Phase 9
// save_card pending state expires through this same generic path.
// Bounded per run; the cron cadence drains any remainder.
export const appointmentExpirePendingHandler: JobHandler = async (ctx) => {
  const rows = (await ctx.db.execute(sql`
    select a.id::text as id, a.tenant_id::text as tenant_id
      from public.appointments a
      join public.tenants t on t.id = a.tenant_id
     where a.status = 'pending'
       and a.created_at < now() - (t.hold_minutes || ' minutes')::interval
     order by a.created_at asc, a.id asc
     limit ${EXPIRE_PENDING_BATCH_LIMIT}
  `)) as unknown as PendingAppointmentRow[];

  const tenants = new Set<string>();
  for (const row of rows) {
    const updated = (await ctx.db.execute(sql`
      update public.appointments
         set status = 'cancelled', cancelled_at = now(),
             cancelled_by = 'system'
       where id = ${row.id} and tenant_id = ${row.tenant_id}
         and status = 'pending'
       returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    if (!updated[0]) {
      continue;
    }
    // Mirror manageBooking/transitions: a cancelled class seat frees
    // the place.
    await ctx.db.execute(sql`
      update public.class_attendees
         set status = 'cancelled'
       where appointment_id = ${row.id}
         and tenant_id = ${row.tenant_id}
         and status <> 'cancelled'
    `);
    await emitOutbox(ctx.db, {
      tenantId: row.tenant_id,
      type: 'appointment.cancelled',
      aggregateId: row.id,
      payload: {
        appointmentId: row.id,
        by: 'system',
        reason: 'hold_window_expired',
      },
    });
    tenants.add(row.tenant_id);
  }
  for (const tenantId of tenants) {
    bustAvailabilityCache(tenantId);
  }
};

interface DueTenantRow {
  tenant_id: string;
}

// appointment.auto_complete (every 15 min): the >24h-past-end rule
// lives in transitions.autoCompleteDue (transitions.ts Ruling 11);
// this handler only fans it out per tenant that has due rows, on the
// runner transaction with a synthesized system actor (no member).
export const appointmentAutoCompleteHandler: JobHandler = async (ctx) => {
  const rows = (await ctx.db.execute(sql`
    select distinct tenant_id::text as tenant_id
      from public.appointments
     where status in ('confirmed', 'in_progress')
       and end_at < now() - interval '24 hours'
     order by tenant_id asc
     limit ${AUTO_COMPLETE_TENANT_LIMIT}
  `)) as unknown as DueTenantRow[];

  for (const row of rows) {
    await autoCompleteDue({
      tenantId: row.tenant_id,
      db: ctx.db,
      actorType: 'system',
      memberId: null,
      role: null,
      userId: null,
    });
  }
};

function chargeFeePayloadText(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

// payments.charge_fee (Phase 9 M6): off-session fee charge on the
// runner transaction. The Stripe port is injectable (default: env
// factory) so tests drive the fake through the same handler shape
// the runner registers. ProviderUnavailableError propagates — the
// runner retries within the money-kind cap (3, backoff.ts) and the
// PI idempotency key keeps retries to one intent.
export function createPaymentsChargeFeeHandler(stripe: StripePort): JobHandler {
  return async (ctx) => {
    if (!ctx.tenantId) {
      return;
    }
    const paymentId = chargeFeePayloadText(ctx.payload, 'paymentId');
    if (!paymentId) {
      throw new Error('payments.charge_fee payload missing paymentId');
    }
    await chargeFeeById(
      { tenantId: ctx.tenantId, db: ctx.db },
      paymentId,
      stripe,
    );
  };
}

export const paymentsChargeFeeHandler: JobHandler =
  createPaymentsChargeFeeHandler(createStripePort());

// payments.orphans (hourly, cron route sweep) / payouts.sync +
// payments.reconcile (daily). Global sweeps: ctx.tenantId is null
// and the domain fns pin tenants from the rows they touch. The
// daily kinds have no cron-route enqueue yet (the route enqueues
// SWEEP_KINDS only) — whoever schedules them enqueues one row per
// day; the runner claims them once registered here. Same injectable
// port shape as charge_fee so tests drive the fake.
export function createPaymentsOrphansHandler(stripe: StripePort): JobHandler {
  return async (ctx) => {
    await sweepOrphanPayments(ctx.db, stripe);
  };
}

export function createPayoutsSyncHandler(stripe: StripePort): JobHandler {
  return async (ctx) => {
    await syncPayouts(ctx.db, stripe);
  };
}

export function createPaymentsReconcileHandler(stripe: StripePort): JobHandler {
  return async (ctx) => {
    await reconcilePayments(ctx.db, stripe);
  };
}

export const paymentsOrphansHandler: JobHandler =
  createPaymentsOrphansHandler(createStripePort());

export const payoutsSyncHandler: JobHandler =
  createPayoutsSyncHandler(createStripePort());

export const paymentsReconcileHandler: JobHandler =
  createPaymentsReconcileHandler(createStripePort());

// reports.refresh (every 5 min, cron route sweep): REFRESH both
// reporting MVs CONCURRENTLY, then stamp reporting_meta for every
// tenant. REFRESH ... CONCURRENTLY cannot run inside the runner's
// handler transaction, so the refreshes run on a fresh direct-pool
// connection through the injectable executor (fixed literal
// statements only — no interpolation), BEFORE any ctx.db query; the
// meta upsert then rides the handler transaction. ASSUMPTION (R1
// 0043): reporting_meta(tenant_id, mv_name, refreshed_at) with a
// unique/PK on (tenant_id, mv_name), and both MVs carry the unique
// indexes CONCURRENTLY refresh requires. A refresh failure propagates
// (runner retries); reads never touch the MVs on this path, so a
// stale MV only shows as an older asOf.
export type RefreshExecutor = (statement: string) => Promise<void>;

const refreshMvOnDirectPool: RefreshExecutor = async (statement) => {
  await getDirectDb().$client.unsafe(statement);
};

export function createReportsRefreshHandler(
  runRefresh: RefreshExecutor,
): JobHandler {
  return async (ctx) => {
    await runRefresh(
      'refresh materialized view concurrently public.mv_visits_daily',
    );
    await runRefresh(
      'refresh materialized view concurrently public.mv_occupancy_daily',
    );
    await ctx.db.execute(sql`
      insert into public.reporting_meta (tenant_id, mv_name, refreshed_at)
      select t.id, mv.mv_name, now()
        from public.tenants t
        cross join (values ('mv_visits_daily'), ('mv_occupancy_daily')) mv(mv_name)
       where t.deleted_at is null
      on conflict (tenant_id, mv_name)
        do update set refreshed_at = excluded.refreshed_at
    `);
  };
}

export const reportsRefreshHandler: JobHandler = createReportsRefreshHandler(
  refreshMvOnDirectPool,
);

export const JOB_HANDLERS: Partial<Record<JobKind, JobHandler>> = {
  'hold.expire': holdExpireHandler,
  'appointment.expire_pending': appointmentExpirePendingHandler,
  'appointment.auto_complete': appointmentAutoCompleteHandler,
  'notify.schedule_appointment': handleNotifySchedule,
  'notify.send': handleNotifySend,
  'sync.pull': handleSyncPull,
  'sync.watch_renew': handleSyncWatchRenew,
  'sync.push': handleSyncPush,
  'payments.charge_fee': paymentsChargeFeeHandler,
  'payments.orphans': paymentsOrphansHandler,
  'payouts.sync': payoutsSyncHandler,
  'payments.reconcile': paymentsReconcileHandler,
  'reports.refresh': reportsRefreshHandler,
};
