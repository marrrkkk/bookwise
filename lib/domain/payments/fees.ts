import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { previewNoShowFee } from '../booking/manageBooking';
import { asTenantContext, type BookingContext } from '../booking/context';
import { BookingError } from '../booking/errors';
import { emitOutbox, enqueueJob } from '@/lib/jobs/enqueue';
import { listTemplates } from '../notifications/service';
import type { TenantContext } from '../tenancy/context';
import { refundPayment } from './refunds';
import type { StripePort } from './port';

// Off-session fee charging (Phase 9 M6, arch 06 §3.4/§7, workflow 03
// §2.4/§3): late-cancellation and no-show fees are charged to the
// client's saved method from the payments.charge_fee job. The fee
// payment row is created by the caller (cancelAppointment for late
// fees; ensureNoShowFeeCharge here for no-shows) in status
// requires_payment; this module flips it exactly once. A decline is
// terminal (failed + audit + payment.failed outbox): the appointment
// stays cancelled/no-show and the business is told via that audit,
// the outbox event, and the drawer fee banner. A succeeded charge
// emails the client via the fee template (scheduleFeeNotification);
// a declined one deliberately does NOT reuse that template (its
// wording says "charged") — blueprint §2.4/arch §3.4 route declines
// to the business, which the banner/audit/outbox above satisfy.
// ProviderUnavailableError from the port propagates so the runner
// retries (money jobs cap at 3 attempts, backoff.maxAttemptsFor);
// the PI idempotency key fee:{paymentId} makes a retry safe.

export const NO_SHOW_DEPOSIT_THRESHOLD = 3;
const NO_SHOW_PROMPT_WINDOW_HOURS = 24;

const FEE_KINDS = ['late_cancellation_fee', 'no_show_fee'] as const;
type FeeKind = (typeof FEE_KINDS)[number];

export interface LatestFeePayment {
  paymentId: string;
  kind: string;
  status: string;
  amountMinor: number;
  requiresPaymentLink: boolean;
  failureMessage: string | null;
}

