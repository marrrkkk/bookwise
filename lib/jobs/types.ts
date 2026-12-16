import type { Tx } from '@/lib/domain/tenancy/context';

// Phase 8 job catalogue (07-jobs-and-notifications §4) + Phase 9
// payments.charge_fee and the M7 ops sweeps (payments.orphans,
// payouts.sync, payments.reconcile) + Phase 10 reports.refresh.
// Kinds are text in the jobs table, so later phases register new
// handlers against this runner without schema changes (waitlist.*).
export const JOB_KINDS = [
  'hold.expire',
  'appointment.expire_pending',
  'appointment.auto_complete',
  'notify.send',
  'notify.schedule_appointment',
  'sync.pull',
  'sync.watch_renew',
  'sync.push',
  'payments.charge_fee',
  'payments.orphans',
  'payouts.sync',
  'payments.reconcile',
  'reports.refresh',
] as const;

export type JobKind = (typeof JOB_KINDS)[number];

// One handler invocation: its own privileged transaction (db), the
// tenant pinned from the job row (null for global sweeps, whose
// handlers pin per-row tenants from the rows they touch), and the
// attempt count before this run (0 on first delivery).
export interface JobContext {
  tenantId: string | null;
  db: Tx;
  jobId: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  attempt: number;
}

export type JobHandler = (ctx: JobContext) => Promise<void>;

export interface NotifyScheduleAppointmentPayload {
  appointmentId: string;
  lifecycle?: 'created' | 'cancelled' | 'rescheduled';
}

export interface NotifySendPayload {
  deliveryId?: string;
  appointmentId?: string;
}

export interface SyncPullPayload {
  connectionId?: string;
}

export interface SyncPushPayload {
  appointmentId?: string;
  connectionId?: string;
}

export interface ChargeFeePayload {
  paymentId?: string;
}

// M7 sweeps are global (tenantId null on the job row): payments.
// orphans hourly via the cron route, payouts.sync / payments.
// reconcile daily (enqueue seam: future scheduler — see handlers).
export interface PaymentsOrphansPayload {
  sinceHours?: number;
}

export interface PayoutsSyncPayload {
  windowDays?: number;
}

export interface PaymentsReconcilePayload {
  windowHours?: number;
}

// Phase 10: global sweep (tenantId null) — refreshes both reporting
// MVs concurrently and stamps reporting_meta for every tenant.
export interface ReportsRefreshPayload {
  // Reserved: no per-tenant refresh exists in Phase 10 (MVs are global).
  tenantId?: string;
}
