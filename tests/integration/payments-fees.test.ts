// Prerequisite: run `npm run db:reset` first (migrations through 0041
// applied). Phase 9 M6 proof for off-session fee charging over the
// real DB with FakeStripePort ONLY: P4 late-cancel fee (row + job in
// the cancel tx → charge succeeds, PI metadata, client fee email
// queued, idempotent re-charge, money-07 settled immutability), P5
// manual outcome without an instrument, forfeit_deposit +
// deposit-instrument fee (deposit metadata, no new PI), P7 no-show
// prompt/charge/waive with auto-charge off and auto-charge on,
// count threshold -> requires_deposit, P8 undo refunds the fee,
// P14/pay-06 decline (failed row + audit + outbox, cancellation
// stands, no client fee email), pay-07 requires_action ->
// send-payment-link flag + audited surrogate link, and the
// no-saved-method manual leg. World pattern mirrors policies.test.ts.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  chargeNoShowFeeHandler,
  completeAppointmentHandler,
  createServiceHandler,
  markNoShowAppointmentHandler,
  sendFeePaymentLinkHandler,
  waiveNoShowFeeHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { cancelAppointment } from '../../lib/domain/booking/manageBooking';
import {
  createPolicyVersion,
  type CreatePolicyVersionFields,
} from '../../lib/domain/booking/policy';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
import {
  chargeFeeById,
  loadLatestFeePayment,
  recordNoShowFeePrompt,
} from '../../lib/domain/payments/fees';
import type { TenantContext } from '../../lib/domain/tenancy/context';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import { maxAttemptsFor } from '../../lib/jobs/backoff';
import {
  JOB_HANDLERS,
  createPaymentsChargeFeeHandler,
} from '../../lib/jobs/handlers';
import { FakeStripePort } from '../../lib/integrations/stripe';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

interface Workspace {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
}

const uniq = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.refunds where tenant_id = ${id}`;
  await sqlDirect`delete from public.payments where tenant_id = ${id}`;
  await sqlDirect`delete from public.notification_deliveries where tenant_id = ${id}`;
  await sqlDirect`delete from public.invoices where tenant_id = ${id}`;
  await sqlDirect`delete from public.visits where tenant_id = ${id}`;
  await sqlDirect`delete from public.booking_payment_sessions where tenant_id = ${id}`;
  await sqlDirect`delete from public.saved_payment_methods where tenant_id = ${id}`;
  await sqlDirect`delete from public.jobs where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  await sqlDirect`alter table public.outbox_events disable trigger tg_outbox_events__append_only`;
  try {
    await sqlDirect`delete from public.outbox_events where tenant_id = ${id}`;
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.outbox_events enable trigger tg_outbox_events__append_only`;
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`fee-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: `fee-owner-${suffix}@example.test`,
      displayName: 'Olivia Owner',
      name: `Fees ${suffix}`,
      timezone: 'UTC',
      currency: 'USD',
      locale: 'en-US',
    }),
  );
  tenantIds.push(result.tenantId);
  const [member] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.members
     where tenant_id = ${result.tenantId} and role = 'owner'
  `;
  const [location] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.locations
     where tenant_id = ${result.tenantId}
  `;
  if (!member || !location) {
    throw new Error('makeWorkspace: owner member/location missing');
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
  };
}

function ownerCtx(ws: Workspace): SessionContext {
  return {
    userId: ws.ownerUserId,
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner',
    actorType: 'member',
  };
}

async function tx<T>(
  ws: Workspace,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  return withTenant(
    {
      tenantId: ws.tenantId,
      memberId: ws.ownerMemberId,
      role: 'owner',
      actorType: 'member',
      userId: ws.ownerUserId,
    },
    fn,
  );
}

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
  date: string;
}

