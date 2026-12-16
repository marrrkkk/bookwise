// Prerequisite: run `npm run db:reset` first (migrations through 0041
// applied). Phase 9 M4 proof for booking payment modes over the real
// DB with FakeStripePort ONLY (no live Stripe): B9 charge_now
// pay-first session → webhook-side consume → confirmed + succeeded
// payments row (created AT consume — 0040 ck_payments__target forbids
// a pre-booking payments row), B10 save_card pending →
// applySetupSucceeded → confirmed + saved method with NO PaymentIntent,
// B11 declined → no appointment, hold released → slot bookable again,
// book-33 requires_deposit → 50% charge_now basis, deposit amounts
// fixed/percent/full, provider_unavailable at PI creation (session
// failed, hold kept, retry reuses the session), charges-disabled
// fallbacks, and the Phase 8 expire_pending job flipping stale
// save_card pendings. World pattern mirrors booking.test.ts.
import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import { createServiceHandler } from '../../lib/actions/handlers';
import {
  getBookingPaymentStatusHandler,
  submitBookingHandler,
} from '../../lib/actions/booking-handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { BookingError } from '../../lib/domain/booking/errors';
import { getManageBooking } from '../../lib/domain/booking/manageBooking';
import {
  CARD_CONSENT_TEXT,
  applySetupSucceeded,
  consumeChargeNowSession,
  decidePaymentMode,
  depositAmountFor,
} from '../../lib/domain/payments/bookingPayment';
import { appointmentExpirePendingHandler } from '../../lib/jobs/handlers';
import {
  bustAvailabilityCache,
  getAvailability,
} from '../../lib/domain/scheduling/availability';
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

const norm = (instant: string): string =>
  Temporal.Instant.from(instant).toString();

