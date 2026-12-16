import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { bustAvailabilityCache } from '@/lib/domain/scheduling/availability';
import { hasOutstandingRequiredForm } from '@/lib/domain/forms/submissions';
import { emitOutbox } from '@/lib/jobs/enqueue';
import { BookingError } from '../booking/errors';
import type { TenantContext } from '../tenancy/context';
import type { Role } from '../tenancy/permissions';
import {
  APPOINTMENT_TRANSITIONS,
  evaluateGuard,
  type AppointmentStatus,
  type GuardContext,
  type TransitionActorKind,
} from './state';

// The only writer of appointments.status (08 §9 rule 2; the 0025
// trigger remains as a backstop). Row + DB now() load in ONE query
// under FOR UPDATE, guards evaluate purely from that snapshot, and
// the UPDATE stamps per target status from a closed fragment map
// (values parameterized; column names never come from input).
// Direct transitions to 'rescheduled' never match a rule here —
// reschedule is a copy operation in domain/booking.

export class TransitionRefusedError extends Error {
  readonly code = 'TRANSITION_REFUSED' as const;
  readonly availableFrom: string | null;

  constructor(message: string, availableFrom: string | null) {
    super(message);
    this.name = 'TransitionRefusedError';
    this.availableFrom = availableFrom;
  }
}

export interface TransitionActor {
  kind: TransitionActorKind;
  memberId: string | null;
  role: Role | null;
}