const FEE_POLICY: CreatePolicyVersionFields = {
  freeCancellationHours: 24,
  lateFeeType: 'percent',
  lateFeeValueMinor: null,
  lateFeeValueBps: 5000,
  noShowFeeType: 'fixed',
  noShowFeeValueMinor: 3000,
  noShowFeeValueBps: null,
  freeReschedules: 2,
  rescheduleMinHours: 24,
  termsText:
    'Free cancellation until 24 hours before the appointment. ' +
    'Late cancellations are charged 50% of the appointment price. ' +
    'No-shows are charged a fixed fee of 3000 minor units.',
};

async function setupBookable(ws: Workspace): Promise<BookableWorld> {
  await sqlDirect`
    update public.tenants set min_notice_minutes = 0 where id = ${ws.tenantId}
  `;
  const hours = Object.fromEntries(
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [
      day,
      [['00:00', '23:59']],
    ]),
  );
  await sqlDirect`
    update public.locations
       set hours = ${sqlDirect.json(hours)}
     where id = ${ws.locationId}
  `;
  const created = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  if (!created.ok) {
    throw new Error(`makeService failed: ${created.message}`);
  }
  const [staff] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${ws.ownerMemberId}
  `;
  if (!staff) {
    throw new Error('setupBookable: no staff profile');
  }
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staff.id}, ${created.data.serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staff.id}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  // Fee policy in force before the first booking snapshots it:
  // late = 50% of the 4500 basis (2250), no-show = fixed 3000.
  await withPrivileged(({ db }) =>
    createPolicyVersion({ tenantId: ws.tenantId, db }, FEE_POLICY),
  );
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) {
    throw new Error('setupBookable: no date returned');
  }
  return {
    ...ws,
    serviceId: created.data.serviceId,
    staffId: staff.id,
    date: row.d.slice(0, 10),
  };
}

const atHour = (date: string, hour: number): string =>
  `${date}T${String(hour).padStart(2, '0')}:00:00Z`;

async function book(
  world: BookableWorld,
  startAt: string,
): Promise<{ appointmentId: string; clientId: string }> {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  const result = await withPrivileged(({ db }) =>
    submitBooking(
      { tenantId: world.tenantId, db },
      {
        serviceId: world.serviceId,
        locationId: world.locationId,
        staffId: world.staffId,
        startAt,
        firstName: 'Casey',
        email: `${uniq('fee-client')}@example.test`,
        phone: `+1${suffix}`,
        idempotencyKey: randomUUID(),
      },
    ),
  );
  if (result.outcome !== 'confirmed') {
    throw new Error(`expected confirmed booking, got ${result.outcome}`);
  }
  const [row] = await sqlDirect<Array<{ client_id: string }>>`
    select client_id::text as client_id from public.appointments
     where id = ${result.appointmentId}
  `;
  if (!row) throw new Error('book: appointment row missing');
  return { appointmentId: result.appointmentId, clientId: row.client_id };
}

async function lateWindow(appointmentId: string): Promise<void> {
  await sqlDirect`
    update public.appointments
       set start_at = now() + interval '1 hour',
           end_at = now() + interval '2 hours'
     where id = ${appointmentId}
  `;
}

async function pastWindow(appointmentId: string): Promise<void> {
  await sqlDirect`
    update public.appointments
       set start_at = now() - interval '2 hours',
           end_at = now() - interval '1 hour'
     where id = ${appointmentId}
  `;
}

async function seedSavedMethod(
  ws: BookableWorld,
  clientId: string,
  paymentMethodId: string,
): Promise<void> {
  await sqlDirect`
    insert into public.saved_payment_methods (
      tenant_id, client_id, provider_customer_id,
      provider_payment_method_id, brand, last4, is_default
    )
    values (
      ${ws.tenantId}, ${clientId}, ${`cus_fake_${randomUUID().slice(0, 8)}`},
      ${paymentMethodId}, 'visa', '4242', true
    )
  `;
}

async function seedDeposit(
  ws: BookableWorld,
  appointmentId: string,
  clientId: string,
  amountMinor: number,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.payments (
      tenant_id, client_id, appointment_id, kind, status, method, provider,
      amount_minor, currency, provider_payment_intent_id, succeeded_at
    )
    values (
      ${ws.tenantId}, ${clientId}, ${appointmentId}, 'deposit',
      'succeeded', 'card', 'stripe', ${amountMinor}, 'USD',
      ${`pi_deposit_${randomUUID().slice(0, 12)}`}, now()
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedDeposit: no row');
  return row.id;
}

async function charge(
  ws: BookableWorld,
  paymentId: string,
  stripe: FakeStripePort,
) {
  return withPrivileged(({ db }) =>
    chargeFeeById({ tenantId: ws.tenantId, db }, paymentId, stripe),
  );
}

interface FeeRow {
  id: string;
  kind: string;
  status: string;
  amount_text: string;
  provider_payment_intent_id: string | null;
  failure_code: string | null;
  failure_message: string | null;
  metadata: Record<string, unknown>;
}

async function latestFeeRow(
  ws: BookableWorld,
  appointmentId: string,
): Promise<FeeRow | null> {
  const [row] = await sqlDirect<FeeRow[]>`
    select id::text as id, kind::text as kind, status::text as status,
           amount_minor::text as amount_text, provider_payment_intent_id,
           failure_code, failure_message, metadata
      from public.payments
     where tenant_id = ${ws.tenantId} and appointment_id = ${appointmentId}
       and kind in ('late_cancellation_fee', 'no_show_fee')
     order by created_at desc, id desc
     limit 1
  `;
  return row ?? null;
}

async function countFeeRows(
  ws: BookableWorld,
  appointmentId: string,
): Promise<number> {
  const [row] = await sqlDirect<{ n: number }[]>`
    select count(*)::int as n from public.payments
     where tenant_id = ${ws.tenantId} and appointment_id = ${appointmentId}
       and kind in ('late_cancellation_fee', 'no_show_fee')
  `;
  return row?.n ?? 0;
}

async function clientFlags(ws: BookableWorld, clientId: string) {
  const [row] = await sqlDirect<
    Array<{ no_show_count: number; requires_deposit: boolean; email: string }>
  >`
    select no_show_count, requires_deposit, email::text as email
      from public.clients where id = ${clientId}
  `;
  if (!row) throw new Error('clientFlags: no client row');
  return row;
}

async function markNoShow(
  ws: BookableWorld,
  appointmentId: string,
  stripe: FakeStripePort,
): Promise<void> {
  const result = await markNoShowAppointmentHandler(
    { resolveContext: async () => ownerCtx(ws), stripePort: stripe },
    { appointmentId },
  );
  if (!result.ok) {
    throw new Error(`markNoShow failed: ${result.message}`);
  }
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
  }
}, TIMEOUT);

describe('job registration (money-kind retry cap)', () => {
  it('payments.charge_fee is registered and capped at 3 attempts', () => {
    expect(JOB_HANDLERS['payments.charge_fee']).toBeDefined();
    expect(maxAttemptsFor('payments.charge_fee')).toBe(3);
  });
});

describe('P4 late-cancel fee: row + job in the cancel tx, charge succeeds', () => {
  it(
    '50% fee on the saved card: PI metadata, queued client email, idempotent re-charge, settled row immutable (money-07)',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      const paymentMethodId = `pm_visa_${randomUUID().slice(0, 8)}`;
      await seedSavedMethod(world, booked.clientId, paymentMethodId);
      await lateWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      expect(cancelled.policyOutcome).toEqual({
        kind: 'fee',
        amountMinor: 2250,
        instrument: 'saved_card',
      });
      const feePaymentId = cancelled.feePaymentId;
      expect(feePaymentId).toBeTruthy();

      const opened = await latestFeeRow(world, booked.appointmentId);
      expect(opened?.id).toBe(feePaymentId);
      expect(opened?.kind).toBe('late_cancellation_fee');
      expect(opened?.status).toBe('requires_payment');
      expect(Number(opened?.amount_text)).toBe(2250);
      expect(opened?.metadata.outcome).toBe('fee');

      const [job] = await sqlDirect<Array<{ payload: { paymentId: string } }>>`
        select payload from public.jobs
         where tenant_id = ${world.tenantId}
           and dedupe_key = ${`fee:${feePaymentId}`}
      `;
      expect(job?.payload.paymentId).toBe(feePaymentId);

      const charged = await charge(world, feePaymentId as string, stripe);
      expect(charged).toEqual({ status: 'succeeded' });
      const done = await latestFeeRow(world, booked.appointmentId);
      expect(done?.status).toBe('succeeded');
      expect(done?.provider_payment_intent_id).toMatch(/^pi_fake_/);

      const calls = stripe.callsFor('createPaymentIntent');
      expect(calls).toHaveLength(1);
      const input = calls[0]?.input as {
        offSession?: boolean;
        paymentMethodId?: string;
        metadata?: Record<string, string>;
      };
      expect(input.offSession).toBe(true);
      expect(input.paymentMethodId).toBe(paymentMethodId);
      expect(input.metadata).toEqual({
        tenant_id: world.tenantId,
        appointment_ref: booked.appointmentId,
        payment_id: feePaymentId,
      });

      const flags = await clientFlags(world, booked.clientId);
      const [delivery] = await sqlDirect<
        Array<{ status: string; to_address: string; event: string }>
      >`
        select d.status::text as status, d.to_address, t.event::text as event
          from public.notification_deliveries d
          join public.notification_templates t on t.id = d.template_id
         where d.tenant_id = ${world.tenantId}
           and t.event = 'late_cancellation_fee'
      `;
      expect(delivery?.status).toBe('queued');
      expect(delivery?.to_address).toBe(flags.email);

      // Idempotent: a re-run is a no-op (no second intent).
      const again = await charge(world, feePaymentId as string, stripe);
      expect(again).toEqual({ status: 'succeeded' });
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(1);

      // money-07: a settled payment cannot be edited backwards.
      let settleError: unknown;
      try {
        await tx(world, async (ctx) => {
          await ctx.db.execute(sql`
            update public.payments set status = 'failed'
             where id = ${feePaymentId} and tenant_id = ${world.tenantId}
          `);
        });
      } catch (error) {
        settleError = error;
      }
      expect(settleError).toBeTruthy();
      expect((await latestFeeRow(world, booked.appointmentId))?.status).toBe(
        'succeeded',
      );
    },
    TIMEOUT,
  );
});

describe('P5 manual outcome: no instrument, no charge', () => {
  it(
    'late cancel without card or deposit records manual and opens nothing',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await lateWindow(booked.appointmentId);

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      expect(cancelled.policyOutcome.kind).toBe('manual');
      expect(cancelled.feePaymentId).toBeNull();
      expect(await countFeeRows(world, booked.appointmentId)).toBe(0);

      const [jobs] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.jobs
         where tenant_id = ${world.tenantId} and kind = 'payments.charge_fee'
      `;
      expect(jobs?.n).toBe(0);

      const [audit] = await sqlDirect<
        Array<{ metadata: { outcome: { kind: string } } }>
      >`
        select metadata from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'appointment.cancel'
           and entity_id = ${booked.appointmentId}
      `;
      expect(audit?.metadata.outcome.kind).toBe('manual');
    },
    TIMEOUT,
  );
});

