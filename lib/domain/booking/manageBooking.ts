import { createHash, randomBytes } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import {
  assertSlotBookable,
  bustAvailabilityCache,
  getAvailability,
  resolveStaffForSlot,
  SlotUnavailableError,
} from '@/lib/domain/scheduling/availability';
import {
  evaluateCancellation,
  evaluateNoShow,
  type CancellationOutcome,
  type EvalInput,
  type PolicyActor,
  type PolicyTerms,
} from '../policies/evaluate';
import { instantToZonedParts } from '../scheduling/time';
import type { BookingContext } from './context';
import { asTenantContext } from './context';
import {
  BookingError,
  PolicyViolationBookingError,
  type SlotAlternative,
} from './errors';
import { emitOutbox, enqueueJob } from '@/lib/jobs/enqueue';
import { loadPolicyVersionById, type PolicyRow } from './policy';

// Manage operations (workflow §8, Ruling 4): hash-only tokens with
// end_at + 30d expiry (a NEW token per confirmation email; old tokens
// stay valid — 0028 has no per-appointment uniqueness), cancel through
// the DB transition guard's legal jumps only, and reschedule as ONE
// transaction (insert the new row first; a 23P01/SlotUnavailable throw
// rolls back so the old appointment is untouched). Phase 8 (P2):
// preview/write share the pure policy evaluator against the STORED
// policy version. Phase 9 (M6): a fee outcome against a saved card
// opens a late_cancellation_fee payment row + the charge job in this
// transaction (charged off-session by domain/payments/fees); a
// deposit-instrument fee or forfeit_deposit marks the deposit row
// forfeited instead of collecting twice. No instrument still
// collapses a fee to `manual`, and any non-free outcome needs
// explicit acknowledgement at write time.

const MANAGE_TOKEN_TTL_DAYS = 30;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Same internal-literal-only timestamp formatting as submitBooking.
function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

// ---------------------------------------------------------------------
// Policy evaluation loading (Phase 8 P2): one shape feeds the cancel
// preview, the cancel/reschedule write re-evaluation, the reschedule
// preview and the drawer no-show prompt, so preview and write cannot
// drift. Instruments are Phase-9 seams: both tables are absent in
// Phase 8, so the to_regclass probes short-circuit to null/0 and the
// guarded branches only execute once those migrations land (their
// column names must be reconciled against the Phase-9 schema then).

async function relationExists(
  ctx: BookingContext,
  relation: string,
): Promise<boolean> {
  const rows = (await ctx.db.execute(sql`
    select to_regclass(${relation})::text as reg
  `)) as unknown as Array<{ reg: string | null }>;
  return rows[0]?.reg != null;
}

async function loadInstruments(
  ctx: BookingContext,
  appointmentId: string,
  clientId: string,
): Promise<{ savedCardLast4: string | null; depositPaidMinor: number }> {
  let savedCardLast4: string | null = null;
  if (await relationExists(ctx, 'public.saved_payment_methods')) {
    const rows = (await ctx.db.execute(sql`
      select last4
        from public.saved_payment_methods
       where tenant_id = ${ctx.tenantId} and client_id = ${clientId}
       order by is_default desc nulls last, created_at desc
       limit 1
    `)) as unknown as Array<{ last4: string | null }>;
    savedCardLast4 = rows[0]?.last4 ?? null;
  }
  let depositPaidMinor = 0;
  if (await relationExists(ctx, 'public.payments')) {
    const rows = (await ctx.db.execute(sql`
      select coalesce(sum(amount_minor), 0)::text as total_text
        from public.payments
       where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
         and kind = 'deposit' and status = 'succeeded'
    `)) as unknown as Array<{ total_text: string }>;
    depositPaidMinor = Number(rows[0]?.total_text ?? 0);
  }
  return { savedCardLast4, depositPaidMinor };
}

// Reschedules used to reach this appointment: ancestors via the
// rescheduled_from_id chain (root original counts 0).
async function countReschedulesUsed(
  ctx: BookingContext,
  appointmentId: string,
): Promise<number> {
  const rows = (await ctx.db.execute(sql`
    with recursive chain as (
      select id, rescheduled_from_id
        from public.appointments
       where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
      union all
      select a.id, a.rescheduled_from_id
        from public.appointments a
        join chain c on a.id = c.rescheduled_from_id
       where a.tenant_id = ${ctx.tenantId}
    )
    select count(*)::int as n from chain
  `)) as unknown as Array<{ n: number }>;
  return Math.max(0, (rows[0]?.n ?? 1) - 1);
}

