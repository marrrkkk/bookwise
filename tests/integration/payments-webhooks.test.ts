// Prerequisite: run `npm run db:reset` first (migrations through 0041
// applied). Phase 9 M7 proof over the real DB with FakeStripePort
// ONLY (no live Stripe): signed-fixture webhook delivery through
// handleStripeWebhook — pay-01 bad signature, pay-02 duplicate,
// pay-03 monotonic failed→succeeded (+failed never overwrites
// succeeded), pay-04 orphans complete-or-refund, pay-05
// account.updated reduced capabilities (+ currency mismatch),
// pay-08 orphan sweep never double-refunds, money-15/P18/R10
// payout attach Σ == payout (+ mismatch audit), B9 charge_now
// consume via webhook, B10 save_card setup via webhook, dispute,
// payout.paid window attach. World helpers mirror
// payments-booking.test.ts / checkout.test.ts.
import { createHmac, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createServiceHandler } from '../../lib/actions/handlers';
import { submitBookingHandler } from '../../lib/actions/booking-handlers';
import { handleStripeWebhook } from '../../app/api/webhooks/stripe/route';
import type { SessionContext } from '../../lib/auth/session';
import { getDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import {
  createPaymentsOrphansHandler,
  createPaymentsReconcileHandler,
  createPayoutsSyncHandler,
} from '../../lib/jobs/handlers';
import type { JobHandler, JobKind } from '../../lib/jobs/types';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import { FakeStripePort } from '../../lib/integrations/stripe';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;
const WH_SECRET = 'whsec_m7_test_secret';

interface Workspace {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.refunds where tenant_id = ${id}`;
  await sqlDirect`delete from public.payments where tenant_id = ${id}`;
  await sqlDirect`alter table public.invoices disable trigger tg_invoices__append_only`;
  try {
    await sqlDirect`delete from public.invoices where tenant_id = ${id}`;
  } finally {
    await sqlDirect`alter table public.invoices enable trigger tg_invoices__append_only`;
  }
  await sqlDirect`delete from public.visits where tenant_id = ${id}`;
  await sqlDirect`delete from public.booking_payment_sessions where tenant_id = ${id}`;
  await sqlDirect`delete from public.saved_payment_methods where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`delete from public.audit_log where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `whm7-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Webhooks ${suffix}`,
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

async function ownerStaffProfileId(ws: Workspace): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id from public.staff_profiles sp
     where sp.member_id = ${ws.ownerMemberId}
  `;
  if (!row) throw new Error('ownerStaffProfileId: no profile');
  return row.id;
}

async function makeService(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const result = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
      ...overrides,
    },
  );
  if (!result.ok) throw new Error(`makeService failed: ${result.message}`);
  return result.data.serviceId;
}

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
  date: string;
}