async function deleteTenantWithMembers(id: string): Promise<void> {
  // Payments first: appointment delete SET NULLs payments.appointment_id,
  // which would violate ck_payments__target for pre-visit payments.
  await sqlDirect`delete from public.refunds where tenant_id = ${id}`;
  await sqlDirect`delete from public.payments where tenant_id = ${id}`;
  await sqlDirect`delete from public.visits where tenant_id = ${id}`;
  await sqlDirect`delete from public.booking_payment_sessions where tenant_id = ${id}`;
  await sqlDirect`delete from public.saved_payment_methods where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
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
  const ownerEmail = `pay-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Payments ${suffix}`,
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
  if (!row) {
    throw new Error('ownerStaffProfileId: no profile');
  }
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
  if (!result.ok) {
    throw new Error(`makeService failed: ${result.message}`);
  }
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
    update public.locations
       set hours = ${sqlDirect.json(hours)}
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
  if (!row) {
    throw new Error('setupBookable: no date returned');
  }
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
  world: BookableWorld,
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

async function consume(
  world: BookableWorld,
  sessionId: string,
  stripe: FakeStripePort,
): Promise<{ appointmentId: string; alreadyConsumed: boolean }> {
  return withPrivileged(({ db }) =>
    consumeChargeNowSession(
      { tenantId: world.tenantId, db },
      sessionId,
      stripe,
    ),
  );
}

async function sessionRow(world: BookableWorld, sessionId?: string) {
  const [row] = sessionId
    ? await sqlDirect<
        Array<{
          id: string;
          status: string;
          provider_payment_intent_id: string | null;
          appointment_id: string | null;
          kind: string | null;
        }>
      >`
        select id::text as id, status, provider_payment_intent_id,
               appointment_id::text as appointment_id,
               payload -> '_payment' ->> 'kind' as kind
          from public.booking_payment_sessions
         where id = ${sessionId} and tenant_id = ${world.tenantId}
      `
    : await sqlDirect<
        Array<{
          id: string;
          status: string;
          provider_payment_intent_id: string | null;
          appointment_id: string | null;
          kind: string | null;
        }>
      >`
        select id::text as id, status, provider_payment_intent_id,
               appointment_id::text as appointment_id,
               payload -> '_payment' ->> 'kind' as kind
          from public.booking_payment_sessions
         where tenant_id = ${world.tenantId}
         limit 1
      `;
  return row ?? null;
}

async function holdCount(
  world: BookableWorld,
  sessionKey: string,
): Promise<number> {
  const [row] = await sqlDirect<{ n: number }[]>`
    select count(*)::int as n from public.slot_holds
     where tenant_id = ${world.tenantId} and session_key = ${sessionKey}
  `;
  return row?.n ?? 0;
}

async function countRows(
  table:
    | 'appointments'
    | 'payments'
    | 'saved_payment_methods'
    | 'booking_payment_sessions',
  world: BookableWorld,
): Promise<number> {
  const [row] = await sqlDirect.unsafe<{ n: number }[]>(
    `select count(*)::int as n from public.${table} where tenant_id = $1`,
    [world.tenantId],
  );
  return row?.n ?? 0;
}

async function availableStarts(
  world: BookableWorld,
  sessionKey: string,
): Promise<string[]> {
  return withPrivileged(async ({ db }) => {
    const days = await getAvailability(
      {
        tenantId: world.tenantId,
        db,
        actorType: 'system',
        role: null,
        memberId: null,
        userId: null,
      },
      {
        tenantId: world.tenantId,
        locationId: world.locationId,
        serviceId: world.serviceId,
        staffIds: [world.staffId],
        dateFrom: world.date,
        dateTo: world.date,
        sessionKey,
      },
    );
    const out = new Set<string>();
    for (const day of days) {
      for (const candidate of day.candidates) {
        out.add(norm(candidate.startAt));
      }
    }
    return [...out];
  });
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
    await getDb().$client.end();
  }
});

describe('payment mode decision + deposit basis (pure)', () => {
  it('decidePaymentMode: workflow table incl. charges gate first', () => {
    const base = {
      depositMode: 'none',
      tenantRequireCard: false,
      chargesEnabled: true,
      clientRequiresDeposit: false,
    };
    expect(decidePaymentMode(base)).toBe('none');
    expect(decidePaymentMode({ ...base, tenantRequireCard: true })).toBe(
      'save_card',
    );
    expect(decidePaymentMode({ ...base, depositMode: 'fixed' })).toBe(
      'charge_now',
    );
    expect(decidePaymentMode({ ...base, depositMode: 'percent' })).toBe(
      'charge_now',
    );
    expect(decidePaymentMode({ ...base, depositMode: 'full' })).toBe(
      'charge_now',
    );
    expect(decidePaymentMode({ ...base, clientRequiresDeposit: true })).toBe(
      'charge_now',
    );
    // charges gate beats every other signal, incl. the client override
    expect(
      decidePaymentMode({
        ...base,
        depositMode: 'fixed',
        chargesEnabled: false,
      }),
    ).toBe('none');
    expect(
      decidePaymentMode({
        ...base,
        tenantRequireCard: true,
        clientRequiresDeposit: true,
        chargesEnabled: false,
      }),
    ).toBe('none');
  });

  it('depositAmountFor: fixed / percent (half-up) / full / requires-deposit 50%', () => {
    const common = {
      depositValueMinor: null as number | null,
      depositPercentBps: null as number | null,
      priceMinor: 4500,
      requiresDepositClient: false,
    };
    expect(
      depositAmountFor({
        ...common,
        depositMode: 'fixed',
        depositValueMinor: 2000,
      }),
    ).toBe(2000);
    expect(
      depositAmountFor({
        ...common,
        depositMode: 'percent',
        depositPercentBps: 2000,
      }),
    ).toBe(900);
    expect(depositAmountFor({ ...common, depositMode: 'full' })).toBe(4500);
    expect(depositAmountFor({ ...common, depositMode: 'none' })).toBe(0);
    expect(
      depositAmountFor({
        ...common,
        depositMode: 'none',
        requiresDepositClient: true,
      }),
    ).toBe(2250);
    // half-up boundary: 50% of 4501 = 2250.5 → 2251
    expect(
      depositAmountFor({
        depositMode: 'percent',
        depositValueMinor: null,
        depositPercentBps: 5000,
        priceMinor: 4501,
        requiresDepositClient: false,
      }),
    ).toBe(2251);
    expect(CARD_CONSENT_TEXT).toContain('{freeCancellationHours}');
    expect(CARD_CONSENT_TEXT).toContain('{lateFee}');
    expect(CARD_CONSENT_TEXT).toContain('Nothing is charged now');
  });
});

describe('B9 charge_now: pay-first session → consume → confirmed + payment row', () => {
  it(
    'fixed deposit: payment_required reveal, no appointment/payments pre-consume, consume books + pays + single-reveal token',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const slot = atHour(world.date, 10);
      const raw = submitRaw(world, clientFields('b9'), slot);

      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected payment_required outcome');
      const data = result.data;
      if (data.outcome !== 'payment_required') {
        throw new Error(`expected payment_required, got ${data.outcome}`);
      }
      expect(data.paymentIntentId).toMatch(/^pi_fake_/);
      expect(data.clientSecret).toBe(`${data.paymentIntentId}_secret_fake`);
      expect(data.amountMinor).toBe(2000);
      expect(data.currency).toBe('USD');
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(1);

      const session = await sessionRow(world, data.sessionId);
      expect(session?.status).toBe('awaiting_payment');
      expect(session?.provider_payment_intent_id).toBe(data.paymentIntentId);
      expect(session?.kind).toBe('deposit');
      expect(await holdCount(world, raw.sessionKey as string)).toBe(1);
      // ck_payments__target: no payments row can exist pre-booking.
      expect(await countRows('appointments', world)).toBe(0);
      expect(await countRows('payments', world)).toBe(0);

      stripe.markIntentSucceeded(data.paymentIntentId);
      const consumed = await consume(world, data.sessionId, stripe);
      expect(consumed.alreadyConsumed).toBe(false);
      expect(consumed.appointmentId).toBeTruthy();

      const [appointment] = await sqlDirect<
        Array<{ status: string; policy_agreement: Record<string, unknown> }>
      >`
        select status::text as status, policy_agreement
          from public.appointments where id = ${consumed.appointmentId}
      `;
      expect(appointment?.status).toBe('confirmed');
      expect(appointment?.policy_agreement?.paymentMode).toBe('charge_now');
      expect(appointment?.policy_agreement?.depositAmountMinor).toBe(2000);

      const [payment] = await sqlDirect<
        Array<{
          kind: string;
          status: string;
          amount_minor: string;
          provider_payment_intent_id: string;
          appointment_id: string;
        }>
      >`
        select kind::text as kind, status::text as status,
               amount_minor::text as amount_minor,
               provider_payment_intent_id, appointment_id::text as appointment_id
          from public.payments where tenant_id = ${world.tenantId}
      `;
      expect(payment?.kind).toBe('deposit');
      expect(payment?.status).toBe('succeeded');
      expect(Number(payment?.amount_minor)).toBe(2000);
      expect(payment?.provider_payment_intent_id).toBe(data.paymentIntentId);
      expect(payment?.appointment_id).toBe(consumed.appointmentId);
      expect(await holdCount(world, raw.sessionKey as string)).toBe(0);

      const consumedSession = await sessionRow(world, data.sessionId);
      expect(consumedSession?.status).toBe('consumed');
      expect(consumedSession?.appointment_id).toBe(consumed.appointmentId);

      // Idempotent second consume: same appointment, still one payment.
      const again = await consume(world, data.sessionId, stripe);
      expect(again).toEqual({
        appointmentId: consumed.appointmentId,
        alreadyConsumed: true,
      });
      expect(await countRows('payments', world)).toBe(1);

      // Status poll: token revealed exactly once, and it is real.
      const poll1 = await getBookingPaymentStatusHandler(
        {},
        { slug: world.slug, sessionId: data.sessionId },
      );
      expect(poll1.ok).toBe(true);
      if (!poll1.ok) throw new Error('poll failed');
      expect(poll1.data.status).toBe('confirmed');
      expect(poll1.data.appointmentId).toBe(consumed.appointmentId);
      expect(poll1.data.manageToken).toBeTruthy();
      const view = await withPrivileged(({ db }) =>
        getManageBooking(
          { tenantId: world.tenantId, db },
          poll1.data.manageToken as string,
        ),
      );
      expect(view?.appointmentId).toBe(consumed.appointmentId);

      const poll2 = await getBookingPaymentStatusHandler(
        {},
        { slug: world.slug, sessionId: data.sessionId },
      );
      expect(poll2.ok).toBe(true);
      if (!poll2.ok) throw new Error('poll2 failed');
      expect(poll2.data.status).toBe('confirmed');
      expect(poll2.data.manageToken).toBeNull();
    },
    TIMEOUT,
  );

  it(
    'expired session: consume refuses (marks expired inside the catching tx), no appointment',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, clientFields('exp'), atHour(world.date, 10));
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      const sessionId = result.data.sessionId;
      await sqlDirect`
        update public.booking_payment_sessions
           set expires_at = now() - interval '1 minute'
         where id = ${sessionId}
      `;
      stripe.markIntentSucceeded(result.data.paymentIntentId);

      let caught: unknown;
      await withPrivileged(async ({ db }) => {
        try {
          await consumeChargeNowSession(
            { tenantId: world.tenantId, db },
            sessionId,
            stripe,
          );
        } catch (error) {
          caught = error;
        }
      });
      expect(caught).toBeInstanceOf(BookingError);
      expect((caught as BookingError).code).toBe('CONFLICT');
      expect((caught as Error).message).toContain('payment session expired');
      expect((await sessionRow(world, sessionId))?.status).toBe('expired');
      expect(await countRows('appointments', world)).toBe(0);
    },
    TIMEOUT,
  );
});

describe('B10 save_card: pending → SetupIntent webhook → confirmed, no charge', () => {
  it(
    'pending appointment + consent hash; applySetupSucceeded confirms + saved method; zero PaymentIntents',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await setTenantFlags(world, { chargesEnabled: true, requireCard: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, clientFields('b10'), atHour(world.date, 10));

      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected save_card_pending outcome');
      const data = result.data;
      if (data.outcome !== 'save_card_pending') {
        throw new Error(`expected save_card_pending, got ${data.outcome}`);
      }
      expect(data.setupIntentId).toMatch(/^seti_fake_/);
      expect(data.clientSecret).toBe(`${data.setupIntentId}_secret_fake`);
      expect(data.customerId).toMatch(/^cus_fake_/);
      expect(data.manageToken).toBeTruthy();
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);
      expect(stripe.callsFor('createSetupIntent')).toHaveLength(1);
      expect(stripe.callsFor('createCustomer')).toHaveLength(1);

      const [appointment] = await sqlDirect<
        Array<{ status: string; policy_agreement: Record<string, unknown> }>
      >`
        select status::text as status, policy_agreement
          from public.appointments where id = ${data.appointmentId}
      `;
      expect(appointment?.status).toBe('pending');
      expect(appointment?.policy_agreement?.paymentMode).toBe('save_card');
      expect(appointment?.policy_agreement?.depositAmountMinor).toBeUndefined();
      // Auto-v1 policy: 24h free window, no late fee → 'nothing'.
      const expectedConsent = CARD_CONSENT_TEXT.replace(
        '{freeCancellationHours}',
        '24',
      ).replace('{lateFee}', 'nothing');
      expect(appointment?.policy_agreement?.cardConsentHash).toBe(
        createHash('sha256').update(expectedConsent).digest('hex'),
      );

      const [client] = await sqlDirect<
        Array<{ stripe_customer_id: string | null }>
      >`
        select stripe_customer_id from public.clients
         where tenant_id = ${world.tenantId} limit 1
      `;
      expect(client?.stripe_customer_id).toBe(data.customerId);

      stripe.markSetupSucceeded(data.setupIntentId);
      const paymentMethodId = `pm_card_${randomUUID().slice(0, 8)}`;
      const apply = () =>
        withPrivileged(({ db }) =>
          applySetupSucceeded(
            { tenantId: world.tenantId, db },
            {
              appointmentId: data.appointmentId,
              customerId: data.customerId,
              paymentMethodId,
              brand: 'visa',
              last4: '4242',
              expMonth: 12,
              expYear: 2035,
            },
          ),
        );
      await apply();

      const [after] = await sqlDirect<Array<{ status: string }>>`
        select status::text as status from public.appointments
         where id = ${data.appointmentId}
      `;
      expect(after?.status).toBe('confirmed');

      const saved = await sqlDirect<
        Array<{
          provider_payment_method_id: string;
          brand: string | null;
          last4: string | null;
          is_default: boolean;
        }>
      >`
        select provider_payment_method_id, brand, last4, is_default
          from public.saved_payment_methods where tenant_id = ${world.tenantId}
      `;
      expect(saved).toHaveLength(1);
      expect(saved[0]?.provider_payment_method_id).toBe(paymentMethodId);
      expect(saved[0]?.brand).toBe('visa');
      expect(saved[0]?.last4).toBe('4242');
      expect(saved[0]?.is_default).toBe(true);
      expect(await countRows('payments', world)).toBe(0);

      // Webhook replay: dedupe holds, transition skipped.
      await apply();
      expect(await countRows('saved_payment_methods', world)).toBe(1);
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);

      const poll = await getBookingPaymentStatusHandler(
        {},
        { slug: world.slug, appointmentId: data.appointmentId },
      );
      expect(poll.ok).toBe(true);
      if (!poll.ok) throw new Error('poll failed');
      expect(poll.data).toEqual({
        status: 'confirmed',
        appointmentId: data.appointmentId,
        manageToken: null,
      });
    },
    TIMEOUT,
  );

  it(
    'save_card pending past the hold window is cancelled by the Phase 8 expire_pending job',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await setTenantFlags(world, { chargesEnabled: true, requireCard: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('b10x'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'save_card_pending') {
        throw new Error('expected save_card_pending outcome');
      }
      const appointmentId = result.data.appointmentId;
      await sqlDirect`
        update public.appointments
           set created_at = now() - interval '2 hours'
         where id = ${appointmentId}
      `;
      await withPrivileged(({ db }) =>
        appointmentExpirePendingHandler({
          tenantId: null,
          db,
          jobId: randomUUID(),
          kind: 'appointment.expire_pending',
          payload: {},
          attempt: 0,
        }),
      );
      const [row] = await sqlDirect<Array<{ status: string }>>`
        select status::text as status from public.appointments
         where id = ${appointmentId}
      `;
      expect(row?.status).toBe('cancelled');
    },
    TIMEOUT,
  );
});

describe('B11 declined charge_now: no booking, slot held then bookable, retry reuses session', () => {
  it(
    'declined PI: consume refuses, hold survives; after hold delete the slot is bookable; resubmit mints a new PI on the same session',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const slot = atHour(world.date, 10);
      const sessionKey = `pay-${randomUUID().slice(0, 12)}`;
      const raw = submitRaw(world, clientFields('b11'), slot, { sessionKey });

      const first = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!first.ok || first.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      const sessionId = first.data.sessionId;
      stripe.markIntentFailed(first.data.paymentIntentId);

      let caught: unknown;
      try {
        await consume(world, sessionId, stripe);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect((caught as BookingError).code).toBe('CONFLICT');
      expect((caught as Error).message).toContain('payment not completed');
      expect(await countRows('appointments', world)).toBe(0);
      expect(await holdCount(world, sessionKey)).toBe(1);
      expect((await sessionRow(world, sessionId))?.status).toBe(
        'awaiting_payment',
      );

      // Hold dies (expiry sweep equivalent): slot bookable for others.
      await sqlDirect`
        delete from public.slot_holds
         where tenant_id = ${world.tenantId} and session_key = ${sessionKey}
      `;
      bustAvailabilityCache(world.tenantId);
      expect(await availableStarts(world, 'someone-else')).toContain(
        norm(slot),
      );

      // Retry: same payload + idempotency key → same session, new PI.
      const retry = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(retry.ok).toBe(true);
      if (!retry.ok || retry.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required on retry');
      }
      expect(retry.data.sessionId).toBe(sessionId);
      expect(retry.data.paymentIntentId).not.toBe(first.data.paymentIntentId);
      expect(
        (await sessionRow(world, sessionId))?.provider_payment_intent_id,
      ).toBe(retry.data.paymentIntentId);

      stripe.markIntentSucceeded(retry.data.paymentIntentId);
      const consumed = await consume(world, sessionId, stripe);
      expect(consumed.alreadyConsumed).toBe(false);
      expect(await countRows('appointments', world)).toBe(1);
      expect(await countRows('payments', world)).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'provider_unavailable at PI creation: failure code, no appointment, hold kept, session failed; retry reuses it',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, clientFields('pu'), atHour(world.date, 10));

      stripe.failNext('createPaymentIntent');
      const failed = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(failed.ok).toBe(false);
      if (failed.ok) throw new Error('expected provider_unavailable failure');
      expect(failed.code).toBe('provider_unavailable');
      expect(failed.message).toBe(
        "We couldn't reach the payment provider. Nothing was charged.",
      );
      expect(await countRows('appointments', world)).toBe(0);
      expect(await holdCount(world, raw.sessionKey as string)).toBe(1);
      const failedSession = await sessionRow(world);
      expect(failedSession?.status).toBe('failed');

      const retry = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(retry.ok).toBe(true);
      if (!retry.ok || retry.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required on retry');
      }
      expect(retry.data.sessionId).toBe(failedSession?.id);
    },
    TIMEOUT,
  );
});

describe('deposit amounts through the handler (percent / full) + book-33', () => {
  it(
    'percent deposit: 20% of the 4500 snapshot price = 900, kind deposit',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'percent',
        depositPercentBps: 2000,
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, clientFields('pct'), atHour(world.date, 10));
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      expect(result.data.amountMinor).toBe(900);
      expect((await sessionRow(world, result.data.sessionId))?.kind).toBe(
        'deposit',
      );
    },
    TIMEOUT,
  );

  it(
    'full prepay: amount = price, kind prepayment, consume writes a prepayment row',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'full',
      });
      await setTenantFlags(world, { chargesEnabled: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('full'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      expect(result.data.amountMinor).toBe(4500);
      expect((await sessionRow(world, result.data.sessionId))?.kind).toBe(
        'prepayment',
      );
      stripe.markIntentSucceeded(result.data.paymentIntentId);
      const consumed = await consume(world, result.data.sessionId, stripe);
      const [payment] = await sqlDirect<Array<{ kind: string }>>`
        select kind::text as kind from public.payments
         where appointment_id = ${consumed.appointmentId}
      `;
      expect(payment?.kind).toBe('prepayment');
    },
    TIMEOUT,
  );

  it(
    'book-33: requires_deposit client on a none-deposit service is charged 50% up front',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await setTenantFlags(world, { chargesEnabled: true });
      const fields = clientFields('flagged');
      await sqlDirect`
        insert into public.clients
          (tenant_id, first_name, email, phone, requires_deposit)
        values (${world.tenantId}, ${fields.firstName}, ${fields.email}, ${fields.phone}, true)
      `;
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, fields, atHour(world.date, 10));
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      if (!result.ok || result.data.outcome !== 'payment_required') {
        throw new Error('expected payment_required outcome');
      }
      // 50% of the 4500 snapshot price (Ruling 7 basis).
      expect(result.data.amountMinor).toBe(2250);
      expect((await sessionRow(world, result.data.sessionId))?.kind).toBe(
        'deposit',
      );
      stripe.markIntentSucceeded(result.data.paymentIntentId);
      await consume(world, result.data.sessionId, stripe);
      const [payment] = await sqlDirect<Array<{ amount_minor: string }>>`
        select amount_minor::text as amount_minor from public.payments
         where tenant_id = ${world.tenantId}
      `;
      expect(Number(payment?.amount_minor)).toBe(2250);
    },
    TIMEOUT,
  );
});

describe('charges gate: mode falls back to none honestly', () => {
  it(
    'charges disabled + deposit service: payment_required refusal, no session, no provider call',
    async () => {
      const world = await setupBookable(await makeWorkspace(), {
        depositMode: 'fixed',
        depositValueMinor: 1500,
      });
      await setTenantFlags(world, { chargesEnabled: false });
      const stripe = new FakeStripePort();
      const raw = submitRaw(world, clientFields('off'), atHour(world.date, 10));
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected payment_required refusal');
      expect(result.code).toBe('payment_required');
      expect(result.message).toContain('takes a deposit online');
      expect(result.message).toContain("isn't set up");
      expect(await countRows('appointments', world)).toBe(0);
      expect(await countRows('booking_payment_sessions', world)).toBe(0);
      expect(stripe.callsFor('createPaymentIntent')).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    'charges disabled + require_card service: books normally with no card anywhere',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await setTenantFlags(world, { chargesEnabled: false, requireCard: true });
      const stripe = new FakeStripePort();
      const raw = submitRaw(
        world,
        clientFields('off2'),
        atHour(world.date, 10),
      );
      const result = await submitBookingHandler({ stripePort: stripe }, raw);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected confirmed outcome');
      expect(result.data.outcome).toBe('confirmed');
      expect(await countRows('saved_payment_methods', world)).toBe(0);
      expect(await countRows('booking_payment_sessions', world)).toBe(0);
      expect(stripe.calls).toHaveLength(0);
    },
    TIMEOUT,
  );
});