interface PolicyEvalRow {
  appointmentId: string;
  clientId: string;
  startAt: string;
  nowISO: string;
  priceBasisMinor: number;
  policyVersionId: string | null;
}

interface LoadedPolicyContext {
  policy: PolicyRow | null;
  terms: PolicyTerms | null;
  reschedulesUsed: number;
  savedCardLast4: string | null;
  depositPaidMinor: number;
  withinRescheduleMinHours: boolean;
  freeUntil: string | null;
  priceBasisMinor: number;
}

async function loadPolicyContext(
  ctx: BookingContext,
  row: PolicyEvalRow,
): Promise<LoadedPolicyContext> {
  const policy = row.policyVersionId
    ? await loadPolicyVersionById(ctx, row.policyVersionId)
    : null;
  const terms = policy?.terms ?? null;
  // Sequential on the caller's single transaction connection.
  const reschedulesUsed = await countReschedulesUsed(ctx, row.appointmentId);
  const instruments = await loadInstruments(
    ctx,
    row.appointmentId,
    row.clientId,
  );
  let withinRescheduleMinHours = false;
  let freeUntil: string | null = null;
  if (terms) {
    freeUntil = Temporal.Instant.from(row.startAt)
      .subtract({ hours: terms.freeCancellationHours })
      .toString();
    if (terms.rescheduleMinHours !== null) {
      const thresholdNs =
        Temporal.Instant.from(row.startAt).epochNanoseconds -
        BigInt(terms.rescheduleMinHours) * 3_600_000_000_000n;
      withinRescheduleMinHours =
        Temporal.Instant.from(row.nowISO).epochNanoseconds > thresholdNs;
    }
  }
  return {
    policy,
    terms,
    reschedulesUsed,
    savedCardLast4: instruments.savedCardLast4,
    depositPaidMinor: instruments.depositPaidMinor,
    withinRescheduleMinHours,
    freeUntil,
    priceBasisMinor: row.priceBasisMinor,
  };
}

function evalInput(
  loaded: LoadedPolicyContext,
  row: PolicyEvalRow,
  actor: PolicyActor,
  feeKind: 'late' | 'no_show',
): EvalInput {
  return {
    actor,
    nowISO: row.nowISO,
    startAtISO: row.startAt,
    priceBasisMinor: loaded.priceBasisMinor,
    depositPaidMinor: loaded.depositPaidMinor,
    savedCardLast4: loaded.savedCardLast4,
    reschedulesUsed: loaded.reschedulesUsed,
    withinRescheduleMinHours: loaded.withinRescheduleMinHours,
    // Callers only evaluate when a policy row exists; the fallback
    // terms are unreachable in that branch.
    terms: loaded.terms ?? {
      freeCancellationHours: 0,
      lateFeeType: 'none',
      lateFeeValueMinor: null,
      lateFeeValueBps: null,
      noShowFeeType: 'none',
      noShowFeeValueMinor: null,
      noShowFeeValueBps: null,
      freeReschedules: null,
      rescheduleMinHours: null,
    },
    feeKind,
  };
}

// Any non-free outcome at write time needs the client's explicit
// acknowledgement (workflow §2.2/§2.3): fee and forfeit are the money
// cases, and a late `manual` outcome is likewise a worsened outcome
// the previewed free path never described (policy-03).
function assertOutcomeAcknowledged(
  outcome: CancellationOutcome,
  acknowledgedFee: boolean | undefined,
): void {
  if (outcome.kind !== 'free' && !acknowledgedFee) {
    throw new PolicyViolationBookingError(outcome);
  }
}