export interface AvailableTransition {
  to: AppointmentStatus;
  availableFrom: string | null;
  needsReason: boolean;
  blockedReason: string | null;
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface AppointmentRow {
  id: string;
  status: AppointmentStatus;
  start_at: string;
  end_at: string;
  completed_at: string | null;
  no_show_at: string | null;
  auto_completed: boolean;
  db_now: string;
}

const ROW_COLUMNS = sql`
  id::text as id, status::text as status,
  ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
  ${iso('completed_at', 'completed_at')},
  ${iso('no_show_at', 'no_show_at')},
  auto_completed,
  ${iso('now()', 'db_now')}
`;

async function loadRowForUpdate(
  ctx: TenantContext,
  appointmentId: string,
): Promise<AppointmentRow> {
  const rows = (await ctx.db.execute(sql`
    select ${ROW_COLUMNS}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as AppointmentRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return rows[0];
}

async function loadRow(
  ctx: TenantContext,
  appointmentId: string,
): Promise<AppointmentRow> {
  const rows = (await ctx.db.execute(sql`
    select ${ROW_COLUMNS}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as AppointmentRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return rows[0];
}

// Phase 7 absence semantics (plan Ruling 2): delegated to the forms
// domain (lib/domain/forms/submissions.ts), which owns the single
// tenant-pinned services→forms→submissions query, the pre-0031
// pg_tables guard, and fail-closed behaviour. Behaviour is unchanged
// from the inline implementation this replaced in F3.
async function hasFormOutstanding(
  ctx: TenantContext,
  appointmentId: string,
): Promise<boolean> {
  return hasOutstandingRequiredForm(ctx, appointmentId);
}

function guardContext(
  row: AppointmentRow,
  actor: TransitionActor,
  formOutstanding: boolean,
): GuardContext {
  return {
    now: row.db_now,
    startAt: row.start_at,
    endAt: row.end_at,
    completedAt: row.completed_at,
    noShowAt: row.no_show_at,
    autoCompleted: row.auto_completed,
    hasFormOutstanding: formOutstanding,
    actorRole: actor.role,
  };
}

function isManagerRole(role: Role | null): boolean {
  return role === 'owner' || role === 'manager';
}

// Closed per-target stamp fragments. Column names live only here.
// completed→in_progress (manager undo) deliberately keeps the
// original checked_in_at: the undo restores the in-progress state,
// it is not a fresh arrival.
function stampsFor(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actorKind: TransitionActorKind,
  reason: string | undefined,
): SQL {
  switch (to) {
    case 'confirmed':
      return sql`status = 'confirmed', confirmed_at = now()`;
    case 'in_progress':
      return from === 'completed'
        ? sql`status = 'in_progress'`
        : sql`status = 'in_progress', checked_in_at = now()`;
    case 'completed':
      return sql`status = 'completed', completed_at = now()`;
    case 'no_show':
      return sql`status = 'no_show', no_show_at = now()`;
    case 'cancelled':
      return sql`
        status = 'cancelled', cancelled_at = now(),
        cancelled_by = ${actorKind === 'member' ? 'business' : 'system'},
        cancellation_reason = ${reason?.trim() ? reason : null}
      `;
    case 'rescheduled':
    case 'pending':
      // Unreachable: no rule targets rescheduled (copy operation) or pending.
      throw new Error(`transitionAppointment: ${to} has no stamps`);
  }
}

export async function transitionAppointment(
  ctx: TenantContext,
  input: {
    appointmentId: string;
    to: AppointmentStatus;
    actor: TransitionActor;
    reason?: string;
  },
): Promise<{
  appointmentId: string;
  status: AppointmentStatus;
  availableFrom: string | null;
}> {
  const row = await loadRowForUpdate(ctx, input.appointmentId);

  const candidates = APPOINTMENT_TRANSITIONS.filter(
    (rule) => rule.from === row.status && rule.to === input.to,
  );
  if (candidates.length === 0) {
    throw new TransitionRefusedError('This change is not allowed.', null);
  }
  const kindPass = candidates.filter((rule) =>
    rule.actors.includes(input.actor.kind),
  );
  if (kindPass.length === 0) {
    throw new TransitionRefusedError('This change is not allowed.', null);
  }
  const managerPass = kindPass.filter(
    (rule) => !rule.managerOnly || isManagerRole(input.actor.role),
  );
  if (managerPass.length === 0) {
    throw new TransitionRefusedError('This change is not allowed.', null);
  }
  if (
    managerPass.some((rule) => rule.requiredReason) &&
    !input.reason?.trim()
  ) {
    throw new TransitionRefusedError('A reason is required.', null);
  }

  const formOutstanding = managerPass.some(
    (rule) => rule.guard === 'inCheckInWindow',
  )
    ? await hasFormOutstanding(ctx, input.appointmentId)
    : false;
  const ctxValues = guardContext(row, input.actor, formOutstanding);

  let chosenFound = false;
  let chosenAvailableFrom: string | null = null;
  let firstFailure: ReturnType<typeof evaluateGuard> | null = null;
  for (const rule of managerPass) {
    const evaluation = evaluateGuard(rule, ctxValues);
    if (evaluation.allowed) {
      chosenFound = true;
      chosenAvailableFrom = evaluation.availableFrom;
      break;
    }
    firstFailure ??= evaluation;
  }
  if (!chosenFound) {
    // firstFailure is set here: managerPass is non-empty and no rule passed.
    const failure = firstFailure as NonNullable<typeof firstFailure>;
    const availableFrom =
      failure.availableFrom &&
      Temporal.Instant.from(failure.availableFrom).epochNanoseconds >
        Temporal.Instant.from(row.db_now).epochNanoseconds
        ? failure.availableFrom
        : null;
    throw new TransitionRefusedError(
      failure.blockedReason ?? 'This change is not allowed.',
      availableFrom,
    );
  }

  await ctx.db.execute(sql`
    update public.appointments
       set ${stampsFor(row.status, input.to, input.actor.kind, input.reason)}
     where id = ${input.appointmentId} and tenant_id = ${ctx.tenantId}
  `);

  if (input.to === 'cancelled') {
    // Mirror cancelAppointment: a cancelled class seat frees the place.
    await ctx.db.execute(sql`
      update public.class_attendees
         set status = 'cancelled'
       where appointment_id = ${input.appointmentId}
         and tenant_id = ${ctx.tenantId}
         and status <> 'cancelled'
    `);
  }
  // Same transaction: lifecycle events feed notifications, policy
  // fees (Phase 9) and sync. in_progress has no outbox event in the
  // Phase 8 catalogue, so it emits nothing.
  const eventType =
    input.to === 'completed'
      ? 'appointment.completed'
      : input.to === 'no_show'
        ? 'appointment.no_show'
        : input.to === 'cancelled'
          ? 'appointment.cancelled'
          : input.to === 'confirmed'
            ? 'appointment.confirmed'
            : null;
  if (eventType) {
    await emitOutbox(ctx.db, {
      tenantId: ctx.tenantId,
      type: eventType,
      aggregateId: input.appointmentId,
      payload: {
        appointmentId: input.appointmentId,
        from: row.status,
        to: input.to,
        by: input.actor.kind,
        ...(input.reason?.trim() ? { reason: input.reason } : {}),
      },
    });
  }

  if (
    input.to === 'cancelled' ||
    input.to === 'completed' ||
    input.to === 'no_show'
  ) {
    bustAvailabilityCache(ctx.tenantId);
  }

  return {
    appointmentId: input.appointmentId,
    status: input.to,
    // Computed for the chosen rule regardless of now (the opening
    // instant for time guards; null for none/undo guards).
    availableFrom: chosenAvailableFrom,
  };
}

// Exactly the rules the drawer may render (08 §1.2, Ruling 13):
// permitted now, time-guarded rules whose opening is still future
// (availableFrom in the future — the UI disables with that reason),
// and a form-blocked check-in inside its window (blockedReason set).
// Role/kind failures and expired windows (undo lapsed, check-in
// closed) are excluded entirely — those transitions are dead.
export async function getAvailableTransitions(
  ctx: TenantContext,
  appointmentId: string,
  actor: TransitionActor,
): Promise<AvailableTransition[]> {
  const row = await loadRow(ctx, appointmentId);
  const fromRules = APPOINTMENT_TRANSITIONS.filter(
    (rule) => rule.from === row.status,
  );
  const needsFormCheck = fromRules.some(
    (rule) =>
      rule.guard === 'inCheckInWindow' && rule.actors.includes(actor.kind),
  );
  const formOutstanding = needsFormCheck
    ? await hasFormOutstanding(ctx, appointmentId)
    : false;
  const ctxValues = guardContext(row, actor, formOutstanding);
  const nowNs = Temporal.Instant.from(row.db_now).epochNanoseconds;

  const out: AvailableTransition[] = [];
  const emitted = new Set<AppointmentStatus>();
  for (const rule of fromRules) {
    if (emitted.has(rule.to) || !rule.actors.includes(actor.kind)) {
      continue;
    }
    const evaluation = evaluateGuard(rule, ctxValues);
    if (evaluation.allowed) {
      out.push({
        to: rule.to,
        availableFrom: evaluation.availableFrom,
        needsReason: rule.requiredReason ?? false,
        blockedReason: null,
      });
      emitted.add(rule.to);
      continue;
    }
    const opensInFuture =
      evaluation.availableFrom !== null &&
      Temporal.Instant.from(evaluation.availableFrom).epochNanoseconds > nowNs;
    const formBlocked =
      rule.guard === 'inCheckInWindow' &&
      evaluation.blockedReason === 'Form outstanding';
    if (opensInFuture || formBlocked) {
      out.push({
        to: rule.to,
        availableFrom: evaluation.availableFrom,
        needsReason: rule.requiredReason ?? false,
        blockedReason: evaluation.blockedReason,
      });
      emitted.add(rule.to);
    }
  }
  return out;
}

// Ruling 11: no job runner this phase — loaders/callers invoke this
// opportunistically; the Phase 8 runner calls the same fn on a cron.
// One UPDATE; the trigger admits confirmed/in_progress→completed.
// auto_completed untouched by every other path.
export async function autoCompleteDue(
  ctx: TenantContext,
): Promise<{ completed: number }> {
  const rows = (await ctx.db.execute(sql`
    update public.appointments
       set status = 'completed', completed_at = now(), auto_completed = true
     where tenant_id = ${ctx.tenantId}
       and status in ('confirmed', 'in_progress')
       and end_at < now() - interval '24 hours'
    returning id::text as id
  `)) as unknown as unknown[];
  if (rows.length > 0) {
    bustAvailabilityCache(ctx.tenantId);
  }
  return { completed: rows.length };
}