async function setupBookable(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<BookableWorld> {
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
    update public.locations set hours = ${sqlDirect.json(hours)}
     where id = ${ws.locationId}
  `;
  const serviceId = await makeService(ws, overrides);
  const staffId = await ownerStaffProfileId(ws);
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staffId}, ${serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staffId}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) throw new Error('setupBookable: no date returned');
  return { ...ws, serviceId, staffId, date: row.d.slice(0, 10) };
}

const atHour = (date: string, hour: number): string =>
  `${date}T${String(hour).padStart(2, '0')}:00:00Z`;

interface ClientFields {
  firstName: string;
  email: string;
  phone: string;
}

function clientFields(tag: string): ClientFields {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  return {
    firstName: 'Casey',
    email: `${tag}-${uniq('client')}@example.test`,
    phone: `+1${suffix}`,
  };
}

async function setTenantFlags(
  world: Workspace,
  flags: { chargesEnabled: boolean; requireCard?: boolean },
): Promise<void> {
  await sqlDirect`
    update public.tenants
       set charges_enabled = ${flags.chargesEnabled},
           require_card = ${flags.requireCard ?? false}
     where id = ${world.tenantId}
  `;
}

function submitRaw(
  world: BookableWorld,
  fields: ClientFields,
  startAt: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    slug: world.slug,
    serviceId: world.serviceId,
    locationId: world.locationId,
    staffId: world.staffId,
    startAt,
    ...fields,
    idempotencyKey: randomUUID(),
    sessionKey: `pay-${randomUUID().slice(0, 12)}`,
    ...extra,
  };
}

// ---------------------------------------------------------------------
// SQL seeds + webhook delivery helpers.

async function insertClientRow(world: Workspace): Promise<string> {
  const fields = clientFields('seed');
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${world.tenantId}, ${fields.firstName}, ${fields.email}, ${fields.phone})
    returning id::text as id
  `;
  if (!row) throw new Error('insertClientRow: no row');
  return row.id;
}

async function insertAppointmentRow(
  world: Workspace,
  clientId: string,
  opts: { serviceId: string; staffId?: string; status?: string },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor,
      status, source, confirmed_at
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${opts.serviceId},
      ${opts.staffId ?? null}, ${clientId},
      now() - interval '2 hours', now() - interval '1 hour', 'UTC',
      now() - interval '2 hours', now() - interval '1 hour',
      60, 'Seeded Service', 4500,
      ${opts.status ?? 'confirmed'}::public.appointment_status, 'admin', now()
    )
    returning id::text as id
  `;
  if (!row) throw new Error('insertAppointmentRow: no row');
  return row.id;
}

async function insertPaymentRow(
  world: Workspace,
  input: {
    clientId: string;
    appointmentId: string;
    kind?: string;
    status?: string;
    amountMinor?: number;
    intentId?: string | null;
    chargeId?: string | null;
  },
): Promise<string> {
  const kind = input.kind ?? 'no_show_fee';
  const status = input.status ?? 'requires_payment';
  const amountMinor = input.amountMinor ?? 4500;
  const [row] =
    status === 'succeeded'
      ? await sqlDirect<{ id: string }[]>`
          insert into public.payments (
            tenant_id, client_id, appointment_id, kind, status, method,
            provider, amount_minor, currency, provider_payment_intent_id,
            provider_charge_id, metadata, succeeded_at
          )
          values (
            ${world.tenantId}, ${input.clientId}, ${input.appointmentId},
            ${kind}::public.payment_kind, ${status}::public.payment_status,
            'card', 'stripe', ${amountMinor}, 'USD',
            ${input.intentId ?? null}, ${input.chargeId ?? null}, '{}'::jsonb, now()
          )
          returning id::text as id
        `
      : await sqlDirect<{ id: string }[]>`
          insert into public.payments (
            tenant_id, client_id, appointment_id, kind, status, method,
            provider, amount_minor, currency, provider_payment_intent_id,
            provider_charge_id, metadata
          )
          values (
            ${world.tenantId}, ${input.clientId}, ${input.appointmentId},
            ${kind}::public.payment_kind, ${status}::public.payment_status,
            'card', 'stripe', ${amountMinor}, 'USD',
            ${input.intentId ?? null}, ${input.chargeId ?? null}, '{}'::jsonb
          )
          returning id::text as id
        `;
  if (!row) throw new Error('insertPaymentRow: no row');
  return row.id;
}

async function fakeIntent(
  stripe: FakeStripePort,
  amountMinor: number,
  metadata: Record<string, string>,
): Promise<string> {
  const intent = await stripe.createPaymentIntent({
    amountMinor,
    currency: 'USD',
    paymentMethodId: 'pm_card_visa',
    metadata,
  });
  return intent.id;
}

function evtId(): string {
  return `evt_whm7_${randomUUID().slice(0, 8)}`;
}

function signHeader(
  raw: string,
  t: number,
  secret: string = WH_SECRET,
): string {
  const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

interface DeliverResult {
  status: number;
  body: Record<string, unknown>;
}

async function deliverRaw(
  stripe: FakeStripePort,
  raw: string,
  signatureHeader: string,
  opts: { accountId?: string } = {},
): Promise<DeliverResult> {
  const headers: Record<string, string> = {
    'stripe-signature': signatureHeader,
  };
  if (opts.accountId) headers['stripe-account'] = opts.accountId;
  const request = new Request('http://localhost/api/webhooks/stripe', {
    method: 'POST',
    headers,
    body: raw,
  });
  const t = Number(/t=(\d+)/.exec(signatureHeader)?.[1] ?? 0);
  const response = await handleStripeWebhook(request, {
    stripe,
    webhookSecret: WH_SECRET,
    nowSeconds: t > 0 ? t : undefined,
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function deliver(
  stripe: FakeStripePort,
  event: {
    id: string;
    type: string;
    account?: string;
    object: Record<string, unknown>;
  },
  opts: { secret?: string; accountId?: string } = {},
): Promise<DeliverResult> {
  const raw = JSON.stringify({
    id: event.id,
    type: event.type,
    account: event.account,
    livemode: false,
    data: { object: event.object },
  });
  const t = Math.floor(Date.now() / 1000);
  return deliverRaw(stripe, raw, signHeader(raw, t, opts.secret), {
    accountId: opts.accountId,
  });
}

async function runJob(handler: JobHandler, kind: JobKind): Promise<void> {
  await withPrivileged(({ db }) =>
    handler({
      tenantId: null,
      db,
      jobId: randomUUID(),
      kind,
      payload: {},
      attempt: 0,
    }),
  );
}

async function paymentRow(paymentId: string) {
  const [row] = await sqlDirect<
    Array<{
      status: string;
      failure_message: string | null;
      provider_payout_id: string | null;
      metadata: Record<string, unknown>;
    }>
  >`
    select status::text as status, failure_message, provider_payout_id, metadata
      from public.payments where id = ${paymentId}
  `;
  return row ?? null;
}

async function countTable(
  table: 'appointments' | 'payments' | 'saved_payment_methods',
  world: Workspace,
): Promise<number> {
  const [row] = await sqlDirect.unsafe<{ n: number }[]>(
    `select count(*)::int as n from public.${table} where tenant_id = $1`,
    [world.tenantId],
  );
  return row?.n ?? 0;
}

afterAll(async () => {
  try {
    await sqlDirect`delete from public.stripe_events where event_id like 'evt_whm7_%'`;
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

// ---------------------------------------------------------------------

describe('pay-01: bad signature rejected, nothing changes', () => {
  it(
    'wrong-secret signature → 400, payment untouched, no dedupe row; missing secret → 503',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const intentId = await fakeIntent(stripe, 4500, {
        tenant_id: world.tenantId,
      });
      const paymentId = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        intentId,
      });
      const eventId = evtId();

      const bad = await deliver(
        stripe,
        {
          id: eventId,
          type: 'payment_intent.succeeded',
          object: {
            id: intentId,
            status: 'succeeded',
            amount: 4500,
            currency: 'usd',
            metadata: { tenant_id: world.tenantId },
          },
        },
        { secret: 'whsec_wrong' },
      );
      expect(bad.status).toBe(400);
      expect((await paymentRow(paymentId))?.status).toBe('requires_payment');
      const [eventRow] = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.stripe_events where event_id = ${eventId}
      `;
      expect(eventRow?.n ?? 0).toBe(0);

      // Missing configured secret → 503 before any signature work.
      const raw = JSON.stringify({
        id: evtId(),
        type: 'payment_intent.succeeded',
        data: { object: { id: intentId } },
      });
      const t = Math.floor(Date.now() / 1000);
      const request = new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'stripe-signature': signHeader(raw, t) },
        body: raw,
      });
      const unconfigured = await handleStripeWebhook(request, {
        stripe,
        webhookSecret: null,
        nowSeconds: t,
      });
      expect(unconfigured.status).toBe(503);
    },
    TIMEOUT,
  );
});