describe('deposit forfeit paths: metadata only, no new charge', () => {
  it(
    'forfeit_deposit (cancel at/after start): deposit marked forfeited, no fee row, no PI',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      const depositId = await seedDeposit(
        world,
        booked.appointmentId,
        booked.clientId,
        2000,
      );
      await sqlDirect`
        update public.appointments
           set start_at = now() - interval '30 minutes'
         where id = ${booked.appointmentId}
      `;
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      expect(cancelled.policyOutcome).toEqual({
        kind: 'forfeit_deposit',
        amountMinor: 2000,
      });
      const [deposit] = await sqlDirect<
        Array<{ metadata: Record<string, unknown> }>
      >`
        select metadata from public.payments where id = ${depositId}
      `;
      expect(deposit?.metadata.forfeited).toBe(true);
      expect(deposit?.metadata.forfeitedAmountMinor).toBe(2000);
      expect(await countFeeRows(world, booked.appointmentId)).toBe(0);
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    'deposit-instrument fee (late, deposit covers part): capped amount forfeited, card untouched',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      const depositId = await seedDeposit(
        world,
        booked.appointmentId,
        booked.clientId,
        1000,
      );
      await lateWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      // Evaluator caps the 2250 fee at the 1000 deposit on file.
      expect(cancelled.policyOutcome).toEqual({
        kind: 'fee',
        amountMinor: 1000,
        instrument: 'deposit',
      });
      const [deposit] = await sqlDirect<
        Array<{ metadata: Record<string, unknown> }>
      >`
        select metadata from public.payments where id = ${depositId}
      `;
      expect(deposit?.metadata.forfeited).toBe(true);
      expect(deposit?.metadata.forfeitedAmountMinor).toBe(1000);
      expect(await countFeeRows(world, booked.appointmentId)).toBe(0);
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);
    },
    TIMEOUT,
  );
});