async function insertCancelAudit(
  ctx: BookingContext,
  appointmentId: string,
  by: 'client' | 'business',
  outcome: CancellationOutcome,
  feePaymentId: string | null,
): Promise<void> {
  const tenantCtx = asTenantContext(ctx);
  await ctx.db.execute(sql`
    insert into public.audit_log (
      tenant_id, actor_member_id, actor_user_id,
      action, entity_type, entity_id, metadata
    )
    values (
      ${tenantCtx.tenantId}, ${tenantCtx.memberId ?? null},
      ${tenantCtx.userId ?? null}, 'appointment.cancel', 'appointment',
      ${appointmentId}, ${JSON.stringify({ outcome, by, feePaymentId })}::jsonb
    )
  `);
}

// Member-side withTenant callers land this insert under the 0038
// tenant-pinned INSERT grant on outbox_events; the privileged token
// path bypasses RLS. Either way the event commits with the cancel.
async function insertCancelledOutbox(
  ctx: BookingContext,
  appointmentId: string,
  by: 'client' | 'business',
  outcome: CancellationOutcome,
  feePaymentId: string | null,
): Promise<void> {
  if (!(await relationExists(ctx, 'public.outbox_events'))) {
    return;
  }
  await ctx.db.execute(sql`
    insert into public.outbox_events (tenant_id, type, aggregate_id, payload)
    values (
      ${ctx.tenantId}, 'appointment.cancelled', ${appointmentId},
      ${JSON.stringify({ appointmentId, by, outcome, feePaymentId })}::jsonb
    )
  `);
}

// Phase 9 (M6): the money leg of a fee/forfeit outcome, written in
// the cancel transaction. Saved-card fees open the payments row the
// charge job flips; deposit-instrument fees and forfeits mark the
// earliest succeeded deposit forfeited (metadata merge only — the
// settled trigger protects status/amount/intent). Duplicates
// fees.markDepositForfeited deliberately: fees imports this module
// (previewNoShowFee), so importing back would cycle.
async function applyCancelFeeOutcome(
  ctx: BookingContext,
  appointmentId: string,
  clientId: string,
  outcome: CancellationOutcome,
): Promise<string | null> {
  if (outcome.kind === 'fee' && outcome.instrument === 'saved_card') {
    const currencyRows = (await ctx.db.execute(sql`
      select currency::text as currency from public.tenants
       where id = ${ctx.tenantId} limit 1
    `)) as unknown as Array<{ currency: string }>;
    const currency = currencyRows[0]?.currency.trim().toUpperCase();
    if (!currency) {
      throw new Error('cancelAppointment: tenant currency missing');
    }
    const inserted = (await ctx.db.execute(sql`
      insert into public.payments (
        tenant_id, client_id, appointment_id, kind, status, method,
        provider, amount_minor, currency, metadata
      )
      values (
        ${ctx.tenantId}, ${clientId}, ${appointmentId},
        'late_cancellation_fee', 'requires_payment', 'card', 'stripe',
        ${outcome.amountMinor}, ${currency},
        ${JSON.stringify({ outcome: 'fee' })}::jsonb
      )
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    const feePaymentId = inserted[0]?.id;
    if (!feePaymentId) {
      throw new Error('cancelAppointment: fee payment insert returned no row');
    }
    await enqueueJob(ctx.db, {
      tenantId: ctx.tenantId,
      kind: 'payments.charge_fee',
      payload: { paymentId: feePaymentId },
      dedupeKey: `fee:${feePaymentId}`,
    });
    return feePaymentId;
  }
  if (
    outcome.kind === 'forfeit_deposit' ||
    (outcome.kind === 'fee' && outcome.instrument === 'deposit')
  ) {
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.payments
       where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
         and kind = 'deposit' and status = 'succeeded'
       order by succeeded_at asc nulls last, created_at asc, id asc
       limit 1
    `)) as unknown as Array<{ id: string }>;
    const depositId = rows[0]?.id;
    if (depositId) {
      await ctx.db.execute(sql`
        update public.payments
           set metadata = metadata || ${JSON.stringify({
             forfeited: true,
             forfeitedAmountMinor: outcome.amountMinor,
           })}::jsonb
         where id = ${depositId} and tenant_id = ${ctx.tenantId}
      `);
    }
  }
  return null;
}

interface EvalAppointmentRow {
  id: string;
  client_id: string;
  start_at: string;
  price_basis_text: string;
  policy_version_id: string | null;
  status: string;
  db_now: string;
}