describe('pay-03: monotonic failed → succeeded; failed never overwrites succeeded', () => {
  it(
    'payment_failed flips open row to failed w/ reason, succeeded then wins, later failed is a no-op',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const intentId = await fakeIntent(stripe, 4500, {
        tenant_id: world.tenantId,
      });
      const paymentId = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        intentId,
      });

      const failed = await deliver(stripe, {
        id: evtId(),
        type: 'payment_intent.payment_failed',
        object: {
          id: intentId,
          status: 'requires_payment_method',
          amount: 4500,
          currency: 'usd',
          metadata: { tenant_id: world.tenantId },
          last_payment_error: {
            code: 'card_declined',
            message: 'Your card was declined.',
          },
        },
      });
      expect(failed.status).toBe(200);
      expect((await paymentRow(paymentId))?.status).toBe('failed');
      expect((await paymentRow(paymentId))?.failure_message).toContain(
        'declined',
      );

      const succeeded = await deliver(stripe, {
        id: evtId(),
        type: 'payment_intent.succeeded',
        object: {
          id: intentId,
          status: 'succeeded',
          amount: 4500,
          currency: 'usd',
          metadata: { tenant_id: world.tenantId },
          payment_method: 'pm_card_visa',
          charges: { data: [{ id: 'ch_whm7_1' }] },
        },
      });
      expect(succeeded.status).toBe(200);
      expect((await paymentRow(paymentId))?.status).toBe('succeeded');

      const lateFailed = await deliver(stripe, {
        id: evtId(),
        type: 'payment_intent.payment_failed',
        object: {
          id: intentId,
          status: 'requires_payment_method',
          amount: 4500,
          currency: 'usd',
          metadata: { tenant_id: world.tenantId },
          last_payment_error: {
            code: 'card_declined',
            message: 'Your card was declined.',
          },
        },
      });
      expect(lateFailed.status).toBe(200);
      expect((await paymentRow(paymentId))?.status).toBe('succeeded');
    },
    TIMEOUT,
  );
});

