import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { asTenantContext } from '../booking/context';
import { BookingError } from '../booking/errors';
import type { Tx } from '../tenancy/context';
import { consumeChargeNowSession } from './bookingPayment';
import type { RecentPaymentIntent, StripePort } from './port';
import { findTenantIdByStripeAccount, writeSystemAudit } from './webhook';

// Ops sweeps (Phase 9 M7, arch 06 §8): payments.orphans (hourly),
// payouts.sync (daily), payments.reconcile (daily). All run on the
// job runner's privileged transaction; provider calls inside the tx
// follow the charge_fee precedent (locks held across the call,
// idempotency keys make retries safe). The jobs are idempotent:
// orphans never double-refund (audit + refunds-row guards), payout
// attach overwrites with the intent-mapped id, reconcile only flags.

// money-15 caveat: Stripe payout amounts are NET of Stripe fees, so
// Σ gross payments will not equal a live payout amount until a
// fee-aware leg lands — the mismatch audit is the Phase 9 record of
// that gap (fake-port tests seed payout == Σ payments).

const DAY_MS = 24 * 60 * 60 * 1000;
const ORPHAN_WINDOW_MS = DAY_MS;
const PAYOUT_WINDOW_MS = 30 * DAY_MS;
const RECONCILE_WINDOW_MS = DAY_MS;
const BATCH_LIMIT = 500;
const TENANT_LIMIT = 100;

function isoDaysAgo(ms: number): string {
  return Temporal.Now.instant()
    .subtract({ milliseconds: Math.round(ms) })
    .toString();
}

