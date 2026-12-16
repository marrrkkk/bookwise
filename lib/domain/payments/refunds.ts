import { sql } from 'drizzle-orm';
import { BookingError } from '../booking/errors';
import { emitOutbox } from '@/lib/jobs/enqueue';
import type { TenantContext } from '../tenancy/context';
import type { StripePort } from './port';

// Refunds + shift/payout reads (Phase 9 M5, arch 06 §6, workflow §4.6).
// Refunds are append-only rows; payments.refunded_amount_minor is
// domain-maintained (no 0040 trigger maintains it). The settled-payment
// trigger (0040) forbids status/amount/intent changes on a succeeded
// payment, so refunding updates ONLY refunded_amount_minor — the
// payment row keeps status 'succeeded' and each refund is visible via
// its own row + the visit status recompute below (shortcut: payment
// status stays succeeded until a migration relaxes that trigger).
// A provider failure inserts the 'failed' refund row and rethrows: the
// caller must catch that throw INSIDE its transaction (the handler
// does) or the failed row rolls back with everything else.

const MAX_MINOR = 1_000_000_000_000;

export interface RefundResult {
  refundId: string;
  status: string;
  providerRefundId: string | null;
}

interface PaymentRow {
  id: string;
  visit_id: string | null;
  status: string;
  provider: string;
  amount_text: string;
  refunded_text: string;
  provider_payment_intent_id: string | null;
}

