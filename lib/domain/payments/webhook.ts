import { sql } from 'drizzle-orm';
import { asTenantContext } from '../booking/context';
import { BookingError } from '../booking/errors';
import { writeAudit } from '../clients/admin';
import type { Tx } from '../tenancy/context';
import { applySetupSucceeded, consumeChargeNowSession } from './bookingPayment';
import { applyAccountUpdated } from './connect';
import type { StripePort } from './port';

// Stripe webhook application (Phase 9 M7, arch 06 §8/§10, Ruling 2):
// handlers run on a privileged transaction (tenant unknown until the
// event resolves it) and pin tenant_id from DB ROWS — payments,
// booking_payment_sessions, tenants.stripe_account_id — never from
// payload claims alone: metadata.tenant_id is cross-checked against
// the row tenant and a mismatch audits + no-ops. Status flips are
// monotonic in SQL (succeeded overwrites failed/processing; failed
// never overwrites succeeded — pay-03), and amounts are read from DB
// rows, never trusted from the payload. The route owns dedupe
// (recordStripeEvent) and calls these inside its handler transaction.

export interface NormalizedStripeEvent {
  id: string;
  type: string;
  accountId: string | null;
  data: { object: Record<string, unknown> };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strField(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function numField(obj: Record<string, unknown>, key: string): number | null {
  const value = obj[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function expandedIdField(
  obj: Record<string, unknown>,
  key: string,
): string | null {
  const value = obj[key];
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return strField(asRecord(value), 'id');
}

function metadataMap(obj: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(asRecord(obj.metadata))) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

function chargeIdFrom(obj: Record<string, unknown>): string | null {
  const charges = asRecord(obj.charges).data;
  if (!Array.isArray(charges) || charges.length === 0) return null;
  return strField(asRecord(charges[0]), 'id');
}

export async function writeSystemAudit(
  db: Tx,
  tenantId: string,
  action: string,
  entityType: string | null,
  entityId: string | null,
  metadata: Record<string, unknown>,
): Promise<void> {
  await writeAudit(
    {
      tenantId,
      db,
      actorType: 'system',
      memberId: null,
      role: null,
      userId: null,
    },
    { action, entityType, entityId, metadata },
  );
}

export async function findTenantIdByStripeAccount(
  db: Tx,
  accountId: string | null,
): Promise<string | null> {
  if (!accountId) return null;
  const rows = (await db.execute(sql`
    select id::text as id from public.tenants
     where stripe_account_id = ${accountId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  return rows[0]?.id ?? null;
}

async function tenantStripeAccountId(
  db: Tx,
  tenantId: string,
): Promise<string | null> {
  const rows = (await db.execute(sql`
    select stripe_account_id from public.tenants where id = ${tenantId} limit 1
  `)) as unknown as Array<{ stripe_account_id: string | null }>;
  return rows[0]?.stripe_account_id ?? null;
}

// ---------------------------------------------------------------------
// Dedupe (stripe_events, 0041). Insert-first wins: the route records
// before dispatch in its own transaction, then marks processed after
// the handler transaction commits — a handler failure (500, Stripe
// retries) leaves the row unprocessed, so the retry reprocesses
// (handlers are idempotent) instead of being deduped away. Returns
// true when the caller should process (just inserted, or an existing
// unprocessed row from a crashed/failed first attempt), false only
// when a previous attempt already processed this event.

export async function recordStripeEvent(
  db: Tx,
  input: { eventId: string; type: string; accountId: string | null },
): Promise<boolean> {
  const inserted = (await db.execute(sql`
    insert into public.stripe_events (event_id, type, account_id)
    values (${input.eventId}, ${input.type}, ${input.accountId})
    on conflict (event_id) do nothing
    returning event_id
  `)) as unknown as Array<{ event_id: string }>;
  if (inserted[0]) return true;
  const rows = (await db.execute(sql`
    select processed_at is not null as processed
      from public.stripe_events where event_id = ${input.eventId}
  `)) as unknown as Array<{ processed: boolean }>;
  return rows[0]?.processed !== true;
}

export async function markStripeEventProcessed(
  db: Tx,
  eventId: string,
): Promise<void> {
  await db.execute(sql`
    update public.stripe_events
       set processed_at = now()
     where event_id = ${eventId} and processed_at is null
  `);
}

// ---------------------------------------------------------------------
// payment_intent.* — monotonic flip + charge_now session consume.

export type PaymentIntentApplyOutcome =
  'succeeded' | 'failed' | 'requires_action' | 'mismatch' | 'noop';

export interface ApplyPaymentIntentResult {
  tenantId: string | null;
  outcome: PaymentIntentApplyOutcome;
  consumed: boolean;
}

interface PaymentIntentRow {
  id: string;
  tenant_id: string;
  amount_text: string;
  currency: string;
}

function paymentIntentDesired(
  type: string,
): 'succeeded' | 'failed' | 'requires_action' | null {
  if (type === 'payment_intent.succeeded') return 'succeeded';
  if (
    type === 'payment_intent.payment_failed' ||
    type === 'payment_intent.failed' ||
    type === 'payment_intent.canceled'
  ) {
    return 'failed';
  }
  if (type === 'payment_intent.requires_action') return 'requires_action';
  return null;
}

export async function applyPaymentIntentEvent(
  db: Tx,
  event: NormalizedStripeEvent,
  stripe: StripePort,
): Promise<ApplyPaymentIntentResult> {
  const obj = event.data.object;
  const intentId = strField(obj, 'id');
  const desired = paymentIntentDesired(event.type);
  if (!intentId || !desired) {
    return { tenantId: null, outcome: 'noop', consumed: false };
  }
  const metadata = metadataMap(obj);
  const metaTenantId = metadata.tenant_id ?? null;

  const payRows = (await db.execute(sql`
    select id::text as id, tenant_id::text as tenant_id,
           amount_minor::text as amount_text, currency::text as currency
      from public.payments
     where provider_payment_intent_id = ${intentId}
     limit 1
  `)) as unknown as PaymentIntentRow[];
  const payment = payRows[0] ?? null;

  const sessionId = metadata.booking_session_id ?? null;
  let session: { tenant_id: string; status: string } | null = null;
  if (sessionId) {
    const rows = (await db.execute(sql`
      select tenant_id::text as tenant_id, status
        from public.booking_payment_sessions
       where id = ${sessionId}
       limit 1
    `)) as unknown as Array<{ tenant_id: string; status: string }>;
    session = rows[0] ?? null;
  }

  const resolvedTenantId = payment?.tenant_id ?? session?.tenant_id ?? null;

  // Payload tenant claims never override DB rows: a metadata tenant
  // that disagrees with the payment/session row (or a Stripe-Account
  // that disagrees with the tenant's stored account) audits + no-ops.
  if (metaTenantId && resolvedTenantId && metaTenantId !== resolvedTenantId) {
    await writeSystemAudit(
      db,
      resolvedTenantId,
      'payment.webhook_tenant_mismatch',
      'payment',
      payment?.id ?? null,
      {
        eventId: event.id,
        paymentIntentId: intentId,
        metadataTenantId: metaTenantId,
        resolvedTenantId,
      },
    );
    return { tenantId: resolvedTenantId, outcome: 'mismatch', consumed: false };
  }
  if (resolvedTenantId && event.accountId) {
    const storedAccount = await tenantStripeAccountId(db, resolvedTenantId);
    if (storedAccount && storedAccount !== event.accountId) {
      await writeSystemAudit(
        db,
        resolvedTenantId,
        'payment.webhook_tenant_mismatch',
        'payment',
        payment?.id ?? null,
        {
          eventId: event.id,
          paymentIntentId: intentId,
          accountId: event.accountId,
          storedStripeAccountId: storedAccount,
        },
      );
      return {
        tenantId: resolvedTenantId,
        outcome: 'mismatch',
        consumed: false,
      };
    }
  }

  // No payment row and no session row: nothing to flip or consume
  // here — the orphans sweep completes-or-refunds by metadata
  // (pay-04). The tenant is still reported for the caller's logs.
  if (!resolvedTenantId) {
    if (metaTenantId) {
      const accountTenantId = await findTenantIdByStripeAccount(
        db,
        event.accountId,
      );
      if (accountTenantId && accountTenantId !== metaTenantId) {
        await writeSystemAudit(
          db,
          accountTenantId,
          'payment.webhook_tenant_mismatch',
          'payment',
          null,
          {
            eventId: event.id,
            paymentIntentId: intentId,
            metadataTenantId: metaTenantId,
            accountTenantId,
          },
        );
        return {
          tenantId: accountTenantId,
          outcome: 'mismatch',
          consumed: false,
        };
      }
      const tenantRows = (await db.execute(sql`
        select 1 as hit from public.tenants where id = ${metaTenantId} limit 1
      `)) as unknown as Array<{ hit: number }>;
      return {
        tenantId: tenantRows[0] ? metaTenantId : null,
        outcome: 'noop',
        consumed: false,
      };
    }
    return {
      tenantId: await findTenantIdByStripeAccount(db, event.accountId),
      outcome: 'noop',
      consumed: false,
    };
  }

  const tenantId = resolvedTenantId;

  if (desired === 'succeeded') {
    // Amount cross-check against the DB row (never the payload): a
    // mismatched succeeded event flags ops and books nothing.
    const payloadAmount = numField(obj, 'amount');
    const payloadCurrency = strField(obj, 'currency')?.toUpperCase() ?? null;
    if (
      payment &&
      payloadAmount !== null &&
      (payloadAmount !== Number(payment.amount_text) ||
        (payloadCurrency !== null &&
          payloadCurrency !== payment.currency.trim().toUpperCase()))
    ) {
      await writeSystemAudit(
        db,
        tenantId,
        'payment.amount_mismatch',
        'payment',
        payment.id,
        {
          eventId: event.id,
          paymentIntentId: intentId,
          expectedAmountMinor: Number(payment.amount_text),
          payloadAmountMinor: payloadAmount,
          payloadCurrency,
        },
      );
      return { tenantId, outcome: 'mismatch', consumed: false };
    }

    if (payment) {
      const chargeId = chargeIdFrom(obj);
      const paymentMethodId = expandedIdField(obj, 'payment_method');
      const patch: Record<string, unknown> = { source: 'webhook' };
      if (chargeId) patch.providerChargeId = chargeId;
      await db.execute(sql`
        update public.payments
           set status = 'succeeded',
               succeeded_at = now(),
               failure_code = null,
               failure_message = null,
               provider_charge_id = coalesce(${chargeId}, provider_charge_id),
               provider_payment_method_id =
                 coalesce(${paymentMethodId}, provider_payment_method_id),
               metadata = metadata || ${JSON.stringify(patch)}::jsonb
         where id = ${payment.id}
           and status in ('requires_payment', 'processing', 'failed')
      `);
    }

    // Charge_now: the succeeded webhook completes the booking in this
    // same transaction (consume creates the succeeded payments row —
    // ck_payments__target forbids a pre-booking row, M4). A BookingError
    // (expired session, amount drift) is caught INSIDE the transaction
    // so the audit + consume's own marks commit; the orphans sweep
    // owns refunding the taken money from there. Provider faults
    // propagate so the route 500s and Stripe retries.
    let consumed = false;
    if (session && session.status === 'awaiting_payment' && sessionId) {
      try {
        await consumeChargeNowSession(
          asTenantContext({ tenantId, db }),
          sessionId,
          stripe,
        );
        consumed = true;
      } catch (error) {
        if (error instanceof BookingError) {
          await writeSystemAudit(
            db,
            tenantId,
            'payment.session_consume_failed',
            'payment',
            payment?.id ?? null,
            {
              eventId: event.id,
              paymentIntentId: intentId,
              bookingSessionId: sessionId,
              reason: error.message,
            },
          );
        } else {
          throw error;
        }
      }
    }
    return { tenantId, outcome: 'succeeded', consumed };
  }

  if (desired === 'failed' && payment) {
    const lastError = asRecord(obj.last_payment_error);
    const failureCode =
      strField(lastError, 'code') ??
      strField(lastError, 'type') ??
      (event.type === 'payment_intent.canceled'
        ? 'payment_intent_canceled'
        : null);
    const failureMessage =
      strField(lastError, 'message') ?? 'The payment was declined.';
    const patch: Record<string, unknown> = { failureReason: failureMessage };
    await db.execute(sql`
      update public.payments
         set status = 'failed',
             failure_code = ${failureCode},
             failure_message = ${failureMessage},
             metadata = metadata || ${JSON.stringify(patch)}::jsonb
       where id = ${payment.id}
         and status in ('requires_payment', 'processing')
    `);
    // A declined charge_now session deliberately stays
    // awaiting_payment: the client retries with a NEW PaymentIntent
    // on the same session (M4), the hold still owns the slot.
    return { tenantId, outcome: 'failed', consumed: false };
  }

  if (desired === 'requires_action' && payment) {
    await db.execute(sql`
      update public.payments
         set metadata = metadata || ${JSON.stringify({
           requiresAction: 'send_payment_link',
           requires_payment_link: true,
         })}::jsonb
       where id = ${payment.id}
         and status in ('requires_payment', 'processing')
    `);
    return { tenantId, outcome: 'requires_action', consumed: false };
  }

  return { tenantId, outcome: 'noop', consumed: false };
}

// ---------------------------------------------------------------------
// setup_intent.succeeded — save_card confirmation (M4). prepareSaveCard
// creates the SetupIntent WITHOUT appointment metadata (the port's
// createSetupIntent carries no metadata), so resolution rides the
// Stripe Customer: customer → client (clients.stripe_customer_id) →
// that client's earliest pending appointment. A metadata
// appointment_id, when a future producer sets one, wins outright.

export interface ApplySetupIntentResult {
  applied: boolean;
  tenantId: string | null;
  appointmentId: string | null;
}

export async function applySetupIntentEvent(
  db: Tx,
  event: NormalizedStripeEvent,
): Promise<ApplySetupIntentResult> {
  if (event.type !== 'setup_intent.succeeded') {
    return { applied: false, tenantId: null, appointmentId: null };
  }
  const obj = event.data.object;
  const metadata = metadataMap(obj);
  const paymentMethodId = expandedIdField(obj, 'payment_method');
  const card = asRecord(asRecord(obj.payment_method_details).card);
  const brand = strField(card, 'brand');
  const last4 = strField(card, 'last4');
  const expMonth = numField(card, 'exp_month');
  const expYear = numField(card, 'exp_year');

  let tenantId: string | null = null;
  let appointmentId: string | null = null;
  let customerId = expandedIdField(obj, 'customer');
  let clientId: string | null = null;

  const metaAppointmentId = metadata.appointment_id ?? null;
  if (metaAppointmentId) {
    const rows = (await db.execute(sql`
      select a.id::text as id, a.tenant_id::text as tenant_id,
             a.client_id::text as client_id, c.stripe_customer_id
        from public.appointments a
        join public.clients c
          on c.id = a.client_id and c.tenant_id = a.tenant_id
       where a.id = ${metaAppointmentId} limit 1
    `)) as unknown as Array<{
      id: string;
      tenant_id: string;
      client_id: string;
      stripe_customer_id: string | null;
    }>;
    const row = rows[0];
    if (row) {
      appointmentId = row.id;
      tenantId = row.tenant_id;
      clientId = row.client_id;
      customerId ??= row.stripe_customer_id;
    }
  }

  if (!tenantId) {
    tenantId = await findTenantIdByStripeAccount(db, event.accountId);
  }

  if (!appointmentId) {
    // Customer → client (tenant-pinned when the account resolved).
    const clientRows = (await db.execute(sql`
      select id::text as id, tenant_id::text as tenant_id, stripe_customer_id
        from public.clients
       where stripe_customer_id = ${customerId ?? ''}
         ${tenantId ? sql`and tenant_id = ${tenantId}` : sql``}
       order by created_at asc
       limit 1
    `)) as unknown as Array<{
      id: string;
      tenant_id: string;
      stripe_customer_id: string | null;
    }>;
    const client = customerId ? clientRows[0] : undefined;
    if (client) {
      clientId = client.id;
      tenantId = client.tenant_id;
      customerId ??= client.stripe_customer_id;
    }
  }

  if (!appointmentId && tenantId && clientId) {
    const rows = (await db.execute(sql`
      select id::text as id
        from public.appointments
       where tenant_id = ${tenantId} and client_id = ${clientId}
         and status = 'pending'
       order by created_at asc, id asc
       limit 1
    `)) as unknown as Array<{ id: string }>;
    appointmentId = rows[0]?.id ?? null;
  }

  if (!tenantId || !appointmentId || !paymentMethodId) {
    return { applied: false, tenantId, appointmentId };
  }

  await applySetupSucceeded(asTenantContext({ tenantId, db }), {
    appointmentId,
    customerId: customerId ?? '',
    paymentMethodId,
    brand,
    last4,
    expMonth,
    expYear,
  });
  return { applied: true, tenantId, appointmentId };
}

// ---------------------------------------------------------------------
// account.updated — Connect state (M3 connect.applyAccountUpdated).
// Its currency-mismatch audit is written BEFORE its throw, so
// catching the BookingError inside this transaction keeps the audit
// and answers 200 no-op (flags untouched).

export async function applyAccountUpdatedEvent(
  db: Tx,
  event: NormalizedStripeEvent,
): Promise<{ tenantId: string | null; mismatch: boolean }> {
  const obj = event.data.object;
  const accountId = strField(obj, 'id') ?? event.accountId;
  if (!accountId || event.type !== 'account.updated') {
    return { tenantId: null, mismatch: false };
  }
  const tenantId = await findTenantIdByStripeAccount(db, accountId);
  if (!tenantId) return { tenantId: null, mismatch: false };

  const requirements = asRecord(obj.requirements);
  const currently = Array.isArray(requirements.currently_due)
    ? requirements.currently_due.filter(
        (item): item is string => typeof item === 'string',
      )
    : [];
  const pastDue = Array.isArray(requirements.past_due)
    ? requirements.past_due.filter(
        (item): item is string => typeof item === 'string',
      )
    : [];
  const mergedRequirements = [
    ...currently,
    ...pastDue.filter((item) => !currently.includes(item)),
  ];
  const capabilities = asRecord(obj.capabilities);
  const capabilitiesNow: string[] = [];
  const capabilitiesPending: string[] = [];
  for (const [name, status] of Object.entries(capabilities)) {
    if (status === 'active') capabilitiesNow.push(name);
    else if (status === 'pending') capabilitiesPending.push(name);
  }

  try {
    await applyAccountUpdated(
      { tenantId, db },
      {
        accountId,
        chargesEnabled: obj.charges_enabled === true,
        payoutsEnabled: obj.payouts_enabled === true,
        requirements: mergedRequirements,
        currency: strField(obj, 'default_currency'),
        capabilitiesNow,
        capabilitiesPending,
      },
    );
    return { tenantId, mismatch: false };
  } catch (error) {
    if (error instanceof BookingError && error.code === 'CONFLICT') {
      return { tenantId, mismatch: true };
    }
    throw error;
  }
}

// ---------------------------------------------------------------------
// payout.paid — Phase 9 simplification (documented): the payout
// object carries no PaymentIntent ids, so attach the payout id to
// the tenant's succeeded payments in the trailing 30-day window
// (currency-matched, bounded 500, oldest first). payouts.sync is
// authoritative: it overwrites with the intent-mapped payout id.

export async function applyPayoutEvent(
  db: Tx,
  event: NormalizedStripeEvent,
): Promise<{
  tenantId: string | null;
  payoutId: string | null;
  attached: number;
}> {
  const obj = event.data.object;
  const payoutId = strField(obj, 'id');
  if (!payoutId || event.type !== 'payout.paid') {
    return { tenantId: null, payoutId, attached: 0 };
  }
  const tenantId = await findTenantIdByStripeAccount(db, event.accountId);
  if (!tenantId) return { tenantId: null, payoutId, attached: 0 };
  const currency = strField(obj, 'currency')?.toUpperCase() ?? null;

  const rows = (await db.execute(sql`
    update public.payments p
       set provider_payout_id = ${payoutId},
           metadata = p.metadata || ${JSON.stringify({ payoutId })}::jsonb
     where p.id in (
       select id from public.payments
        where tenant_id = ${tenantId}
          and status = 'succeeded'
          and provider_payout_id is null
          ${currency ? sql`and currency = ${currency}` : sql``}
          and succeeded_at >= now() - interval '30 days'
        order by succeeded_at asc, id asc
        limit 500
     )
    returning p.id::text as id
  `)) as unknown as Array<{ id: string }>;
  return { tenantId, payoutId, attached: rows.length };
}

// ---------------------------------------------------------------------
// charge.dispute.created — audit + payment metadata flag (arch §10).
// Phase 9 minimal: no business email (no dispute template ships this
// phase); the audit row + metadata.dispute flag are the drawer/sales
// visible record until a notification leg lands.

export async function applyDisputeEvent(
  db: Tx,
  event: NormalizedStripeEvent,
): Promise<{
  tenantId: string | null;
  paymentId: string | null;
  disputeId: string | null;
}> {
  const obj = event.data.object;
  const disputeId = strField(obj, 'id');
  const chargeId = strField(obj, 'charge');
  const paymentIntentId = strField(obj, 'payment_intent');
  const reason = strField(obj, 'reason');
  const amountMinor = numField(obj, 'amount');

  let payment: { id: string; tenant_id: string } | null = null;
  if (chargeId) {
    const rows = (await db.execute(sql`
      select id::text as id, tenant_id::text as tenant_id
        from public.payments where provider_charge_id = ${chargeId} limit 1
    `)) as unknown as Array<{ id: string; tenant_id: string }>;
    payment = rows[0] ?? null;
  }
  if (!payment && paymentIntentId) {
    const rows = (await db.execute(sql`
      select id::text as id, tenant_id::text as tenant_id
        from public.payments
       where provider_payment_intent_id = ${paymentIntentId}
       limit 1
    `)) as unknown as Array<{ id: string; tenant_id: string }>;
    payment = rows[0] ?? null;
  }

  const tenantId =
    payment?.tenant_id ??
    (await findTenantIdByStripeAccount(db, event.accountId));
  if (!tenantId) return { tenantId: null, paymentId: null, disputeId };

  if (payment) {
    await db.execute(sql`
      update public.payments
         set metadata = metadata || ${JSON.stringify({
           dispute: true,
           disputeId,
           disputeReason: reason,
         })}::jsonb
       where id = ${payment.id}
    `);
  }
  await writeSystemAudit(
    db,
    tenantId,
    'payment.dispute',
    'payment',
    payment?.id ?? null,
    {
      disputeId,
      chargeId,
      paymentIntentId,
      reason,
      amountMinor,
      currency: strField(obj, 'currency'),
    },
  );
  return { tenantId, paymentId: payment?.id ?? null, disputeId };
}