describe('B9 + pay-02: charge_now webhook consumes session exactly once', () => {
  it(
    'succeeded webhook books + pays; duplicate delivery acks duplicate and writes nothing new',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('b9wh'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      const { sessionId, paymentIntentId } = result.data;
      stripe.markIntentSucceeded(paymentIntentId);

      const eventId = evtId();
      const rawBody = JSON.stringify({
        id: eventId,
        type: 'payment_intent.succeeded',
        livemode: false,
        data: {
          object: {
            id: paymentIntentId,
            status: 'succeeded',
            amount: 2000,
            currency: 'usd',
            metadata: {
              tenant_id: world.tenantId,
              booking_session_id: sessionId,
            },
            payment_method: 'pm_card_visa',
            charges: { data: [{ id: 'ch_whm7_b9' }] },
          },
        },
      });
      const t = Math.floor(Date.now() / 1000);
      const header = signHeader(rawBody, t);

      const first = await deliverRaw(stripe, rawBody, header);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ received: true });
      expect(await countTable('appointments', world)).toBe(1);
      expect(await countTable('payments', world)).toBe(1);

      const [appointment] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.appointments
         where tenant_id = ${world.tenantId}
      `;
      expect(appointment?.status).toBe('confirmed');

      const second = await deliverRaw(stripe, rawBody, header);
      expect(second.status).toBe(200);
      expect(second.body).toEqual({ received: true, duplicate: true });
      expect(await countTable('appointments', world)).toBe(1);
      expect(await countTable('payments', world)).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'expired session: webhook acks + audits consume failure; orphans sweep refunds the taken money',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('expwh'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      const { sessionId, paymentIntentId } = result.data;
      stripe.markIntentSucceeded(paymentIntentId);
      await sqlDirect`
        update public.booking_payment_sessions
           set expires_at = now() - interval '1 minute'
         where id = ${sessionId}
      `;

      const delivered = await deliver(stripe, {
        id: evtId(),
        type: 'payment_intent.succeeded',
        object: {
          id: paymentIntentId,
          status: 'succeeded',
          amount: 2000,
          currency: 'usd',
          metadata: {
            tenant_id: world.tenantId,
            booking_session_id: sessionId,
          },
        },
      });
      expect(delivered.status).toBe(200);
      expect(await countTable('appointments', world)).toBe(0);
      const [session] = await sqlDirect<{ status: string }[]>`
        select status from public.booking_payment_sessions where id = ${sessionId}
      `;
      expect(session?.status).toBe('expired');
      const audits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payment.session_consume_failed'
      `;
      expect(audits[0]?.n ?? 0).toBe(1);

      await runJob(createPaymentsOrphansHandler(stripe), 'payments.orphans');
      expect(stripe.callsFor('createRefund')).toHaveLength(1);
      const refundAudits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payment.orphan_refunded'
           and metadata ->> 'reason' like 'session_consume_failed%'
      `;
      expect(refundAudits[0]?.n ?? 0).toBe(1);
    },
    TIMEOUT,
  );
});

describe('B10: setup_intent.succeeded via webhook confirms pending + saves method', () => {
  it(
    'customer-resolved pending appointment confirms; saved method row; no payment row',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await setTenantFlags(world, { chargesEnabled: true, requireCard: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('b10wh'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'save_card_pending') {
        throw new Error('expected save_card_pending outcome');
      }
      const { appointmentId, setupIntentId, customerId } = result.data;

      const delivered = await deliver(stripe, {
        id: evtId(),
        type: 'setup_intent.succeeded',
        object: {
          id: setupIntentId,
          status: 'succeeded',
          customer: customerId,
          payment_method: 'pm_card_whm7',
          payment_method_details: {
            card: {
              brand: 'visa',
              last4: '4242',
              exp_month: 12,
              exp_year: 2035,
            },
          },
          metadata: {},
        },
      });
      expect(delivered.status).toBe(200);

      const [appointment] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.appointments where id = ${appointmentId}
      `;
      expect(appointment?.status).toBe('confirmed');
      expect(await countTable('saved_payment_methods', world)).toBe(1);
      expect(await countTable('payments', world)).toBe(0);
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);
    },
    TIMEOUT,
  );
});

