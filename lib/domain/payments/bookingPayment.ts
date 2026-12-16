import { sql, type SQL } from 'drizzle-orm';
import { transitionAppointment } from '../appointments/transitions';
import { asTenantContext, type BookingContext } from '../booking/context';
import { createHold } from '../booking/createHold';
import { peekClient } from '../booking/clients';
import { BookingError } from '../booking/errors';
import { issueManageToken } from '../booking/manageBooking';
import { resolvePolicy, type PolicyRow } from '../booking/policy';
import {
  submitBooking,
  type SubmitBookingPayload,
} from '../booking/submitBooking';
import { createStripePort } from '@/lib/integrations/stripe';
import { mulBps } from '../money/round';
import {
  ProviderUnavailableError,
  type StripePort,
} from './port';

// Booking payment modes (Phase 9 M4, plan Rulings 3/4/5/7, arch
// 06-payments §3): server-decided per booking —
//   none       → the Phase 5 submitBooking path, unchanged
//   save_card  → book 'pending' + SetupIntent; the webhook confirms
//   charge_now → hold + payment session + PaymentIntent FIRST; no
//                appointment exists until the succeeded webhook (or a
//                direct consume call) runs submitBooking pay-first
//
// Session/payload storage: booking_payment_sessions (0041) has no
// amount/currency/token columns, and M4 carries no migration, so the
// charge_now session's payment facts ride in the payload jsonb under
// `_payment` (stripped again when the payload is reconstructed for
// submitBooking at consume). consumedToken there is the plaintext
// manage token issued at consume, revealed exactly once by the status
// handler and then nulled — the hashed token row is the durable copy.
// Payments-row timing is forced by 0040's ck_payments__target
// (appointment_id OR visit_id must be non-null): a payments row cannot
// exist before the appointment does, so charge_now creates its row AT
// CONSUME with status 'succeeded' (the retrieved PaymentIntent already
// proved success) instead of flipping a pre-created row.

export type BookingPaymentMode = 'none' | 'save_card' | 'charge_now';

// Mode decision (workflow 03 §1.1 + Rulings 3/4/7): charges gate first
// (a tenant whose account cannot charge books as 'none'), then the
// requires_deposit client override, then the service deposit_mode,
// then tenant require_card for a no-deposit service.
export function decidePaymentMode(input: {
  depositMode: string;
  tenantRequireCard: boolean;
  chargesEnabled: boolean;
  clientRequiresDeposit: boolean;
}): BookingPaymentMode {
  if (!input.chargesEnabled) {
    return 'none';
  }
  if (input.clientRequiresDeposit) {
    return 'charge_now';
  }
  if (input.depositMode !== 'none') {
    return 'charge_now';
  }
  return input.tenantRequireCard ? 'save_card' : 'none';
}

// Deposit basis in minor units, on the SERVICE price snapshot (the
// same price submitBooking snapshots; addons are not part of the
// basis). Fixed → configured value; percent → half-up bps of price;
// full → the whole price; a requires_deposit client on a no-deposit
// service → 50% of price (Ruling 7 fallback basis).
export function depositAmountFor(input: {
  depositMode: string;
  depositValueMinor: number | null;
  depositPercentBps: number | null;
  priceMinor: number;
  requiresDepositClient: boolean;
}): number {
  switch (input.depositMode) {
    case 'fixed':
      return input.depositValueMinor ?? 0;
    case 'percent':
      return mulBps(input.priceMinor, input.depositPercentBps ?? 0);
    case 'full':
      return input.priceMinor;
    default:
      return input.requiresDepositClient
        ? mulBps(input.priceMinor, 5000)
        : 0;
  }
}

// Canonical save_card consent sentence (arch §3.3 + Ruling 5). The
// {freeCancellationHours} and {lateFee} slots are filled from the
// policy in force at booking; only sha256 of the rendered sentence is
// snapshotted (see buildPolicyAgreement), never the text itself.
export const CARD_CONSENT_TEXT =
  "We'll save your card to hold your appointment. Nothing is charged now. " +
  'If you cancel within {freeCancellationHours} hours, {lateFee} is charged to that card.';