async function loadEvalAppointment(
  ctx: BookingContext,
  appointmentId: string,
  forUpdate: boolean,
): Promise<EvalAppointmentRow> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, client_id::text as client_id,
           ${iso('start_at', 'start_at')},
           (service_price_minor + addons_total_minor)::text as price_basis_text,
           policy_version_id::text as policy_version_id,
           status::text as status,
           ${iso('now()', 'db_now')}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     ${forUpdate ? sql`for update` : sql``}
  `)) as unknown as EvalAppointmentRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return rows[0];
}

function policyEvalRow(row: EvalAppointmentRow): PolicyEvalRow {
  return {
    appointmentId: row.id,
    clientId: row.client_id,
    startAt: row.start_at,
    nowISO: row.db_now,
    priceBasisMinor: Number(row.price_basis_text),
    policyVersionId: row.policy_version_id,
  };
}

export async function issueManageToken(
  ctx: BookingContext,
  appointmentId: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString('base64url');
  const rows = (await ctx.db.execute(sql`
    insert into public.appointment_manage_tokens
      (tenant_id, appointment_id, token_hash, expires_at)
    select ${ctx.tenantId}, a.id, ${hashToken(token)},
           a.end_at + (${MANAGE_TOKEN_TTL_DAYS} * interval '1 day')
      from public.appointments a
     where a.id = ${appointmentId} and a.tenant_id = ${ctx.tenantId}
    returning ${iso('expires_at', 'expires_at')}
  `)) as unknown as Array<{ expires_at: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  // Only the hash is stored; the plaintext returns once, to the caller.
  return { token, expiresAt: rows[0].expires_at };
}

export interface ManageView {
  appointmentId: string;
  tenantId: string;
  serviceId: string;
  locationId: string;
  staffProfileId: string;
  clientId: string;
  classSessionId: string | null;
  serviceName: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  priceMinor: number;
  addonsTotalMinor: number;
  policyFreeCancelHours: number | null;
}

interface ManageRow {
  appointment_id: string;
  tenant_id: string;
  service_id: string;
  location_id: string;
  staff_profile_id: string;
  client_id: string;
  class_session_id: string | null;
  service_name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  status: string;
  price_minor_text: string;
  addons_total_minor_text: string;
  free_cancellation_hours: number | null;
}

// Privileged-executor read (0028 grants authenticated nothing): the
// tenant comes from the caller's slug, the token only proves possession
// for THIS tenant's appointment. Unknown/expired/revoked → null, one
// indistinguishable answer.
export async function getManageBooking(
  ctx: BookingContext,
  tokenPlain: string,
): Promise<ManageView | null> {
  const rows = (await ctx.db.execute(sql`
    select a.id::text as appointment_id, a.tenant_id::text as tenant_id,
           a.service_id::text as service_id, a.location_id::text as location_id,
           a.staff_profile_id::text as staff_profile_id,
           a.client_id::text as client_id,
           a.class_session_id::text as class_session_id,
           a.service_name,
           ${iso('a.start_at', 'start_at')}, ${iso('a.end_at', 'end_at')},
           a.timezone, a.status::text as status,
           a.service_price_minor::text as price_minor_text,
           a.addons_total_minor::text as addons_total_minor_text,
           p.free_cancellation_hours
      from public.appointment_manage_tokens t
      join public.appointments a on a.id = t.appointment_id
      left join public.cancellation_policies p on p.id = a.policy_version_id
     where t.token_hash = ${hashToken(tokenPlain)}
       and t.tenant_id = ${ctx.tenantId}
       and t.revoked_at is null
       and t.expires_at > now()
     limit 1
  `)) as unknown as ManageRow[];
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    appointmentId: row.appointment_id,
    tenantId: row.tenant_id,
    serviceId: row.service_id,
    locationId: row.location_id,
    staffProfileId: row.staff_profile_id,
    clientId: row.client_id,
    classSessionId: row.class_session_id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    status: row.status,
    priceMinor: Number(row.price_minor_text),
    addonsTotalMinor: Number(row.addons_total_minor_text),
    policyFreeCancelHours: row.free_cancellation_hours,
  };
}

export type CancelResult =
  | {
      outcome: 'cancelled';
      policyOutcome: CancellationOutcome;
      // Phase 9 (M6): the opened late-cancellation fee payment, or
      // null for free/manual/forfeit outcomes (no new charge).
      feePaymentId: string | null;
    }
  | { outcome: 'conflict' };

export interface CancelOptions {
  acknowledgedFee?: boolean;
  actorKind?: 'client' | 'business';
}

// The 0025 transition guard allows pending/confirmed/in_progress →
// cancelled; every other source status is a domain conflict (returned,
// not thrown — the row lock is simply released). A missing row throws
// NOT_FOUND. Cancelling a class seat also marks its attendee row
// cancelled so the seat frees; the session row itself stays.
export async function cancelAppointment(
  ctx: BookingContext,
  appointmentId: string,
  by: 'client' | 'business',
  opts?: CancelOptions,
): Promise<CancelResult> {
  const locked = await loadEvalAppointment(ctx, appointmentId, true);
  if (
    locked.status === 'cancelled' ||
    locked.status === 'completed' ||
    locked.status === 'no_show' ||
    locked.status === 'rescheduled'
  ) {
    return { outcome: 'conflict' };
  }
  // Re-evaluate under the row lock (workflow §2.2): the outcome may
  // have worsened since the preview; a non-free outcome without
  // acknowledgement aborts with the new outcome and writes nothing.
  const evalRow = policyEvalRow(locked);
  const loaded = await loadPolicyContext(ctx, evalRow);
  const outcome: CancellationOutcome = loaded.terms
    ? evaluateCancellation({
        ...evalInput(loaded, evalRow, opts?.actorKind ?? by, 'late'),
        feeKind: 'late',
      })
    : { kind: 'free' };
  assertOutcomeAcknowledged(outcome, opts?.acknowledgedFee);
  await ctx.db.execute(sql`
    update public.appointments
       set status = 'cancelled', cancelled_at = now(), cancelled_by = ${by}
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
  `);
  await ctx.db.execute(sql`
    update public.class_attendees
       set status = 'cancelled'
     where appointment_id = ${appointmentId}
       and tenant_id = ${ctx.tenantId}
       and status <> 'cancelled'
  `);
  const feePaymentId = await applyCancelFeeOutcome(
    ctx,
    appointmentId,
    locked.client_id,
    outcome,
  );
  await insertCancelAudit(ctx, appointmentId, by, outcome, feePaymentId);
  await insertCancelledOutbox(ctx, appointmentId, by, outcome, feePaymentId);
  bustAvailabilityCache(ctx.tenantId);
  return { outcome: 'cancelled', policyOutcome: outcome, feePaymentId };
}

export interface RescheduleInput {
  newStartAt: string;
  staffId?: string | 'any';
  addonIds?: string[];
}

export type RescheduleResult =
  | { outcome: 'rescheduled'; newAppointmentId: string }
  | { outcome: 'conflict' };

interface OldAppointmentRow {
  id: string;
  location_id: string;
  service_id: string;
  staff_profile_id: string;
  client_id: string;
  class_session_id: string | null;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  duration_minutes: number;
  service_name: string;
  service_price_minor_text: string;
  addons_total_minor_text: string;
  status: string;
  source: string;
  policy_version_id: string | null;
  policy_agreement_text: string | null;
  client_note: string | null;
  internal_note: string | null;
  series_id: string | null;
  confirmed_at: string | null;
  start_at: string;
  db_now: string;
}

export interface RescheduleOptions {
  acknowledgedFee?: boolean;
  actorKind?: 'client' | 'business';
}

// Single-transaction move: lock the old row, lock the new staff row
// (same order as submit: existing appointment, then staff), assert the
// new slot, insert the copied snapshot, then mark the old rescheduled.
// Any throw (SlotUnavailableError, raw 23P01) rolls back everything —
// the old appointment stays exactly as it was. Snapshots (name, price,
// buffers, duration, notes, policy) copy per the frozen-snapshot rule;
// idempotency_key deliberately does NOT copy (unique per tenant).
// Class attendee appointments refuse as conflict: their move is a new
// session booking, not a time shift.
export async function rescheduleAppointment(
  ctx: BookingContext,
  appointmentId: string,
  input: RescheduleInput,
  opts?: RescheduleOptions,
): Promise<RescheduleResult> {
  const tenantCtx = asTenantContext(ctx);
  const rows = (await ctx.db.execute(sql`
    select id::text as id, location_id::text as location_id,
           service_id::text as service_id,
           staff_profile_id::text as staff_profile_id,
           client_id::text as client_id,
           class_session_id::text as class_session_id,
           buffer_before_minutes, buffer_after_minutes, duration_minutes,
           service_name,
           service_price_minor::text as service_price_minor_text,
           addons_total_minor::text as addons_total_minor_text,
           status::text as status, source::text as source,
           policy_version_id::text as policy_version_id,
           policy_agreement::text as policy_agreement_text,
           client_note, internal_note, series_id::text as series_id,
           ${iso('confirmed_at', 'confirmed_at')},
           ${iso('start_at', 'start_at')},
           ${iso('now()', 'db_now')}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as OldAppointmentRow[];
  const old = rows[0];
  if (!old) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  if (
    (old.status !== 'pending' && old.status !== 'confirmed') ||
    old.class_session_id !== null
  ) {
    return { outcome: 'conflict' };
  }

  // Policy gate (Ruling 9): a client reschedule inside the minimum
  // hours window, or past the free-reschedule limit, is treated as a
  // late cancellation. A non-free outcome needs acknowledgement
  // (same gate as cancel); business actors reschedule freely.
  const actorKind = opts?.actorKind ?? 'client';
  if (actorKind === 'client') {
    const evalRow: PolicyEvalRow = {
      appointmentId: old.id,
      clientId: old.client_id,
      startAt: old.start_at,
      nowISO: old.db_now,
      priceBasisMinor:
        Number(old.service_price_minor_text) +
        Number(old.addons_total_minor_text),
      policyVersionId: old.policy_version_id,
    };
    const loaded = await loadPolicyContext(ctx, evalRow);
    if (loaded.terms) {
      const outcome = evaluateCancellation({
        ...evalInput(loaded, evalRow, 'client', 'late'),
        feeKind: 'late',
      });
      assertOutcomeAcknowledged(outcome, opts?.acknowledgedFee);
    }
  }

  let staffProfileId = input.staffId ?? old.staff_profile_id;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(tenantCtx, {
      serviceId: old.service_id,
      locationId: old.location_id,
      startAt: input.newStartAt,
      addonIds: input.addonIds,
    });
    if (!resolved) {
      throw new SlotUnavailableError('That time was just taken.');
    }
    staffProfileId = resolved.staffProfileId;
  }
  await ctx.db.execute(sql`
    select id
      from public.staff_profiles
     where id = ${staffProfileId} and tenant_id = ${ctx.tenantId}
     for update
  `);

  const asserted = await assertSlotBookable(tenantCtx, {
    serviceId: old.service_id,
    locationId: old.location_id,
    staffId: staffProfileId,
    startAt: input.newStartAt,
    addonIds: input.addonIds,
  });

  const resourceRows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id
      from public.appointment_resources
     where appointment_id = ${old.id} and tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ resource_id: string }>;

  const inserted = (await ctx.db.execute(sql`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, dst_ambiguous,
      buffer_before_minutes, buffer_after_minutes,
      occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source, policy_version_id, policy_agreement,
      client_note, internal_note, rescheduled_from_id, series_id,
      confirmed_at
    )
    values (
      ${ctx.tenantId}, ${old.location_id}, ${old.service_id},
      ${staffProfileId}, ${old.client_id},
      ${asserted.startAt}, ${asserted.endAt}, ${asserted.timezone},
      ${asserted.dstAmbiguous},
      ${old.buffer_before_minutes}, ${old.buffer_after_minutes},
      ${asserted.occupiedStartAt}, ${asserted.occupiedEndAt},
      ${old.duration_minutes}, ${old.service_name},
      ${Number(old.service_price_minor_text)},
      ${Number(old.addons_total_minor_text)},
      ${old.status}, ${old.source}, ${old.policy_version_id},
      ${old.policy_agreement_text}::jsonb,
      ${old.client_note}, ${old.internal_note}, ${old.id}, ${old.series_id},
      ${old.confirmed_at}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const newAppointmentId = inserted[0]?.id;
  if (!newAppointmentId) {
    throw new Error('rescheduleAppointment: insert returned no row');
  }

  for (const resource of resourceRows) {
    await ctx.db.execute(sql`
      insert into public.appointment_resources
        (appointment_id, resource_id, tenant_id)
      values (${newAppointmentId}, ${resource.resource_id}, ${ctx.tenantId})
    `);
  }

  await ctx.db.execute(sql`
    update public.appointments
       set status = 'rescheduled', rescheduled_to_id = ${newAppointmentId}
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);

  // Same transaction: notification + sync learn about the move from
  // this event; a rolled-back move emits nothing.
  await emitOutbox(ctx.db, {
    tenantId: ctx.tenantId,
    type: 'appointment.rescheduled',
    aggregateId: newAppointmentId,
    payload: {
      appointmentId: newAppointmentId,
      oldAppointmentId: old.id,
      newAppointmentId,
      movedBy: actorKind,
    },
  });

  bustAvailabilityCache(ctx.tenantId);
  return { outcome: 'rescheduled', newAppointmentId };
}