describe('P7 no-show prompt: auto-charge off derives the prompt, Charge opens the fee', () => {
  it(
    'mark -> no payment row, prompt=true; charge handler -> row + job -> succeeded + client email',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      await pastWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      await markNoShow(world, booked.appointmentId, stripe);
      expect(await countFeeRows(world, booked.appointmentId)).toBe(0);
      expect((await clientFlags(world, booked.clientId)).no_show_count).toBe(1);

      const prompt = await tx(world, (ctx) =>
        recordNoShowFeePrompt(ctx, booked.appointmentId),
      );
      expect(prompt).toEqual({
        prompt: true,
        amountMinor: 3000,
        outcomeKind: 'fee',
      });

      const charged = await chargeNoShowFeeHandler(
        { resolveContext: async () => ownerCtx(world), stripePort: stripe },
        { appointmentId: booked.appointmentId },
      );
      expect(charged.ok).toBe(true);
      if (!charged.ok) throw new Error('charge handler failed');
      expect(charged.data.instrument).toBe('saved_card');
      expect(charged.data.paymentId).toBeTruthy();

      const opened = await latestFeeRow(world, booked.appointmentId);
      expect(opened?.kind).toBe('no_show_fee');
      expect(opened?.status).toBe('requires_payment');
      expect(Number(opened?.amount_text)).toBe(3000);

      const promptAfter = await tx(world, (ctx) =>
        recordNoShowFeePrompt(ctx, booked.appointmentId),
      );
      expect(promptAfter.prompt).toBe(false);

      // Through the registered job-handler shape (runner factory).
      await withPrivileged(async ({ db }) => {
        await createPaymentsChargeFeeHandler(stripe)({
          tenantId: world.tenantId,
          db,
          jobId: randomUUID(),
          kind: 'payments.charge_fee',
          payload: { paymentId: charged.data.paymentId },
          attempt: 0,
        });
      });
      expect((await latestFeeRow(world, booked.appointmentId))?.status).toBe(
        'succeeded',
      );
      const flags = await clientFlags(world, booked.clientId);
      const [delivery] = await sqlDirect<
        Array<{ status: string; to_address: string }>
      >`
        select d.status::text as status, d.to_address
          from public.notification_deliveries d
          join public.notification_templates t on t.id = d.template_id
         where d.tenant_id = ${world.tenantId} and t.event = 'no_show_fee'
      `;
      expect(delivery?.status).toBe('queued');
      expect(delivery?.to_address).toBe(flags.email);
    },
    TIMEOUT,
  );

  it(
    'waive writes the audit, clears the prompt, and is idempotent',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      await pastWindow(booked.appointmentId);
      const stripe = new FakeStripePort();
      await markNoShow(world, booked.appointmentId, stripe);

      const waived = await waiveNoShowFeeHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId },
      );
      expect(waived.ok).toBe(true);
      if (!waived.ok) throw new Error('waive handler failed');
      expect(waived.data.amountMinor).toBe(3000);
      expect(waived.data.alreadyWaived).toBe(false);
      expect(await countFeeRows(world, booked.appointmentId)).toBe(0);

      const [audit] = await sqlDirect<
        Array<{
          metadata: { amountMinor: number; outcome: { kind: string } };
        }>
      >`
        select metadata from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'appointment.no_show_fee_waived'
           and entity_id = ${booked.appointmentId}
      `;
      expect(audit?.metadata.amountMinor).toBe(3000);
      expect(audit?.metadata.outcome.kind).toBe('fee');

      const prompt = await tx(world, (ctx) =>
        recordNoShowFeePrompt(ctx, booked.appointmentId),
      );
      expect(prompt.prompt).toBe(false);

      const again = await waiveNoShowFeeHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId },
      );
      expect(again.ok).toBe(true);
      if (!again.ok) throw new Error('second waive failed');
      expect(again.data.alreadyWaived).toBe(true);
    },
    TIMEOUT,
  );
});