async function paymentRowByIntentId(
  db: Tx,
  intentId: string,
): Promise<{ id: string; tenant_id: string } | null> {
  const rows = (await db.execute(sql`
    select id::text as id, tenant_id::text as tenant_id
      from public.payments
     where provider_payment_intent_id = ${intentId}
     limit 1
  `)) as unknown as Array<{ id: string; tenant_id: string }>;
  return rows[0] ?? null;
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

async function tenantExists(db: Tx, tenantId: string): Promise<boolean> {
  const rows = (await db.execute(sql`
    select 1 as hit from public.tenants where id = ${tenantId} limit 1
  `)) as unknown as Array<{ hit: number }>;
  return rows.length > 0;
}

// ---------------------------------------------------------------------
// payments.orphans: a succeeded PaymentIntent with no payments row
// is money taken with no booking record — complete it by metadata
// (consume the charge_now session) or refund it. Never double-refund:
// the orphan_refunded audit (keyed by intent id in metadata) and any
// succeeded refunds row for the intent both guard the port call.

export interface OrphansSweepResult {
  scanned: number;
  consumed: number;
  refunded: number;
  alreadyRefunded: number;
  skipped: number;
}

async function refundOrphanIntent(
  db: Tx,
  stripe: StripePort,
  intent: RecentPaymentIntent,
  tenantId: string,
  reason: string,
): Promise<'refunded' | 'already_refunded'> {
  const audited = (await db.execute(sql`
    select 1 as hit from public.audit_log
     where tenant_id = ${tenantId}
       and action = 'payment.orphan_refunded'
       and metadata ->> 'paymentIntentId' = ${intent.id}
     limit 1
  `)) as unknown as Array<{ hit: number }>;
  if (audited[0]) return 'already_refunded';

  const refundedRows = (await db.execute(sql`
    select coalesce(sum(r.amount_minor), 0)::text as total_text
      from public.refunds r
      join public.payments p on p.id = r.payment_id
     where p.provider_payment_intent_id = ${intent.id}
       and r.status = 'succeeded'
  `)) as unknown as Array<{ total_text: string }>;
  if (Number(refundedRows[0]?.total_text ?? '0') >= intent.amountMinor) {
    return 'already_refunded';
  }

  const refund = await stripe.createRefund({
    paymentIntentId: intent.id,
    amountMinor: intent.amountMinor,
    metadata: { tenant_id: tenantId, reason: 'orphan_sweep' },
  });
  await writeSystemAudit(db, tenantId, 'payment.orphan_refunded', null, null, {
    paymentIntentId: intent.id,
    amountMinor: intent.amountMinor,
    currency: intent.currency,
    providerRefundId: refund.refundId,
    reason,
  });
  return 'refunded';
}

export async function sweepOrphanPayments(
  db: Tx,
  stripe: StripePort,
): Promise<OrphansSweepResult> {
  const intents = await stripe.listRecentPaymentIntents(
    isoDaysAgo(ORPHAN_WINDOW_MS),
  );
  const result: OrphansSweepResult = {
    scanned: intents.length,
    consumed: 0,
    refunded: 0,
    alreadyRefunded: 0,
    skipped: 0,
  };

  for (const intent of intents) {
    if (intent.status !== 'succeeded') continue;
    if (await paymentRowByIntentId(db, intent.id)) {
      result.skipped += 1;
      continue;
    }

    const metaTenantId = intent.metadata.tenant_id ?? null;
    const sessionId = intent.metadata.booking_session_id ?? null;
    let session: { id: string; tenant_id: string; status: string } | null =
      null;
    if (sessionId) {
      const rows = (await db.execute(sql`
        select id::text as id, tenant_id::text as tenant_id, status
          from public.booking_payment_sessions
         where id = ${sessionId}
         limit 1
      `)) as unknown as Array<{
        id: string;
        tenant_id: string;
        status: string;
      }>;
      session = rows[0] ?? null;
    }

    if (session) {
      // Session row is the tenant source of truth; metadata claiming
      // another tenant audits and is left for ops, never refunded on
      // a guess.
      if (metaTenantId && metaTenantId !== session.tenant_id) {
        await writeSystemAudit(
          db,
          session.tenant_id,
          'payment.webhook_tenant_mismatch',
          null,
          null,
          {
            paymentIntentId: intent.id,
            metadataTenantId: metaTenantId,
            resolvedTenantId: session.tenant_id,
            source: 'payments.orphans',
          },
        );
        result.skipped += 1;
        continue;
      }
      if (session.status === 'consumed') {
        result.skipped += 1;
        continue;
      }
      try {
        await consumeChargeNowSession(
          asTenantContext({ tenantId: session.tenant_id, db }),
          session.id,
          stripe,
        );
        result.consumed += 1;
        continue;
      } catch (error) {
        if (!(error instanceof BookingError)) throw error;
        // Booking can no longer complete (expired session etc.): the
        // money goes back via the shared refund guard.
        const outcome = await refundOrphanIntent(
          db,
          stripe,
          intent,
          session.tenant_id,
          `session_consume_failed: ${error.message}`,
        );
        if (outcome === 'refunded') result.refunded += 1;
        else result.alreadyRefunded += 1;
        continue;
      }
    }

    // No session to complete: refund under the metadata tenant when
    // it resolves and agrees with the intent's account (when known).
    // An unattributable orphan is skipped (nothing to audit under) —
    // reconcile counts it.
    if (!metaTenantId || !(await tenantExists(db, metaTenantId))) {
      result.skipped += 1;
      continue;
    }
    if (intent.accountId) {
      const storedAccount = await tenantStripeAccountId(db, metaTenantId);
      if (storedAccount && storedAccount !== intent.accountId) {
        await writeSystemAudit(
          db,
          metaTenantId,
          'payment.webhook_tenant_mismatch',
          null,
          null,
          {
            paymentIntentId: intent.id,
            accountId: intent.accountId,
            storedStripeAccountId: storedAccount,
            source: 'payments.orphans',
          },
        );
        result.skipped += 1;
        continue;
      }
    }
    const outcome = await refundOrphanIntent(
      db,
      stripe,
      intent,
      metaTenantId,
      'no_payment_row',
    );
    if (outcome === 'refunded') result.refunded += 1;
    else result.alreadyRefunded += 1;
  }
  return result;
}

// ---------------------------------------------------------------------
// payouts.sync: per tenant with a connected account, attach each
// payout id to its payments by PaymentIntent id (authoritative over
// the payout.paid webhook's window attach) and audit any payout
// whose amount disagrees with the Σ of attached payments.

export interface PayoutsSyncResult {
  tenants: number;
  payouts: number;
  attached: number;
  mismatches: number;
}

export async function syncPayouts(
  db: Tx,
  stripe: StripePort,
): Promise<PayoutsSyncResult> {
  const tenantRows = (await db.execute(sql`
    select id::text as id, stripe_account_id
      from public.tenants
     where stripe_account_id is not null
     order by id asc
     limit ${TENANT_LIMIT}
  `)) as unknown as Array<{ id: string; stripe_account_id: string }>;
  const result: PayoutsSyncResult = {
    tenants: tenantRows.length,
    payouts: 0,
    attached: 0,
    mismatches: 0,
  };
  const sinceISO = isoDaysAgo(PAYOUT_WINDOW_MS);

  for (const tenant of tenantRows) {
    const payouts = await stripe.listRecentPayouts(
      tenant.stripe_account_id,
      sinceISO,
    );
    for (const payout of payouts) {
      result.payouts += 1;
      const intentIds = await stripe.listPayoutTransactions(
        payout.payoutId,
        tenant.stripe_account_id,
      );
      let matchedSumMinor = 0;
      let matchedCount = 0;
      for (const intentId of intentIds.slice(0, BATCH_LIMIT)) {
        const rows = (await db.execute(sql`
          select id::text as id, amount_minor::text as amount_text
            from public.payments
           where provider_payment_intent_id = ${intentId}
             and tenant_id = ${tenant.id}
           limit 1
        `)) as unknown as Array<{ id: string; amount_text: string }>;
        const payment = rows[0];
        if (!payment) continue;
        await db.execute(sql`
          update public.payments
             set provider_payout_id = ${payout.payoutId},
                 metadata = metadata || ${JSON.stringify({
                   payoutId: payout.payoutId,
                 })}::jsonb
           where id = ${payment.id} and tenant_id = ${tenant.id}
        `);
        matchedCount += 1;
        matchedSumMinor += Number(payment.amount_text);
        result.attached += 1;
      }
      if (matchedSumMinor !== payout.amountMinor) {
        result.mismatches += 1;
        await writeSystemAudit(db, tenant.id, 'payout.mismatch', null, null, {
          payoutId: payout.payoutId,
          expected: payout.amountMinor,
          found: matchedSumMinor,
          intentCount: intentIds.length,
          matchedCount,
        });
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------
// payments.reconcile (data-only Phase 9): flag succeeded payments
// newer than 24h whose Stripe object no longer resolves, count
// succeeded orphan intents, and audit the per-tenant summary.

export interface ReconcileResult {
  tenants: number;
  checked: number;
  flagged: number;
  orphans: number;
}

export async function reconcilePayments(
  db: Tx,
  stripe: StripePort,
): Promise<ReconcileResult> {
  const sinceISO = isoDaysAgo(RECONCILE_WINDOW_MS);
  const recentIntents = (
    await stripe.listRecentPaymentIntents(sinceISO)
  ).filter((intent) => intent.status === 'succeeded');
  const orphanTenantIds: string[] = [];
  for (const intent of recentIntents) {
    if (!(await paymentRowByIntentId(db, intent.id))) {
      const tenantId = intent.metadata.tenant_id ?? null;
      if (tenantId) orphanTenantIds.push(tenantId);
    }
  }

  const tenantRows = (await db.execute(sql`
    select id::text as id from public.tenants
     order by id asc
     limit ${TENANT_LIMIT}
  `)) as unknown as Array<{ id: string }>;
  const result: ReconcileResult = {
    tenants: tenantRows.length,
    checked: 0,
    flagged: 0,
    orphans: orphanTenantIds.length,
  };

  for (const tenant of tenantRows) {
    const payRows = (await db.execute(sql`
      select id::text as id, provider_payment_intent_id
        from public.payments
       where tenant_id = ${tenant.id}
         and status = 'succeeded'
         and provider = 'stripe'
         and provider_payment_intent_id is not null
         and succeeded_at >= now() - interval '24 hours'
       order by succeeded_at asc, id asc
       limit ${BATCH_LIMIT}
    `)) as unknown as Array<{ id: string; provider_payment_intent_id: string }>;
    let flaggedCount = 0;
    for (const payment of payRows) {
      result.checked += 1;
      try {
        await stripe.retrievePaymentIntent(payment.provider_payment_intent_id);
      } catch {
        flaggedCount += 1;
        await db.execute(sql`
          update public.payments
             set metadata = metadata || ${JSON.stringify({
               reconcile_flag: true,
             })}::jsonb
           where id = ${payment.id} and tenant_id = ${tenant.id}
        `);
      }
    }
    result.flagged += flaggedCount;
    await writeSystemAudit(
      db,
      tenant.id,
      'payments.reconcile',
      'tenant',
      tenant.id,
      {
        checkedCount: payRows.length,
        flaggedCount,
        orphanCount: orphanTenantIds.filter((id) => id === tenant.id).length,
      },
    );
  }
  return result;
}

// Re-exported for handlers that resolve a tenant mid-sweep.
export { findTenantIdByStripeAccount };