export interface CancellationPreview {
  outcome: CancellationOutcome;
  freeUntil: string | null;
  feeState: 'ready';
  savedCardLast4: string | null;
  depositPaidMinor: number;
  priceBasisMinor: number;
}

// Evaluator-backed preview against the STORED policy version (the one
// snapshotted at booking). No policy row → legacy-compatible free
// outcome with no deadline to state. `now` comes from the database in
// the same read, never a local clock.
export async function previewCancellation(
  ctx: BookingContext,
  appointmentId: string,
  actorKind: PolicyActor = 'client',
): Promise<CancellationPreview> {
  const row = await loadEvalAppointment(ctx, appointmentId, false);
  const evalRow = policyEvalRow(row);
  const loaded = await loadPolicyContext(ctx, evalRow);
  const outcome: CancellationOutcome = loaded.terms
    ? evaluateCancellation({
        ...evalInput(loaded, evalRow, actorKind, 'late'),
        feeKind: 'late',
      })
    : { kind: 'free' };
  return {
    outcome,
    freeUntil: loaded.freeUntil,
    feeState: 'ready',
    savedCardLast4: loaded.savedCardLast4,
    depositPaidMinor: loaded.depositPaidMinor,
    priceBasisMinor: loaded.priceBasisMinor,
  };
}