describe('pay-05: account.updated reduced capabilities + currency mismatch', () => {
  it(
    'persists charges_enabled=false + requirements; EUR mismatch audits and leaves flags untouched',
    async () => {
      const world = await makeWorkspace();
      await sqlDirect`
        update public.tenants set charges_enabled = true where id = ${world.tenantId}
      `;
      const stripe = new FakeStripePort();
      const { accountId } = await stripe.createExpressAccount({
        tenantId: world.tenantId,
        country: 'US',
        email: 'owner@example.test',
      });
      stripe.setAccountState(accountId, {
        chargesEnabled: true,
        payoutsEnabled: true,
        currency: 'USD',
        requirements: [],
      });
      await sqlDirect`
        update public.tenants set stripe_account_id = ${accountId}
         where id = ${world.tenantId}
      `;

      const reduced = await deliver(
        stripe,
        {
          id: evtId(),
          type: 'account.updated',
          object: {
            id: accountId,
            charges_enabled: false,
            payouts_enabled: false,
            requirements: { currently_due: ['external_account'], past_due: [] },
            default_currency: 'USD',
            capabilities: { card_payments: 'pending' },
          },
        },
        { accountId },
      );
      expect(reduced.status).toBe(200);
      const [tenantRaw] = await sqlDirect<
        Array<{ charges_enabled: boolean; req: string }>
      >`
        select charges_enabled, stripe_requirements::text as req
          from public.tenants where id = ${world.tenantId}
      `;
      expect(tenantRaw?.charges_enabled).toBe(false);
      expect(tenantRaw?.req).toContain('external_account');

      await sqlDirect`
        update public.tenants set charges_enabled = true where id = ${world.tenantId}
      `;
      const mismatch = await deliver(
        stripe,
        {
          id: evtId(),
          type: 'account.updated',
          object: {
            id: accountId,
            charges_enabled: false,
            payouts_enabled: false,
            requirements: { currently_due: [], past_due: [] },
            default_currency: 'EUR',
            capabilities: {},
          },
        },
        { accountId },
      );
      expect(mismatch.status).toBe(200);
      const [after] = await sqlDirect<{ charges_enabled: boolean }[]>`
        select charges_enabled from public.tenants where id = ${world.tenantId}
      `;
      expect(after?.charges_enabled).toBe(true);
      const audits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'stripe.account_updated.currency_mismatch'
      `;
      expect(audits[0]?.n ?? 0).toBe(1);
    },
    TIMEOUT,
  );
});

describe('pay-04 + pay-08: orphan sweep completes or refunds, never twice', () => {
  it(
    'metadata-only succeeded intent refunds once (second sweep is a no-op)',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const intentId = stripe.seedSucceededIntent({
        amountMinor: 2000,
        metadata: { tenant_id: world.tenantId },
      });

      await runJob(createPaymentsOrphansHandler(stripe), 'payments.orphans');
      expect(stripe.callsFor('createRefund')).toHaveLength(1);
      const audits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payment.orphan_refunded'
           and metadata ->> 'paymentIntentId' = ${intentId}
      `;
      expect(audits[0]?.n ?? 0).toBe(1);

      await runJob(createPaymentsOrphansHandler(stripe), 'payments.orphans');
      expect(stripe.callsFor('createRefund')).toHaveLength(1);
    },
    TIMEOUT,
  );

  it(
    'orphan with booking session completes the booking instead of refunding (webhook never arrived)',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('orphan'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      stripe.markIntentSucceeded(result.data.paymentIntentId);

      await runJob(createPaymentsOrphansHandler(stripe), 'payments.orphans');
      expect(await countTable('appointments', world)).toBe(1);
      expect(await countTable('payments', world)).toBe(1);
      expect(stripe.callsFor('createRefund')).toHaveLength(0);
    },
    TIMEOUT,
  );
});