export async function refundPayment(
  ctx: TenantContext,
  input: {
    paymentId: string;
    amountMinor: number;
    reason?: string | null;
    stripe: StripePort;
  },
): Promise<RefundResult> {
  if (
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor <= 0 ||
    input.amountMinor > MAX_MINOR
  ) {
    throw new BookingError('VALIDATION', 'Enter a valid refund amount.');
  }
  const rows = (await ctx.db.execute(sql`
    select id::text as id, visit_id::text as visit_id, status::text as status,
           provider::text as provider, amount_minor::text as amount_text,
           refunded_amount_minor::text as refunded_text, provider_payment_intent_id
      from public.payments
     where id = ${input.paymentId} and tenant_id = ${ctx.tenantId}
     limit 1 for update
  `)) as unknown as PaymentRow[];
  const payment = rows[0];
  if (!payment)
    throw new BookingError('NOT_FOUND', 'Payment not found in this workspace.');
  if (
    payment.status !== 'succeeded' &&
    payment.status !== 'partially_refunded'
  ) {
    throw new BookingError(
      'CONFLICT',
      'Only a completed payment can be refunded.',
    );
  }

  const refundedRows = (await ctx.db.execute(sql`
    select coalesce(sum(amount_minor), 0)::text as total_text
      from public.refunds
     where payment_id = ${payment.id} and tenant_id = ${ctx.tenantId}
       and status = 'succeeded'
  `)) as unknown as Array<{ total_text: string }>;
  const alreadyRefundedMinor = Number(refundedRows[0]?.total_text ?? '0');
  const amountMinor = Number(payment.amount_text);
  if (input.amountMinor > amountMinor - alreadyRefundedMinor) {
    throw new BookingError(
      'VALIDATION',
      'That refund exceeds what is left on this payment.',
    );
  }

  let refundStatus: string;
  let providerRefundId: string | null = null;
  if (payment.provider === 'stripe') {
    if (!payment.provider_payment_intent_id) {
      throw new BookingError(
        'CONFLICT',
        'This payment has no provider reference to refund.',
      );
    }
    try {
      const created = await input.stripe.createRefund({
        paymentIntentId: payment.provider_payment_intent_id,
        amountMinor: input.amountMinor,
        metadata: { tenant_id: ctx.tenantId, payment_id: payment.id },
      });
      providerRefundId = created.refundId;
      refundStatus = created.status === 'succeeded' ? 'succeeded' : 'pending';
    } catch (error) {
      await ctx.db.execute(sql`
        insert into public.refunds (
          tenant_id, payment_id, amount_minor, reason, status, created_by
        ) values (
          ${ctx.tenantId}, ${payment.id}, ${input.amountMinor},
          ${input.reason?.trim() ? input.reason.trim() : null},
          'failed', ${ctx.memberId ?? null}
        )
      `);
      throw error;
    }
  } else {
    refundStatus = 'succeeded';
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.refunds (
      tenant_id, payment_id, amount_minor, reason, status,
      provider_refund_id, created_by, succeeded_at
    ) values (
      ${ctx.tenantId}, ${payment.id}, ${input.amountMinor},
      ${input.reason?.trim() ? input.reason.trim() : null}, ${refundStatus},
      ${providerRefundId}, ${ctx.memberId ?? null},
      ${refundStatus === 'succeeded' ? sql`now()` : sql`null`}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const refundId = inserted[0]?.id;
  if (!refundId) throw new Error('refundPayment: insert returned no row');

  if (refundStatus === 'succeeded') {
    await ctx.db.execute(sql`
      update public.payments
         set refunded_amount_minor = ${alreadyRefundedMinor + input.amountMinor}
       where id = ${payment.id} and tenant_id = ${ctx.tenantId}
    `);

    if (payment.visit_id) {
      const visitRows = (await ctx.db.execute(sql`
        select status::text as status from public.visits
         where id = ${payment.visit_id} and tenant_id = ${ctx.tenantId} limit 1
      `)) as unknown as Array<{ status: string }>;
      const visitStatus = visitRows[0]?.status;
      if (
        visitStatus === 'finalised' ||
        visitStatus === 'partially_refunded' ||
        visitStatus === 'refunded'
      ) {
        const sums = (await ctx.db.execute(sql`
          select
            (select coalesce(sum(r.amount_minor), 0) from public.refunds r
               join public.payments p on p.id = r.payment_id
              where p.visit_id = ${payment.visit_id} and p.tenant_id = ${ctx.tenantId}
                and r.tenant_id = ${ctx.tenantId} and r.status = 'succeeded')::text as refunded_text,
            (select coalesce(sum(amount_minor), 0) from public.payments
              where visit_id = ${payment.visit_id} and tenant_id = ${ctx.tenantId}
                and status in ('succeeded', 'partially_refunded', 'refunded'))::text as payments_text
        `)) as unknown as Array<{
          refunded_text: string;
          payments_text: string;
        }>;
        const refundedMinor = Number(sums[0]?.refunded_text ?? '0');
        const paymentsMinor = Number(sums[0]?.payments_text ?? '0');
        if (refundedMinor > 0 && paymentsMinor > 0) {
          const nextStatus =
            refundedMinor >= paymentsMinor ? 'refunded' : 'partially_refunded';
          await ctx.db.execute(sql`
            update public.visits set status = ${nextStatus}
             where id = ${payment.visit_id} and tenant_id = ${ctx.tenantId}
          `);
        }
      }
    }
  }

  await emitOutbox(ctx.db, {
    tenantId: ctx.tenantId,
    type: 'refund.created',
    aggregateId: refundId,
    payload: {
      refundId,
      paymentId: payment.id,
      visitId: payment.visit_id,
      amountMinor: input.amountMinor,
      status: refundStatus,
    },
  });

  return { refundId, status: refundStatus, providerRefundId };
}

export interface ShiftReportGroup {
  key: string;
  label: string;
  count: number;
  amountMinor: number;
}

export interface ShiftReport {
  date: string;
  currency: string;
  groups: ShiftReportGroup[];
  totalMinor: number;
  count: number;
}

// Today's taken payments in the tenant timezone (workflow §5 shift
// strip): manual-provider rows group as 'manual' (cash/t terminal),
// stripe rows by method. Gross succeeded amounts; refunds are their
// own rows and are not netted here.
export async function getShiftReport(
  ctx: TenantContext,
  input: { dateISO: string; locationId?: string | null },
): Promise<ShiftReport> {
  const tenantRows = (await ctx.db.execute(sql`
    select currency::text as currency, timezone from public.tenants
     where id = ${ctx.tenantId} limit 1
  `)) as unknown as Array<{ currency: string; timezone: string }>;
  const tenant = tenantRows[0];
  if (!tenant) throw new BookingError('NOT_FOUND', 'Workspace not found.');

  const rows = (await ctx.db.execute(sql`
    select
      case when p.provider = 'manual' then 'manual' else p.method::text end as group_key,
      count(*)::int as n,
      coalesce(sum(p.amount_minor), 0)::text as amount_text
      from public.payments p
      left join public.visits v on v.id = p.visit_id and v.tenant_id = p.tenant_id
      left join public.appointments a on a.id = p.appointment_id and a.tenant_id = p.tenant_id
     where p.tenant_id = ${ctx.tenantId}
       and p.status in ('succeeded', 'partially_refunded')
       and p.succeeded_at is not null
       and (p.succeeded_at at time zone ${tenant.timezone})::date = ${input.dateISO}::date
       ${input.locationId ? sql`and coalesce(v.location_id, a.location_id) = ${input.locationId}` : sql``}
     group by group_key
     order by group_key asc
  `)) as unknown as Array<{
    group_key: string;
    n: number;
    amount_text: string;
  }>;

  const labels: Record<string, string> = {
    card: 'Card',
    cash: 'Cash',
    other: 'Other',
    manual: 'Manual (cash)',
  };
  const groups: ShiftReportGroup[] = rows.map((row) => ({
    key: row.group_key,
    label: labels[row.group_key] ?? row.group_key,
    count: row.n,
    amountMinor: Number(row.amount_text),
  }));
  return {
    date: input.dateISO,
    currency: tenant.currency.trim(),
    groups,
    totalMinor: groups.reduce((sum, group) => sum + group.amountMinor, 0),
    count: groups.reduce((sum, group) => sum + group.count, 0),
  };
}

export interface PayoutGroup {
  providerPayoutId: string | null;
  label: string;
  count: number;
  amountMinor: number;
  // Phase 9: no payouts table/fetch yet (Phase 10 sync) — every group
  // is unverified against Stripe, including id-carrying ones.
  payoutKnown: boolean;
}

export async function listPayouts(ctx: TenantContext): Promise<PayoutGroup[]> {
  const rows = (await ctx.db.execute(sql`
    select provider_payout_id, count(*)::int as n,
           coalesce(sum(amount_minor), 0)::text as amount_text
      from public.payments
     where tenant_id = ${ctx.tenantId}
       and status in ('succeeded', 'partially_refunded', 'refunded')
     group by provider_payout_id
     order by provider_payout_id nulls last, provider_payout_id asc
  `)) as unknown as Array<{
    provider_payout_id: string | null;
    n: number;
    amount_text: string;
  }>;
  return rows.map((row) => ({
    providerPayoutId: row.provider_payout_id,
    label: row.provider_payout_id ?? 'Unpaid out',
    count: row.n,
    amountMinor: Number(row.amount_text),
    payoutKnown: false,
  }));
}