describe('P7 no-show auto-charge on: fee row + job at marking time', () => {
  it(
    'marking opens the fee without a prompt press; the job charges it',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await sqlDirect`
        update public.tenants set auto_charge_no_show_fee = true
         where id = ${world.tenantId}
      `;
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      await pastWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      await markNoShow(world, booked.appointmentId, stripe);
      const opened = await latestFeeRow(world, booked.appointmentId);
      expect(opened?.kind).toBe('no_show_fee');
      expect(opened?.status).toBe('requires_payment');
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);

      const charged = await charge(world, opened?.id as string, stripe);
      expect(charged).toEqual({ status: 'succeeded' });
      const input = stripe.callsFor('createPaymentIntent')[0]?.input as {
        metadata?: Record<string, string>;
      };
      expect(input.metadata?.appointment_ref).toBe(booked.appointmentId);
      expect(input.metadata?.tenant_id).toBe(world.tenantId);
    },
    TIMEOUT,
  );

  it(
    'third no-show flags requires_deposit under the client lock',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await sqlDirect`
        update public.clients set no_show_count = 2
         where id = ${booked.clientId}
      `;
      await pastWindow(booked.appointmentId);
      const stripe = new FakeStripePort();
      await markNoShow(world, booked.appointmentId, stripe);
      const flags = await clientFlags(world, booked.clientId);
      expect(flags.no_show_count).toBe(3);
      expect(flags.requires_deposit).toBe(true);
    },
    TIMEOUT,
  );
});