function percentText(bps: number): string {
  const whole = Math.floor(bps / 100);
  const fraction = bps % 100;
  if (fraction === 0) {
    return `${whole}%`;
  }
  const digits = String(fraction).padStart(2, '0').replace(/0$/, '');
  return `${whole}.${digits}%`;
}

// Deterministic slot rendering for {lateFee}: percent as a % figure,
// fixed as "<minor> <CCY>" (the hash basis is never displayed — the
// booking page shows the arch sentences with formatted money), full
// as words, none as 'nothing'. Integer/string ops only.
function lateFeeText(policy: PolicyRow, currency: string): string {
  const { lateFeeType, lateFeeValueBps, lateFeeValueMinor } = policy.terms;
  switch (lateFeeType) {
    case 'percent':
      return percentText(lateFeeValueBps ?? 0);
    case 'fixed':
      return lateFeeValueMinor === null
        ? 'nothing'
        : `${lateFeeValueMinor} ${currency.toUpperCase()}`;
    case 'full':
      return 'the full price';
    default:
      return 'nothing';
  }
}

function renderCardConsentText(policy: PolicyRow, currency: string): string {
  return CARD_CONSENT_TEXT.replace(
    '{freeCancellationHours}',
    String(policy.free_cancellation_hours),
  ).replace('{lateFee}', lateFeeText(policy, currency));
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface SessionPaymentMeta {
  amountMinor: number;
  currency: string;
  kind: 'deposit' | 'prepayment';
  depositMode: string;
  attempts: number;
  // Policy version frozen at session creation (Ruling 5 snapshot).
  policyVersionId: string | null;
  // Plaintext manage token issued at consume; single-reveal via the
  // status handler, then nulled. Null until consumed / after reveal.
  consumedToken: string | null;
}

type StoredSessionPayload = SubmitBookingPayload & {
  _payment?: SessionPaymentMeta;
};

function parseStoredPayload(value: unknown): StoredSessionPayload {
  const parsed: unknown =
    typeof value === 'string' ? JSON.parse(value) : value;
  return parsed as StoredSessionPayload;
}

interface SessionRow {
  id: string;
  status: string;
  appointment_id: string | null;
  provider_payment_intent_id: string | null;
  expires_at: string;
  db_now: string;
  payload: unknown;
}

async function loadSessionForUpdate(
  ctx: BookingContext,
  sessionId: string,
): Promise<SessionRow | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, status, appointment_id::text as appointment_id,
           provider_payment_intent_id,
           ${iso('expires_at', 'expires_at')}, ${iso('now()', 'db_now')},
           payload
      from public.booking_payment_sessions
     where id = ${sessionId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as SessionRow[];
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------
// charge_now phases. The handler sequences these across separate
// transactions so the external PaymentIntent call never runs inside
// the hold transaction: begin (hold + session row) → COMMIT → PI →
// attach (intent id) → COMMIT. prepareChargeNow below bundles the
// phases into the caller's one transaction for direct callers; the
// tradeoff (row locks held across the provider call, and a failed PI
// rolling the session row back with it) is documented there.

// Guest/blocked refusals BEFORE any hold or PI exists (submitBooking
// re-checks both at consume; this keeps a refused booking from ever
// reaching the provider). Mirrors submitBooking's gates and messages.
async function assertBookableBeforePayment(
  ctx: BookingContext,
  payload: SubmitBookingPayload,
): Promise<void> {
  const peeked = await peekClient(ctx, {
    email: payload.email,
    phone: payload.phone,
  });
  if (peeked?.isBlocked) {
    throw new BookingError(
      'CONFLICT',
      'This client can no longer book online.',
    );
  }
  if ((payload.source ?? 'public') === 'public') {
    const rows = (await ctx.db.execute(sql`
      select allow_guest_booking
        from public.tenants
       where id = ${ctx.tenantId}
       limit 1
    `)) as unknown as Array<{ allow_guest_booking: boolean }>;
    if (rows[0] && !rows[0].allow_guest_booking) {
      throw new BookingError(
        'GUEST_BOOKING_DISABLED',
        'Online booking is not enabled for this business. Sign in at /login to book, or call to book.',
      );
    }
  }
}

export interface BeginChargeNowResult {
  sessionId: string;
  attempts: number;
  amountMinor: number;
  currency: string;
  kind: 'deposit' | 'prepayment';
  consumedAppointmentId: string | null;
  existingPaymentIntentId: string | null;
}

// Phase A (one transaction): re-assert/create the hold, then insert
// the session row — or reuse the existing row for this idempotency
// key (decline/provider retry: same session, attempts + 1, previous
// intent superseded to null and abandoned to expire at the provider).
// The session row must exist before the PaymentIntent so its id can
// ride in PI metadata (Ruling 3).
export async function beginChargeNowSession(
  ctx: BookingContext,
  input: {
    payload: SubmitBookingPayload;
    depositAmountMinor: number;
    currency: string;
    depositMode: string;
  },
): Promise<BeginChargeNowResult> {
  if (input.depositAmountMinor <= 0) {
    throw new BookingError(
      'VALIDATION',
      'This booking has no amount to charge.',
    );
  }
  const { payload } = input;
  const currency = input.currency.toUpperCase();
  const kind: SessionPaymentMeta['kind'] =
    input.depositMode === 'full' ? 'prepayment' : 'deposit';

  const existingRows = (await ctx.db.execute(sql`
    select id::text as id, status, appointment_id::text as appointment_id,
           provider_payment_intent_id, payload
      from public.booking_payment_sessions
     where tenant_id = ${ctx.tenantId}
       and idempotency_key = ${payload.idempotencyKey}
     for update
  `)) as unknown as Array<{
    id: string;
    status: string;
    appointment_id: string | null;
    provider_payment_intent_id: string | null;
    payload: unknown;
  }>;
  const existing = existingRows[0] ?? null;

  if (existing?.status === 'consumed') {
    const meta = parseStoredPayload(existing.payload)._payment;
    return {
      sessionId: existing.id,
      attempts: meta?.attempts ?? 1,
      amountMinor: meta?.amountMinor ?? input.depositAmountMinor,
      currency: meta?.currency ?? currency,
      kind: meta?.kind ?? kind,
      consumedAppointmentId: existing.appointment_id,
      existingPaymentIntentId: existing.provider_payment_intent_id,
    };
  }

  await assertBookableBeforePayment(ctx, payload);

  // Hold ownership for the submit payload sessionKey (the client
  // normally sends one; synthesize a deterministic value so consume's
  // submitBooking can consume exactly this hold).
  const sessionKey = payload.sessionKey?.trim()
    ? payload.sessionKey
    : `charge-now-${payload.idempotencyKey}`;
  const hold = await createHold(ctx, {
    serviceId: payload.serviceId,
    locationId: payload.locationId,
    staffId: payload.staffId,
    startAt: payload.startAt,
    addonIds: payload.addonIds,
    sessionKey,
  });

  const policy = await resolvePolicy(ctx);
  const previousAttempts =
    (existing && parseStoredPayload(existing.payload)._payment?.attempts) ?? 0;
  const meta: SessionPaymentMeta = {
    amountMinor: input.depositAmountMinor,
    currency,
    kind,
    depositMode: input.depositMode,
    attempts: previousAttempts + 1,
    policyVersionId: policy.id,
    consumedToken: null,
  };
  const storedPayload: StoredSessionPayload = {
    ...payload,
    sessionKey,
    _payment: meta,
  };
  const payloadJson = JSON.stringify(storedPayload);

  if (existing) {
    await ctx.db.execute(sql`
      update public.booking_payment_sessions
         set payload = ${payloadJson}::jsonb,
             provider_payment_intent_id = null,
             status = 'awaiting_payment',
             appointment_id = null,
             consumed_at = null,
             expires_at = ${hold.expiresAt}::timestamptz
       where id = ${existing.id} and tenant_id = ${ctx.tenantId}
    `);
    return {
      sessionId: existing.id,
      attempts: meta.attempts,
      amountMinor: meta.amountMinor,
      currency,
      kind,
      consumedAppointmentId: null,
      existingPaymentIntentId: null,
    };
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.booking_payment_sessions
      (tenant_id, idempotency_key, payload, status, expires_at)
    values (${ctx.tenantId}, ${payload.idempotencyKey},
            ${payloadJson}::jsonb, 'awaiting_payment',
            ${hold.expiresAt}::timestamptz)
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const sessionId = inserted[0]?.id;
  if (!sessionId) {
    throw new Error('beginChargeNowSession: insert returned no row');
  }
  return {
    sessionId,
    attempts: meta.attempts,
    amountMinor: meta.amountMinor,
    currency,
    kind,
    consumedAppointmentId: null,
    existingPaymentIntentId: null,
  };
}

// Phase B (one transaction): link the created PaymentIntent. Runs
// after the provider call, in its own transaction (see header).
export async function attachChargeNowIntent(
  ctx: BookingContext,
  input: { sessionId: string; paymentIntentId: string },
): Promise<void> {
  await ctx.db.execute(sql`
    update public.booking_payment_sessions
       set provider_payment_intent_id = ${input.paymentIntentId}
     where id = ${input.sessionId} and tenant_id = ${ctx.tenantId}
       and status <> 'consumed'
  `);
}

// Provider failure at PI creation (its own transaction, so the
// 'failed' mark persists — the retry path in beginChargeNowSession
// reuses failed rows).
export async function failChargeNowSession(
  ctx: BookingContext,
  input: { sessionId: string },
): Promise<void> {
  await ctx.db.execute(sql`
    update public.booking_payment_sessions
       set status = 'failed'
     where id = ${input.sessionId} and tenant_id = ${ctx.tenantId}
       and status = 'awaiting_payment'
       and provider_payment_intent_id is null
  `);
}

export interface PreparedChargeNow {
  sessionId: string;
  paymentIntentId: string;
  clientSecret: string | null;
  amountMinor: number;
  currency: string;
}

// Pinned composite (one caller transaction): begin → create PI →
// attach. Because everything shares the caller's transaction, a
// provider failure rolls the hold/session back with it and the
// 'failed' mark cannot persist — the booking HANDLER uses the phased
// begin/attach/fail functions across transactions (the production
// path). Direct callers get the same shapes with that tradeoff.
export async function prepareChargeNow(
  ctx: BookingContext,
  input: {
    payload: SubmitBookingPayload;
    depositAmountMinor: number;
    currency: string;
    // Optional-additive: only picks payments.kind ('full' →
    // 'prepayment'). The handler passes the service's real mode
    // through the phased begin call; direct callers may omit it.
    depositMode?: string;
  },
  stripe: StripePort,
): Promise<PreparedChargeNow> {
  const begun = await beginChargeNowSession(ctx, {
    payload: input.payload,
    depositAmountMinor: input.depositAmountMinor,
    currency: input.currency,
    depositMode: input.depositMode ?? 'deposit',
  });
  if (begun.consumedAppointmentId) {
    return {
      sessionId: begun.sessionId,
      paymentIntentId: begun.existingPaymentIntentId ?? '',
      clientSecret: null,
      amountMinor: begun.amountMinor,
      currency: begun.currency,
    };
  }
  let intent: Awaited<ReturnType<StripePort['createPaymentIntent']>>;
  try {
    intent = await stripe.createPaymentIntent({
      amountMinor: begun.amountMinor,
      currency: begun.currency,
      metadata: {
        tenant_id: ctx.tenantId,
        booking_session_id: begun.sessionId,
        idempotency_key: input.payload.idempotencyKey,
      },
      idempotencyKey: `${begun.sessionId}:${begun.attempts}`,
    });
  } catch (error) {
    if (error instanceof ProviderUnavailableError) {
      await failChargeNowSession(ctx, { sessionId: begun.sessionId });
    }
    throw error;
  }
  await attachChargeNowIntent(ctx, {
    sessionId: begun.sessionId,
    paymentIntentId: intent.id,
  });
  return {
    sessionId: begun.sessionId,
    paymentIntentId: intent.id,
    clientSecret: intent.clientSecret,
    amountMinor: begun.amountMinor,
    currency: begun.currency,
  };
}

// Consume a charge_now session exactly once (the M7 webhook's
// succeeded path; also directly testable). Locks the session row,
// returns the existing appointment when already consumed, refuses
// expired sessions and non-succeeded PaymentIntents, then runs
// submitBooking (gate bypassed — payment is proved) and creates the
// succeeded payments row (see the header on why at consume, not at
// PI creation). The PI retrieve is read-only and runs inside the
// caller's transaction; a thrown BookingError rolls back with it, so
// the 'expired' mark below persists only when the caller catches the
// throw INSIDE its transaction (the connect.ts currency-mismatch
// pattern) — noted for M7's webhook handler.
// `stripe` is optional-additive to the pinned two-arg contract: the
// webhook passes its port; the default factory serves direct calls.
export async function consumeChargeNowSession(
  ctx: BookingContext,
  sessionId: string,
  stripe: StripePort = createStripePort(),
): Promise<{ appointmentId: string; alreadyConsumed: boolean }> {
  const session = await loadSessionForUpdate(ctx, sessionId);
  if (!session) {
    throw new BookingError('NOT_FOUND', 'Payment session not found.');
  }
  const stored = parseStoredPayload(session.payload);
  const meta = stored._payment;

  if (session.status === 'consumed') {
    let appointmentId = session.appointment_id;
    if (!appointmentId) {
      const rows = (await ctx.db.execute(sql`
        select id::text as id
          from public.appointments
         where tenant_id = ${ctx.tenantId}
           and idempotency_key = ${stored.idempotencyKey}
         limit 1
      `)) as unknown as Array<{ id: string }>;
      appointmentId = rows[0]?.id ?? null;
    }
    if (!appointmentId) {
      throw new BookingError(
        'CONFLICT',
        'This payment session has no booking.',
      );
    }
    return { appointmentId, alreadyConsumed: true };
  }

  // Both timestamps come from one formatter, so lexicographic compare
  // is chronological (same pattern as policy.ts settings loader).
  if (session.expires_at <= session.db_now) {
    if (session.status === 'awaiting_payment') {
      await ctx.db.execute(sql`
        update public.booking_payment_sessions
           set status = 'expired'
         where id = ${session.id} and tenant_id = ${ctx.tenantId}
           and status = 'awaiting_payment'
      `);
    }
    throw new BookingError('CONFLICT', 'payment session expired');
  }

  if (!meta || !session.provider_payment_intent_id) {
    throw new BookingError('CONFLICT', 'payment not completed');
  }
  const intent = await stripe.retrievePaymentIntent(
    session.provider_payment_intent_id,
  );
  if (intent.status !== 'succeeded') {
    throw new BookingError('CONFLICT', 'payment not completed');
  }
  if (
    intent.amountMinor !== meta.amountMinor ||
    intent.currency.toUpperCase() !== meta.currency.toUpperCase()
  ) {
    throw new BookingError(
      'CONFLICT',
      'payment amount does not match this booking',
    );
  }

  const payload: StoredSessionPayload = { ...stored };
  delete payload._payment;
  const result = await submitBooking(ctx, payload, {
    paymentMode: 'charge_now_confirmed',
    depositAmountMinor: meta.amountMinor,
    paymentModeLabel: 'charge_now',
    policyVersionId: meta.policyVersionId ?? undefined,
  });
  if (result.outcome === 'class_full') {
    throw new BookingError('CLASS_FULL', 'That class is now full.');
  }
  if (result.outcome === 'guest_booking_disabled') {
    throw new BookingError(
      'GUEST_BOOKING_DISABLED',
      'Online booking is not enabled for this business. Sign in at /login to book, or call to book.',
    );
  }
  if (result.outcome !== 'confirmed') {
    throw new BookingError(
      'CONFLICT',
      'This booking can no longer be completed.',
    );
  }
  const appointmentId = result.appointmentId;

  // A pending row here means the mode flipped mid-flight (a save_card
  // pending booking replayed as confirmed by the legacy replay shape):
  // never attach a succeeded payment to an unconfirmed appointment —
  // the orphan sweep (M7) owns the taken money from there.
  const appointmentRows = (await ctx.db.execute(sql`
    select client_id::text as client_id, status::text as status
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ client_id: string; status: string }>;
  const appointment = appointmentRows[0];
  if (!appointment) {
    throw new BookingError('NOT_FOUND', 'Appointment not found.');
  }
  if (appointment.status === 'pending') {
    throw new BookingError(
      'CONFLICT',
      'This booking is still being confirmed.',
    );
  }

  const issued = await issueManageToken(ctx, appointmentId);

  await ctx.db.execute(sql`
    insert into public.payments (
      tenant_id, client_id, appointment_id, kind, status, method,
      provider, amount_minor, currency, provider_payment_intent_id,
      provider_payment_method_id, metadata, succeeded_at
    )
    values (
      ${ctx.tenantId}, ${appointment.client_id}, ${appointmentId},
      ${meta.kind}, 'succeeded', 'card', 'stripe',
      ${intent.amountMinor}, ${intent.currency.toUpperCase()},
      ${intent.id}, ${intent.paymentMethodId},
      ${JSON.stringify({
        bookingSessionId: session.id,
        idempotencyKey: payload.idempotencyKey,
        paymentMode: 'charge_now',
      })}::jsonb,
      now()
    )
    on conflict do nothing
  `);

  const consumedPayload: StoredSessionPayload = {
    ...stored,
    _payment: { ...meta, consumedToken: issued.token },
  };
  await ctx.db.execute(sql`
    update public.booking_payment_sessions
       set status = 'consumed', appointment_id = ${appointmentId},
           consumed_at = now(), payload = ${JSON.stringify(consumedPayload)}::jsonb
     where id = ${session.id} and tenant_id = ${ctx.tenantId}
  `);

  return { appointmentId, alreadyConsumed: false };
}

export interface PreparedSaveCard {
  appointmentId: string;
  setupIntentId: string;
  clientSecret: string | null;
  customerId: string;
}

// save_card booking (Ruling 4): book 'pending' with the consent
// snapshot, ensure the tenant-scoped Stripe Customer (cached on
// clients.stripe_customer_id), create the off_session SetupIntent.
// Tradeoff (documented in the plan): everything runs inside the
// caller's transaction, so row locks are held across the two provider
// calls (fake: instant; real Stripe ~200ms) and a provider failure
// rolls the pending booking back — the client retries with the same
// idempotency key against a clean slate. The handler is that caller.
export async function prepareSaveCard(
  ctx: BookingContext,
  input: { payload: SubmitBookingPayload },
  stripe: StripePort,
): Promise<PreparedSaveCard> {
  const { payload } = input;
  const policy = await resolvePolicy(ctx);
  const tenantRows = (await ctx.db.execute(sql`
    select currency::text as currency
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ currency: string }>;
  const currency = tenantRows[0]?.currency ?? 'USD';

  const result = await submitBooking(ctx, payload, {
    paymentMode: 'save_card_pending',
    paymentModeLabel: 'save_card',
    cardConsentText: renderCardConsentText(policy, currency),
  });
  if (result.outcome === 'guest_booking_disabled') {
    throw new BookingError(
      'GUEST_BOOKING_DISABLED',
      'Online booking is not enabled for this business. Sign in at /login to book, or call to book.',
    );
  }
  if (result.outcome === 'class_full') {
    throw new BookingError('CLASS_FULL', 'That class is now full.');
  }
  if (result.outcome === 'payment_required') {
    throw new BookingError(
      'CONFLICT',
      'This booking needs a deposit before it can be confirmed.',
    );
  }
  const appointmentId = result.appointmentId;

  const clientRows = (await ctx.db.execute(sql`
    select c.id::text as id, c.stripe_customer_id
      from public.appointments a
      join public.clients c
        on c.id = a.client_id and c.tenant_id = a.tenant_id
     where a.id = ${appointmentId} and a.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string; stripe_customer_id: string | null }>;
  const client = clientRows[0];
  if (!client) {
    throw new BookingError('NOT_FOUND', 'Client not found.');
  }

  let customerId = client.stripe_customer_id;
  if (!customerId) {
    const created = await stripe.createCustomer({
      tenantId: ctx.tenantId,
      clientId: client.id,
      email: payload.email,
      name: payload.firstName,
    });
    customerId = created.customerId;
    await ctx.db.execute(sql`
      update public.clients
         set stripe_customer_id = ${customerId}
       where id = ${client.id} and tenant_id = ${ctx.tenantId}
    `);
  }

  const setup = await stripe.createSetupIntent({
    customerId,
    usage: 'off_session',
  });
  return {
    appointmentId,
    setupIntentId: setup.id,
    clientSecret: setup.clientSecret,
    customerId,
  };
}

// SetupIntent succeeded (the M7 webhook's setup_intent.succeeded):
// record the saved method (deduped on the live partial unique) and
// confirm the pending appointment as the system actor. Idempotent:
// a replayed webhook inserts nothing new and skips the transition
// when the appointment is already confirmed. A cancelled/expired
// appointment keeps the saved method but is not resurrected.
export async function applySetupSucceeded(
  ctx: BookingContext,
  input: {
    appointmentId: string;
    customerId: string;
    paymentMethodId: string;
    brand: string | null;
    last4: string | null;
    expMonth: number | null;
    expYear: number | null;
  },
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, client_id::text as client_id, status::text as status
      from public.appointments
     where id = ${input.appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{
    id: string;
    client_id: string;
    status: string;
  }>;
  const appointment = rows[0];
  if (!appointment) {
    throw new BookingError('NOT_FOUND', 'Appointment not found.');
  }

  const countRows = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.saved_payment_methods
     where tenant_id = ${ctx.tenantId} and client_id = ${appointment.client_id}
       and deleted_at is null
  `)) as unknown as Array<{ n: number }>;
  const isDefault = (countRows[0]?.n ?? 0) === 0;

  // Bare ON CONFLICT DO NOTHING arbiters the live-method partial
  // unique without aborting the transaction (ensureClient pattern):
  // a replayed webhook for the same method inserts nothing.
  await ctx.db.execute(sql`
    insert into public.saved_payment_methods (
      tenant_id, client_id, provider, provider_customer_id,
      provider_payment_method_id, brand, last4, exp_month, exp_year,
      is_default
    )
    values (
      ${ctx.tenantId}, ${appointment.client_id}, 'stripe',
      ${input.customerId}, ${input.paymentMethodId}, ${input.brand},
      ${input.last4}, ${input.expMonth}, ${input.expYear}, ${isDefault}
    )
    on conflict do nothing
  `);

  await ctx.db.execute(sql`
    update public.clients
       set stripe_customer_id = coalesce(stripe_customer_id, ${input.customerId})
     where id = ${appointment.client_id} and tenant_id = ${ctx.tenantId}
  `);

  if (appointment.status === 'pending') {
    await transitionAppointment(asTenantContext(ctx), {
      appointmentId: appointment.id,
      to: 'confirmed',
      actor: { kind: 'system', memberId: null, role: null },
    });
  }
}