export interface ReschedulePreview {
  // True when the move may proceed WITHOUT fee acknowledgement
  // (free outcome). A non-free outcome is reported for the confirm
  // step; the write then requires acknowledgedFee.
  allowed: boolean;
  requiresAcknowledgement: boolean;
  outcome: CancellationOutcome;
  savedCardLast4: string | null;
  depositPaidMinor: number;
  priceBasisMinor: number;
}

// Client reschedule preview (Ruling 9): inside the minimum-hours
// window or at/past the free-reschedule limit the move is evaluated
// as a late cancellation. Business actors always may move.
export async function previewReschedule(
  ctx: BookingContext,
  appointmentId: string,
  actorKind: PolicyActor = 'client',
): Promise<ReschedulePreview> {
  const row = await loadEvalAppointment(ctx, appointmentId, false);
  const evalRow = policyEvalRow(row);
  const loaded = await loadPolicyContext(ctx, evalRow);
  const outcome: CancellationOutcome =
    actorKind !== 'client' || !loaded.terms
      ? { kind: 'free' }
      : evaluateCancellation({
          ...evalInput(loaded, evalRow, actorKind, 'late'),
          feeKind: 'late',
        });
  return {
    allowed: outcome.kind === 'free',
    requiresAcknowledgement: outcome.kind !== 'free',
    outcome,
    savedCardLast4: loaded.savedCardLast4,
    depositPaidMinor: loaded.depositPaidMinor,
    priceBasisMinor: loaded.priceBasisMinor,
  };
}