describe('P8 undo: completed restores status, refunds the fee, decrements the count', () => {
  it(
    'manager complete from no_show refunds the succeeded fee via the port',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await sqlDirect`
        update public.tenants set auto_charge_no_show_fee = true
         where id = ${world.tenantId}
      `;
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      await pastWindow(booked.appointmentId);
      const stripe = new FakeStripePort();
      await markNoShow(world, booked.appointmentId, stripe);

      const opened = await latestFeeRow(world, booked.appointmentId);
      if (!opened)
        throw new Error('fee payment row missing after auto-charge mark');
      const charged = await charge(world, opened.id, stripe);
      expect(charged).toEqual({ status: 'succeeded' });
      expect((await clientFlags(world, booked.clientId)).no_show_count).toBe(1);

      const undone = await completeAppointmentHandler(
        { resolveContext: async () => ownerCtx(world), stripePort: stripe },
        { appointmentId: booked.appointmentId },
      );
      expect(undone.ok).toBe(true);
      if (!undone.ok) throw new Error('undo complete failed');
      expect(undone.data.status).toBe('completed');

      const [appt] = await sqlDirect<Array<{ status: string }>>`
        select status::text as status from public.appointments
         where id = ${booked.appointmentId}
      `;
      expect(appt?.status).toBe('completed');
      expect((await clientFlags(world, booked.clientId)).no_show_count).toBe(0);

      const [refund] = await sqlDirect<
        Array<{ status: string; provider_refund_id: string | null }>
      >`
        select status::text as status, provider_refund_id
          from public.refunds where payment_id = ${opened.id}
      `;
      expect(refund?.status).toBe('succeeded');
      expect(refund?.provider_refund_id).toMatch(/^re_fake_/);
      expect(stripe.callsFor('createRefund')).toHaveLength(1);
    },
    TIMEOUT,
  );
});