describe('money-15 / P18 / R10: payouts.sync attaches by intent, Σ == payout', () => {
  it(
    'both payments attach to the payout id and sum equals it; a disagreeing payout audits payout.mismatch',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const { accountId } = await stripe.createExpressAccount({
        tenantId: world.tenantId,
        country: 'US',
        email: 'owner@example.test',
      });
      await sqlDirect`
        update public.tenants set stripe_account_id = ${accountId}
         where id = ${world.tenantId}
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const intent1 = await fakeIntent(stripe, 4500, {
        tenant_id: world.tenantId,
      });
      const intent2 = await fakeIntent(stripe, 1500, {
        tenant_id: world.tenantId,
      });
      const p1 = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        kind: 'balance',
        status: 'succeeded',
        amountMinor: 4500,
        intentId: intent1,
      });
      const p2 = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        kind: 'balance',
        status: 'succeeded',
        amountMinor: 1500,
        intentId: intent2,
      });

      stripe.seedPayout({
        payoutId: 'po_whm7_1',
        amountMinor: 6000,
        accountId,
        paymentIntentIds: [intent1, intent2],
      });
      await runJob(createPayoutsSyncHandler(stripe), 'payouts.sync');

      expect((await paymentRow(p1))?.provider_payout_id).toBe('po_whm7_1');
      expect((await paymentRow(p2))?.provider_payout_id).toBe('po_whm7_1');
      const [sum] = await sqlDirect<{ total_text: string }[]>`
        select coalesce(sum(amount_minor),0)::text as total_text
          from public.payments
         where tenant_id = ${world.tenantId}
           and provider_payout_id = 'po_whm7_1'
      `;
      expect(Number(sum?.total_text ?? '0')).toBe(6000);
      const cleanAudits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'payout.mismatch'
      `;
      expect(cleanAudits[0]?.n ?? 0).toBe(0);

      stripe.seedPayout({
        payoutId: 'po_whm7_bad',
        amountMinor: 9999,
        accountId,
        paymentIntentIds: [intent1],
      });
      await runJob(createPayoutsSyncHandler(stripe), 'payouts.sync');
      const mismatchAudits = await sqlDirect<
        Array<{ metadata: Record<string, unknown> }>
      >`
        select metadata from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payout.mismatch'
           and metadata ->> 'payoutId' = 'po_whm7_bad'
      `;
      expect(mismatchAudits).toHaveLength(1);
      expect(mismatchAudits[0]?.metadata.expected).toBe(9999);
      expect(mismatchAudits[0]?.metadata.found).toBe(4500);
    },
    TIMEOUT,
  );
});

describe('payments.reconcile: flags DB payments Stripe cannot resolve', () => {
  it(
    'succeeded payment with unknown intent gets reconcile_flag + summary audit',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const paymentId = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        kind: 'balance',
        status: 'succeeded',
        amountMinor: 4500,
        intentId: 'pi_whm7_missing',
      });

      await runJob(
        createPaymentsReconcileHandler(stripe),
        'payments.reconcile',
      );
      const row = await paymentRow(paymentId);
      expect(row?.metadata.reconcile_flag).toBe(true);
      const audits = await sqlDirect<
        Array<{ metadata: Record<string, unknown> }>
      >`
        select metadata from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payments.reconcile'
      `;
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(
        Number(audits[0]?.metadata.flaggedCount ?? 0),
      ).toBeGreaterThanOrEqual(1);
    },
    TIMEOUT,
  );
});