export interface NoShowPreview {
  outcome: CancellationOutcome;
  savedCardLast4: string | null;
  depositPaidMinor: number;
  priceBasisMinor: number;
}

// Drawer no-show prompt data (Phase 8): the fee outcome staff are
// about to trigger, evaluated with the business actor (evaluateNoShow
// ignores the actor-free shortcut by design). Read-only — charging is
// Phase 9; the existing no_show transition executes the marking.
export async function previewNoShowFee(
  ctx: BookingContext,
  appointmentId: string,
): Promise<NoShowPreview> {
  const row = await loadEvalAppointment(ctx, appointmentId, false);
  const evalRow = policyEvalRow(row);
  const loaded = await loadPolicyContext(ctx, evalRow);
  const outcome: CancellationOutcome = loaded.terms
    ? evaluateNoShow({
        ...evalInput(loaded, evalRow, 'business', 'no_show'),
        feeKind: 'no_show',
      })
    : { kind: 'free' };
  return {
    outcome,
    savedCardLast4: loaded.savedCardLast4,
    depositPaidMinor: loaded.depositPaidMinor,
    priceBasisMinor: loaded.priceBasisMinor,
  };
}

// Collect {startAt, staffProfileId} leaves from an AvailableDay[] tree.
// The M3 day shape is parallel work; candidates nest under a day key,
// so a structural walk (never a named-field guess) keeps this correct
// for any wrapping. Plain strings that parse as instants (a starts[]
// list) count with null staff; dates/zones do not parse and are skipped.
function collectSlots(node: unknown, out: SlotAlternative[]): void {
  if (typeof node === 'string') {
    try {
      out.push({
        startAt: Temporal.Instant.from(node).toString(),
        staffProfileId: null,
      });
    } catch {
      // Not an instant (a plain date, a zone name, a label): skip.
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectSlots(item, out);
    }
    return;
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (typeof record.startAt === 'string') {
      try {
        const staff = record.staffProfileId;
        out.push({
          startAt: Temporal.Instant.from(record.startAt).toString(),
          staffProfileId: typeof staff === 'string' ? staff : null,
        });
      } catch {
        // Unparseable startAt: not a candidate leaf we can rank.
      }
      return;
    }
    for (const value of Object.values(record)) {
      collectSlots(value, out);
    }
  }
}