export interface NoShowFeeChargeResult {
  paymentId: string | null;
  amountMinor: number;
  outcomeKind: string;
  instrument: 'saved_card' | 'deposit' | null;
  depositPaymentId: string | null;
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

function parseMetadata(value: unknown): Record<string, unknown> {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return {};
    }
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function requiresPaymentLinkFrom(metadata: Record<string, unknown>): boolean {
  return (
    metadata.requires_payment_link === true ||
    metadata.requiresAction === 'send_payment_link'
  );
}

interface FeePaymentRow {
  id: string;
  client_id: string | null;
  appointment_id: string | null;
  kind: string;
  status: string;
  provider: string;
  amount_text: string;
  currency: string;
  provider_payment_intent_id: string | null;
  failure_message: string | null;
  metadata: unknown;
}

const FEE_PAYMENT_COLUMNS = sql`
  id::text as id, client_id::text as client_id,
  appointment_id::text as appointment_id, kind::text as kind,
  status::text as status, provider::text as provider,
  amount_minor::text as amount_text, currency::text as currency,
  provider_payment_intent_id, failure_message, metadata
`;

async function loadFeePayment(
  ctx: BookingContext,
  paymentId: string,
  forUpdate: boolean,
): Promise<FeePaymentRow | null> {
  const rows = (await ctx.db.execute(sql`
    select ${FEE_PAYMENT_COLUMNS}
      from public.payments
     where id = ${paymentId} and tenant_id = ${ctx.tenantId}
     ${forUpdate ? sql`limit 1 for update` : sql`limit 1`}
  `)) as unknown as FeePaymentRow[];
  return rows[0] ?? null;
}

async function mergePaymentMetadata(
  ctx: BookingContext,
  paymentId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await ctx.db.execute(sql`
    update public.payments
       set metadata = metadata || ${JSON.stringify(patch)}::jsonb
     where id = ${paymentId} and tenant_id = ${ctx.tenantId}
  `);
}

async function insertFeeAudit(
  ctx: BookingContext,
  payment: FeePaymentRow,
  action: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const tenantCtx = asTenantContext(ctx);
  await ctx.db.execute(sql`
    insert into public.audit_log (
      tenant_id, actor_member_id, actor_user_id,
      action, entity_type, entity_id, metadata
    )
    values (
      ${tenantCtx.tenantId}, ${tenantCtx.memberId ?? null},
      ${tenantCtx.userId ?? null}, ${action}, 'payment', ${payment.id},
      ${JSON.stringify(metadata)}::jsonb
    )
  `);
}

async function loadTenantCurrency(ctx: BookingContext): Promise<string> {
  const rows = (await ctx.db.execute(sql`
    select currency::text as currency from public.tenants
     where id = ${ctx.tenantId} limit 1
  `)) as unknown as Array<{ currency: string }>;
  const currency = rows[0]?.currency.trim().toUpperCase();
  if (!currency) {
    throw new BookingError('NOT_FOUND', 'Workspace not found.');
  }
  return currency;
}

interface AppointmentFeeRow {
  clientId: string;
  status: string;
  noShowAt: string | null;
  dbNow: string;
}

async function loadAppointmentFeeRow(
  ctx: BookingContext,
  appointmentId: string,
): Promise<AppointmentFeeRow> {
  const rows = (await ctx.db.execute(sql`
    select client_id::text as client_id, status::text as status,
           ${iso('no_show_at', 'no_show_at')}, ${iso('now()', 'db_now')}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    client_id: string;
    status: string;
    no_show_at: string | null;
    db_now: string;
  }>;
  const row = rows[0];
  if (!row) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return {
    clientId: row.client_id,
    status: row.status,
    noShowAt: row.no_show_at,
    dbNow: row.db_now,
  };
}

// Earliest succeeded deposit for the appointment (the evaluator's
// deposit instrument sums kind='deposit' only — mirror of
// manageBooking.loadInstruments, so prompt and charge agree).
async function findDepositPayment(
  ctx: BookingContext,
  appointmentId: string,
): Promise<{ paymentId: string } | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.payments
     where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
       and kind = 'deposit' and status = 'succeeded'
     order by succeeded_at asc nulls last, created_at asc, id asc
     limit 1
  `)) as unknown as Array<{ id: string }>;
  return rows[0] ? { paymentId: rows[0].id } : null;
}

async function hasForfeitedDeposit(
  ctx: BookingContext,
  appointmentId: string,
): Promise<boolean> {
  const rows = (await ctx.db.execute(sql`
    select 1 as hit
      from public.payments
     where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
       and kind = 'deposit' and status = 'succeeded'
       and coalesce(metadata ->> 'forfeited', '') = 'true'
     limit 1
  `)) as unknown as Array<{ hit: number }>;
  return rows.length > 0;
}

// Mark the deposit forfeited (metadata only — the settled-payment
// trigger protects status/amount/intent, never metadata). This is
// manageBooking's forfeit leg duplicated deliberately: manageBooking
// must not import this module (it would cycle through
// previewNoShowFee below).
export async function markDepositForfeited(
  ctx: BookingContext,
  appointmentId: string,
  amountMinor: number,
): Promise<string | null> {
  const deposit = await findDepositPayment(ctx, appointmentId);
  if (!deposit) return null;
  await mergePaymentMetadata(ctx, deposit.paymentId, {
    forfeited: true,
    forfeitedAmountMinor: amountMinor,
  });
  return deposit.paymentId;
}

export async function loadLatestFeePayment(
  ctx: BookingContext,
  appointmentId: string,
): Promise<LatestFeePayment | null> {
  const rows = (await ctx.db.execute(sql`
    select ${FEE_PAYMENT_COLUMNS}
      from public.payments
     where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
       and kind in ('late_cancellation_fee', 'no_show_fee')
     order by created_at desc, id desc
     limit 1
  `)) as unknown as FeePaymentRow[];
  const row = rows[0];
  if (!row) return null;
  return {
    paymentId: row.id,
    kind: row.kind,
    status: row.status,
    amountMinor: Number(row.amount_text),
    requiresPaymentLink: requiresPaymentLinkFrom(parseMetadata(row.metadata)),
    failureMessage: row.failure_message,
  };
}

// Queue the client fee email (charged leg only — see the header).
// Inserts the queued delivery + the notify.send job in the caller's
// transaction; the P4 sender applies bounce/opt-out rules at send
// time (fee events are transactional, so opt-out never suppresses).
// amountDueMinor rides the job payload so {{amount_due}} renders the
// fee, not the appointment price (sendDelivery override).
export async function scheduleFeeNotification(
  ctx: BookingContext,
  paymentId: string,
): Promise<{ deliveryId: string | null }> {
  const payment = await loadFeePayment(ctx, paymentId, false);
  if (
    !payment ||
    !(FEE_KINDS as readonly string[]).includes(payment.kind) ||
    !payment.appointment_id
  ) {
    return { deliveryId: null };
  }
  const kind = payment.kind as FeeKind;
  const templates = await listTemplates({ tenantId: ctx.tenantId, db: ctx.db });
  const template = templates.find(
    (candidate) =>
      candidate.event === kind &&
      candidate.channel === 'email' &&
      candidate.isEnabled,
  );
  if (!template) return { deliveryId: null };

  const appointment = await loadAppointmentFeeRow(ctx, payment.appointment_id);
  const clientId = payment.client_id ?? appointment.clientId;
  const clientRows = (await ctx.db.execute(sql`
    select email::text as email, ${iso('email_bounced_at', 'email_bounced_at')}
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    email: string | null;
    email_bounced_at: string | null;
  }>;
  const client = clientRows[0];
  if (!client?.email || client.email_bounced_at !== null) {
    return { deliveryId: null };
  }

  const amountMinor = Number(payment.amount_text);
  const dedupeKey = `${kind}:fee:${paymentId}`;
  const inserted = (await ctx.db.execute(sql`
    insert into public.notification_deliveries (
      tenant_id, appointment_id, client_id, template_id, template_version,
      channel, to_address, status, dedupe_key
    )
    values (
      ${ctx.tenantId}, ${payment.appointment_id}, ${clientId},
      ${template.id}, ${template.version}, 'email', ${client.email},
      'queued', ${dedupeKey}
    )
    on conflict (dedupe_key) do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  let deliveryId = inserted[0]?.id ?? null;
  if (!deliveryId) {
    const existing = (await ctx.db.execute(sql`
      select id::text as id from public.notification_deliveries
       where tenant_id = ${ctx.tenantId} and dedupe_key = ${dedupeKey}
       limit 1
    `)) as unknown as Array<{ id: string }>;
    deliveryId = existing[0]?.id ?? null;
  }
  if (!deliveryId) return { deliveryId: null };

  await enqueueJob(ctx.db, {
    tenantId: ctx.tenantId,
    kind: 'notify.send',
    payload: { deliveryId, amountDueMinor: amountMinor },
    dedupeKey: `notify.send:${deliveryId}`,
  });
  return { deliveryId };
}

export async function chargeFeeById(
  ctx: BookingContext,
  paymentId: string,
  stripe: StripePort,
): Promise<{
  status: 'succeeded' | 'failed' | 'requires_action' | 'manual';
}> {
  const payment = await loadFeePayment(ctx, paymentId, true);
  if (!payment) {
    throw new BookingError('NOT_FOUND', 'Payment not found in this workspace.');
  }
  if (
    payment.status === 'succeeded' ||
    payment.status === 'refunded' ||
    payment.status === 'partially_refunded'
  ) {
    return { status: 'succeeded' };
  }
  if (payment.status === 'failed') {
    return { status: 'failed' };
  }
  if (
    payment.status !== 'requires_payment' &&
    payment.status !== 'processing'
  ) {
    return { status: 'manual' };
  }
  if (!(FEE_KINDS as readonly string[]).includes(payment.kind)) {
    throw new BookingError(
      'CONFLICT',
      'Only a fee payment can be charged off-session.',
    );
  }
  if (!payment.appointment_id) {
    throw new BookingError(
      'CONFLICT',
      'This fee payment has no appointment to charge against.',
    );
  }
  const appointmentId = payment.appointment_id;
  const amountMinor = Number(payment.amount_text);
  const clientId =
    payment.client_id ??
    (await loadAppointmentFeeRow(ctx, appointmentId)).clientId;

  const savedRows = (await ctx.db.execute(sql`
    select provider_payment_method_id, provider_customer_id
      from public.saved_payment_methods
     where tenant_id = ${ctx.tenantId} and client_id = ${clientId}
       and deleted_at is null
     order by is_default desc nulls last, created_at desc, id desc
     limit 1
  `)) as unknown as Array<{
    provider_payment_method_id: string;
    provider_customer_id: string;
  }>;
  const saved = savedRows[0];
  if (!saved) {
    // No instrument at charge time: stay open for the drawer's
    // send-payment-link task instead of failing the job.
    await mergePaymentMetadata(ctx, paymentId, {
      requiresAction: 'send_payment_link',
      requires_payment_link: true,
    });
    return { status: 'manual' };
  }

  const intent = await stripe.createPaymentIntent({
    amountMinor,
    currency: payment.currency.trim().toUpperCase(),
    customerId: saved.provider_customer_id,
    paymentMethodId: saved.provider_payment_method_id,
    offSession: true,
    metadata: {
      tenant_id: ctx.tenantId,
      appointment_ref: appointmentId,
      payment_id: paymentId,
    },
    idempotencyKey: `fee:${paymentId}`,
  });
  if (intent.amountMinor !== amountMinor) {
    throw new Error('chargeFeeById: provider amount mismatch');
  }

  if (intent.status === 'succeeded') {
    await ctx.db.execute(sql`
      update public.payments
         set status = 'succeeded',
             provider_payment_intent_id = ${intent.id},
             provider_payment_method_id = ${saved.provider_payment_method_id},
             provider_customer_id = ${saved.provider_customer_id},
             succeeded_at = now()
       where id = ${paymentId} and tenant_id = ${ctx.tenantId}
         and status in ('requires_payment', 'processing')
    `);
    await scheduleFeeNotification(ctx, paymentId);
    return { status: 'succeeded' };
  }

  if (intent.status === 'requires_action') {
    await ctx.db.execute(sql`
      update public.payments
         set provider_payment_intent_id = ${intent.id},
             provider_payment_method_id = ${saved.provider_payment_method_id},
             provider_customer_id = ${saved.provider_customer_id}
       where id = ${paymentId} and tenant_id = ${ctx.tenantId}
         and status in ('requires_payment', 'processing')
    `);
    await mergePaymentMetadata(ctx, paymentId, {
      requiresAction: 'send_payment_link',
      requires_payment_link: true,
    });
    return { status: 'requires_action' };
  }

  if (intent.status === 'processing') {
    // No pinned outcome for in-flight provider states: throw so the
    // runner retries (same idempotency key, no second intent); the
    // webhook can still flip the row meanwhile (M7).
    throw new Error('chargeFeeById: payment intent still processing');
  }

  // Declined (requires_payment_method / canceled / anything else the
  // port reports): terminal failed row, cancellation/no-show stands.
  const failureReason = 'The fee charge was declined by the card issuer.';
  await ctx.db.execute(sql`
    update public.payments
       set status = 'failed',
           failure_code = ${intent.status},
           failure_message = ${failureReason},
           provider_payment_intent_id = ${intent.id},
           provider_payment_method_id = ${saved.provider_payment_method_id},
           provider_customer_id = ${saved.provider_customer_id},
           metadata = metadata || ${JSON.stringify({ failureReason })}::jsonb
     where id = ${paymentId} and tenant_id = ${ctx.tenantId}
       and status in ('requires_payment', 'processing')
  `);
  await insertFeeAudit(ctx, payment, 'payment.failed', {
    appointmentId,
    kind: payment.kind,
    amountMinor,
    failureCode: intent.status,
    failureReason,
  });
  await emitOutbox(ctx.db, {
    tenantId: ctx.tenantId,
    type: 'payment.failed',
    aggregateId: paymentId,
    payload: {
      paymentId,
      appointmentId,
      kind: payment.kind,
      amountMinor,
      failureCode: intent.status,
    },
  });
  return { status: 'failed' };
}

// ---------------------------------------------------------------------
// No-show fee prompt + charge/waive (workflow 03 §3, Ruling 8)

function feeAmountFromOutcome(
  outcome: Awaited<ReturnType<typeof previewNoShowFee>>['outcome'],
): number | null {
  return outcome.kind === 'fee' || outcome.kind === 'forfeit_deposit'
    ? outcome.amountMinor
    : null;
}

async function hasWaivedAudit(
  ctx: BookingContext,
  appointmentId: string,
): Promise<boolean> {
  const rows = (await ctx.db.execute(sql`
    select 1 as hit from public.audit_log
     where tenant_id = ${ctx.tenantId}
       and action = 'appointment.no_show_fee_waived'
       and entity_type = 'appointment' and entity_id = ${appointmentId}
     limit 1
  `)) as unknown as Array<{ hit: number }>;
  return rows.length > 0;
}

function withinPromptWindow(state: AppointmentFeeRow): boolean {
  if (!state.noShowAt) return false;
  const closes = Temporal.Instant.from(state.noShowAt).add({
    hours: NO_SHOW_PROMPT_WINDOW_HOURS,
  });
  return (
    Temporal.Instant.from(state.dbNow).epochNanoseconds <=
    closes.epochNanoseconds
  );
}

// Prompt state is derived, never stored: a fee outcome on a no-show
// inside the 24h window with no fee payment row, no waive audit and
// no forfeited deposit. Read-only (previewNoShowFee + pinned reads).
export async function recordNoShowFeePrompt(
  ctx: TenantContext,
  appointmentId: string,
): Promise<{
  prompt: boolean;
  amountMinor: number | null;
  outcomeKind: string;
}> {
  const preview = await previewNoShowFee(ctx, appointmentId);
  const outcomeKind = preview.outcome.kind;
  const amountMinor = feeAmountFromOutcome(preview.outcome);
  if (amountMinor === null) {
    return { prompt: false, amountMinor: null, outcomeKind };
  }
  const state = await loadAppointmentFeeRow(ctx, appointmentId);
  if (state.status !== 'no_show' || !withinPromptWindow(state)) {
    return { prompt: false, amountMinor, outcomeKind };
  }
  if (await loadLatestFeePayment(ctx, appointmentId)) {
    return { prompt: false, amountMinor, outcomeKind };
  }
  if (await hasWaivedAudit(ctx, appointmentId)) {
    return { prompt: false, amountMinor, outcomeKind };
  }
  if (await hasForfeitedDeposit(ctx, appointmentId)) {
    return { prompt: false, amountMinor, outcomeKind };
  }
  return { prompt: true, amountMinor, outcomeKind };
}

// Count leg of marking a no-show (state-machines §1): +1 under the
// client row lock; at the threshold the client requires a deposit.
export async function incrementNoShowCount(
  ctx: TenantContext,
  appointmentId: string,
): Promise<{ noShowCount: number; requiresDeposit: boolean }> {
  const appointment = await loadAppointmentFeeRow(ctx, appointmentId);
  const rows = (await ctx.db.execute(sql`
    select no_show_count, requires_deposit
      from public.clients
     where id = ${appointment.clientId} and tenant_id = ${ctx.tenantId}
     limit 1 for update
  `)) as unknown as Array<{ no_show_count: number; requires_deposit: boolean }>;
  const client = rows[0];
  if (!client) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }
  const noShowCount = client.no_show_count + 1;
  const requiresDeposit =
    client.requires_deposit || noShowCount >= NO_SHOW_DEPOSIT_THRESHOLD;
  await ctx.db.execute(sql`
    update public.clients
       set no_show_count = ${noShowCount},
           requires_deposit = ${requiresDeposit}
     where id = ${appointment.clientId} and tenant_id = ${ctx.tenantId}
  `);
  return { noShowCount, requiresDeposit };
}

// Create (or reuse) the no-show fee charge. Deposit-instrument fees
// forfeit the capped amount of the deposit instead of opening a new
// PI (charging the card too would collect twice). Idempotent: an
// open or succeeded fee row is returned as-is; a failed row is
// terminal, so a fresh attempt creates a new row (state machine §4).
export async function ensureNoShowFeeCharge(
  ctx: TenantContext,
  appointmentId: string,
): Promise<NoShowFeeChargeResult> {
  const state = await loadAppointmentFeeRow(ctx, appointmentId);
  if (state.status !== 'no_show') {
    throw new BookingError(
      'CONFLICT',
      'A no-show fee can only be charged for a no-show appointment.',
    );
  }
  const preview = await previewNoShowFee(ctx, appointmentId);
  const outcome = preview.outcome;
  const amountMinor = feeAmountFromOutcome(outcome);
  if (amountMinor === null) {
    throw new BookingError(
      'CONFLICT',
      'No no-show fee applies to this appointment.',
    );
  }

  if (
    outcome.kind === 'forfeit_deposit' ||
    (outcome.kind === 'fee' && outcome.instrument === 'deposit')
  ) {
    const depositPaymentId = await markDepositForfeited(
      ctx,
      appointmentId,
      amountMinor,
    );
    if (!depositPaymentId) {
      throw new BookingError(
        'CONFLICT',
        'No deposit is on file to charge this fee against.',
      );
    }
    return {
      paymentId: depositPaymentId,
      amountMinor,
      outcomeKind: outcome.kind,
      instrument: 'deposit',
      depositPaymentId,
    };
  }

  const latest = await loadLatestFeePayment(ctx, appointmentId);
  if (latest && latest.kind === 'no_show_fee' && latest.status !== 'failed') {
    if (
      latest.status === 'requires_payment' ||
      latest.status === 'processing'
    ) {
      await enqueueJob(ctx.db, {
        tenantId: ctx.tenantId,
        kind: 'payments.charge_fee',
        payload: { paymentId: latest.paymentId },
        dedupeKey: `fee:${latest.paymentId}`,
      });
    }
    return {
      paymentId: latest.paymentId,
      amountMinor: latest.amountMinor,
      outcomeKind: outcome.kind,
      instrument: 'saved_card',
      depositPaymentId: null,
    };
  }

  const currency = await loadTenantCurrency(ctx);
  const inserted = (await ctx.db.execute(sql`
    insert into public.payments (
      tenant_id, client_id, appointment_id, kind, status, method,
      provider, amount_minor, currency, metadata
    )
    values (
      ${ctx.tenantId}, ${state.clientId}, ${appointmentId}, 'no_show_fee',
      'requires_payment', 'card', 'stripe', ${amountMinor}, ${currency},
      ${JSON.stringify({ outcome: 'fee' })}::jsonb
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const paymentId = inserted[0]?.id;
  if (!paymentId) {
    throw new Error('ensureNoShowFeeCharge: insert returned no row');
  }
  await enqueueJob(ctx.db, {
    tenantId: ctx.tenantId,
    kind: 'payments.charge_fee',
    payload: { paymentId },
    dedupeKey: `fee:${paymentId}`,
  });
  return {
    paymentId,
    amountMinor,
    outcomeKind: outcome.kind,
    instrument: 'saved_card',
    depositPaymentId: null,
  };
}

export async function waiveNoShowFee(
  ctx: TenantContext,
  appointmentId: string,
): Promise<{
  amountMinor: number | null;
  outcomeKind: string;
  alreadyWaived: boolean;
}> {
  const state = await loadAppointmentFeeRow(ctx, appointmentId);
  if (state.status !== 'no_show') {
    throw new BookingError(
      'CONFLICT',
      'A no-show fee can only be waived for a no-show appointment.',
    );
  }
  const preview = await previewNoShowFee(ctx, appointmentId);
  const amountMinor = feeAmountFromOutcome(preview.outcome);
  if (await hasWaivedAudit(ctx, appointmentId)) {
    return {
      amountMinor,
      outcomeKind: preview.outcome.kind,
      alreadyWaived: true,
    };
  }
  const latest = await loadLatestFeePayment(ctx, appointmentId);
  if (
    latest &&
    latest.kind === 'no_show_fee' &&
    (latest.status === 'requires_payment' ||
      latest.status === 'processing' ||
      latest.status === 'succeeded')
  ) {
    throw new BookingError(
      'CONFLICT',
      'This no-show fee is already being charged.',
    );
  }
  const tenantCtx = asTenantContext(ctx);
  await ctx.db.execute(sql`
    insert into public.audit_log (
      tenant_id, actor_member_id, actor_user_id,
      action, entity_type, entity_id, metadata
    )
    values (
      ${tenantCtx.tenantId}, ${tenantCtx.memberId ?? null},
      ${tenantCtx.userId ?? null}, 'appointment.no_show_fee_waived',
      'appointment', ${appointmentId},
      ${JSON.stringify({ amountMinor, outcome: preview.outcome })}::jsonb
    )
  `);
  return {
    amountMinor,
    outcomeKind: preview.outcome.kind,
    alreadyWaived: false,
  };
}

// Undo leg (workflow 03 §3): refund a succeeded no-show fee in full
// (remaining balance) and decrement the client's no-show count
// (floor 0). Runs in the caller's transaction (the transition
// handler's), so a provider failure rolls the undo back whole and
// staff can retry it — unlike a post-commit hook, which would leave
// a completed appointment with an unrefunded fee and no retry path.
export async function handleNoShowUndo(
  ctx: TenantContext,
  appointmentId: string,
  stripe: StripePort,
): Promise<{ refunded: boolean }> {
  const appointment = await loadAppointmentFeeRow(ctx, appointmentId);
  let refunded = false;

  const feeRows = (await ctx.db.execute(sql`
    select id::text as id, amount_minor::text as amount_text,
           refunded_amount_minor::text as refunded_text
      from public.payments
     where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
       and kind = 'no_show_fee' and status = 'succeeded'
     order by created_at asc, id asc
     limit 1
  `)) as unknown as Array<{
    id: string;
    amount_text: string;
    refunded_text: string;
  }>;
  const fee = feeRows[0];
  if (fee) {
    const remainingMinor = Number(fee.amount_text) - Number(fee.refunded_text);
    if (remainingMinor > 0) {
      await refundPayment(ctx, {
        paymentId: fee.id,
        amountMinor: remainingMinor,
        reason: 'No-show fee refunded on undo',
        stripe,
      });
      refunded = true;
    }
  }

  const clientRows = (await ctx.db.execute(sql`
    select no_show_count
      from public.clients
     where id = ${appointment.clientId} and tenant_id = ${ctx.tenantId}
     limit 1 for update
  `)) as unknown as Array<{ no_show_count: number }>;
  if (clientRows[0]) {
    await ctx.db.execute(sql`
      update public.clients
         set no_show_count = greatest(no_show_count - 1, 0)
       where id = ${appointment.clientId} and tenant_id = ${ctx.tenantId}
    `);
  }
  return { refunded };
}