describe('dispute + payout.paid window attach + unknown types + tenant mismatch', () => {
  it(
    'charge.dispute.created flags metadata + audits; payout.paid attaches window payments',
    async () => {
      const world = await makeWorkspace();
      const stripe = new FakeStripePort();
      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const { accountId } = await stripe.createExpressAccount({
        tenantId: world.tenantId,
        country: 'US',
        email: 'owner@example.test',
      });
      await sqlDirect`
        update public.tenants set stripe_account_id = ${accountId}
         where id = ${world.tenantId}
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const intentId = await fakeIntent(stripe, 4500, {
        tenant_id: world.tenantId,
      });
      const paymentId = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        kind: 'balance',
        status: 'succeeded',
        amountMinor: 4500,
        intentId,
        chargeId: 'ch_whm7_dispute',
      });

      const dispute = await deliver(stripe, {
        id: evtId(),
        type: 'charge.dispute.created',
        object: {
          id: 'dp_whm7_1',
          charge: 'ch_whm7_dispute',
          payment_intent: intentId,
          reason: 'fraudulent',
          amount: 4500,
          currency: 'usd',
        },
      });
      expect(dispute.status).toBe(200);
      expect((await paymentRow(paymentId))?.metadata.dispute).toBe(true);
      const disputeAudits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'payment.dispute'
      `;
      expect(disputeAudits[0]?.n ?? 0).toBe(1);

      const payout = await deliver(
        stripe,
        {
          id: evtId(),
          type: 'payout.paid',
          object: {
            id: 'po_whm7_evt',
            amount: 4500,
            currency: 'usd',
            status: 'paid',
          },
        },
        { accountId },
      );
      expect(payout.status).toBe(200);
      expect((await paymentRow(paymentId))?.provider_payout_id).toBe(
        'po_whm7_evt',
      );
    },
    TIMEOUT,
  );

  it(
    'unknown event types ack 200 and are marked processed; metadata tenant mismatch audits + no-ops',
    async () => {
      const world = await makeWorkspace();
      const other = await makeWorkspace();
      const stripe = new FakeStripePort();

      const unknownEventId = evtId();
      const unknown = await deliver(stripe, {
        id: unknownEventId,
        type: 'customer.created',
        object: { id: 'cus_whm7_1' },
      });
      expect(unknown.status).toBe(200);
      expect(unknown.body).toEqual({ received: true });
      const [eventRow] = await sqlDirect<Array<{ processed: boolean }>>`
        select processed_at is not null as processed
          from public.stripe_events where event_id = ${unknownEventId}
      `;
      expect(eventRow?.processed).toBe(true);

      const staffId = await ownerStaffProfileId(world);
      const serviceId = await makeService(world);
      await sqlDirect`
        insert into public.staff_services (staff_profile_id, service_id, tenant_id)
        values (${staffId}, ${serviceId}, ${world.tenantId})
      `;
      const clientId = await insertClientRow(world);
      const appointmentId = await insertAppointmentRow(world, clientId, {
        serviceId,
        staffId,
      });
      const intentId = await fakeIntent(stripe, 4500, {
        tenant_id: world.tenantId,
      });
      const paymentId = await insertPaymentRow(world, {
        clientId,
        appointmentId,
        intentId,
      });
      const mismatched = await deliver(stripe, {
        id: evtId(),
        type: 'payment_intent.succeeded',
        object: {
          id: intentId,
          status: 'succeeded',
          amount: 4500,
          currency: 'usd',
          metadata: { tenant_id: other.tenantId },
        },
      });
      expect(mismatched.status).toBe(200);
      expect((await paymentRow(paymentId))?.status).toBe('requires_payment');
      const audits = await sqlDirect<{ n: number }[]>`
        select count(*)::int as n from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'payment.webhook_tenant_mismatch'
      `;
      expect(audits[0]?.n ?? 0).toBe(1);
    },
    TIMEOUT,
  );
});