describe('P14 / pay-06 declined fee: failed row, business told, cancellation stands', () => {
  it(
    'pm_card_declined: chargeFeeById failed + audit + outbox, no client fee email',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(world, booked.clientId, 'pm_card_declined');
      await lateWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      const feePaymentId = cancelled.feePaymentId as string;

      const result = await charge(world, feePaymentId, stripe);
      expect(result).toEqual({ status: 'failed' });

      const row = await latestFeeRow(world, booked.appointmentId);
      expect(row?.status).toBe('failed');
      expect(row?.failure_code).toBe('requires_payment_method');
      expect(row?.failure_message).toBeTruthy();
      expect(row?.metadata.failureReason).toBeTruthy();

      const [appt] = await sqlDirect<Array<{ status: string }>>`
        select status::text as status from public.appointments
         where id = ${booked.appointmentId}
      `;
      expect(appt?.status).toBe('cancelled');

      const [event] = await sqlDirect<Array<{ payload: unknown }>>`
        select payload from public.outbox_events
         where tenant_id = ${world.tenantId} and type = 'payment.failed'
           and aggregate_id = ${feePaymentId}
      `;
      expect(event).toBeTruthy();

      const [audit] = await sqlDirect<Array<{ action: string }>>`
        select action from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'payment.failed'
           and entity_id = ${feePaymentId}
      `;
      expect(audit?.action).toBe('payment.failed');

      const latest = await withPrivileged(({ db }) =>
        loadLatestFeePayment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(latest?.status).toBe('failed');

      const [deliveries] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n
          from public.notification_deliveries d
          join public.notification_templates t on t.id = d.template_id
         where d.tenant_id = ${world.tenantId}
           and t.event = 'late_cancellation_fee'
      `;
      expect(deliveries?.n).toBe(0);
    },
    TIMEOUT,
  );
});

describe('pay-07 requires_action + manual legs', () => {
  it(
    'requires_action: row stays open with the payment-link flag; send-link handler audits',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(world, booked.clientId, 'pm_card_requires_action');
      await lateWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      const feePaymentId = cancelled.feePaymentId as string;

      const result = await charge(world, feePaymentId, stripe);
      expect(result).toEqual({ status: 'requires_action' });

      const row = await latestFeeRow(world, booked.appointmentId);
      expect(row?.status).toBe('requires_payment');
      expect(row?.metadata.requires_payment_link).toBe(true);
      expect(row?.provider_payment_intent_id).toMatch(/^pi_fake_/);

      const latest = await withPrivileged(({ db }) =>
        loadLatestFeePayment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(latest?.requiresPaymentLink).toBe(true);

      const sent = await sendFeePaymentLinkHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: booked.appointmentId },
      );
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error('send-link handler failed');
      expect(sent.data.token).toBeTruthy();

      const [audit] = await sqlDirect<
        Array<{ metadata: { paymentId: string } }>
      >`
        select metadata from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'appointment.fee_payment_link_sent'
           and entity_id = ${booked.appointmentId}
      `;
      expect(audit?.metadata.paymentId).toBe(feePaymentId);
    },
    TIMEOUT,
  );

  it(
    'saved method deleted before the charge runs: manual, row stays open, no PI',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));
      await seedSavedMethod(
        world,
        booked.clientId,
        `pm_visa_${randomUUID().slice(0, 8)}`,
      );
      await lateWindow(booked.appointmentId);
      const stripe = new FakeStripePort();

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      await sqlDirect`
        update public.saved_payment_methods set deleted_at = now()
         where tenant_id = ${world.tenantId} and client_id = ${booked.clientId}
      `;

      const result = await charge(
        world,
        cancelled.feePaymentId as string,
        stripe,
      );
      expect(result).toEqual({ status: 'manual' });
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);

      const row = await latestFeeRow(world, booked.appointmentId);
      expect(row?.status).toBe('requires_payment');
      expect(row?.metadata.requiresAction).toBe('send_payment_link');
    },
    TIMEOUT,
  );
});