// slot_taken alternatives (scheduling-engine §4.3): one availability
// query ±3 days around the requested instant (in the LOCATION zone),
// the 3 nearest by absolute elapsed difference, requested excluded.
export async function slotAlternatives(
  ctx: BookingContext,
  input: {
    serviceId: string;
    locationId: string;
    staffId: string | 'any';
    startAt: string;
    addonIds?: string[];
  },
): Promise<SlotAlternative[]> {
  const zoneRows = (await ctx.db.execute(sql`
    select timezone
      from public.locations
     where id = ${input.locationId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ timezone: string }>;
  if (!zoneRows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Location not found in this workspace.',
    );
  }
  const localDate = instantToZonedParts(
    input.startAt,
    zoneRows[0].timezone,
  ).date;
  const center = Temporal.PlainDate.from(localDate);
  const tenantCtx = asTenantContext(ctx);
  const days = await getAvailability(tenantCtx, {
    tenantId: ctx.tenantId,
    locationId: input.locationId,
    serviceId: input.serviceId,
    staffIds: input.staffId === 'any' ? 'any' : [input.staffId],
    addonIds: input.addonIds,
    dateFrom: center.subtract({ days: 3 }).toString(),
    dateTo: center.add({ days: 3 }).toString(),
  });

  const found: SlotAlternative[] = [];
  collectSlots(days as unknown, found);

  const requested = Temporal.Instant.from(input.startAt).toString();
  const requestedNs = Temporal.Instant.from(input.startAt).epochNanoseconds;
  const seen = new Set<string>();
  const ranked = found
    .filter((slot) => {
      if (slot.startAt === requested) {
        return false;
      }
      const key = `${slot.startAt}|${slot.staffProfileId ?? ''}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .map((slot) => {
      const diff =
        Temporal.Instant.from(slot.startAt).epochNanoseconds - requestedNs;
      return {
        slot,
        diff: diff < 0n ? -diff : diff,
        startNs: Temporal.Instant.from(slot.startAt).epochNanoseconds,
      };
    })
    .sort((a, b) => {
      if (a.diff !== b.diff) {
        return a.diff < b.diff ? -1 : 1;
      }
      if (a.startNs !== b.startNs) {
        return a.startNs < b.startNs ? -1 : 1;
      }
      return 0;
    });
  return ranked.slice(0, 3).map((entry) => entry.slot);
}
