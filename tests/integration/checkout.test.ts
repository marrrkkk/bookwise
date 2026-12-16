// Prerequisite: run `npm run db:reset` first (migrations through 0042
// applied). Phase 9 M5 checkout proofs over the real DB with
// FakeStripePort ONLY: P1 deposit-applied line + cash finalise +
// invoice + appointment completed, P9 tip not taxed, P11/money-10
// tampered client total (domain mismatch + handler 409 details,
// nothing written), P12 concurrent finalise, money-08 deposit applied
// once, money-09/P15 20 concurrent finalises gap-free, money-11
// zero-total, P17 manual cash in the shift report, P16 inclusive vs
// exclusive tax modes, discount codes (apply, min_subtotal refusal,
// redemption counted at finalise) and refunds (partial/over/full +
// stripe fake refund id). World pattern mirrors payments-booking.test.ts
// but appointments are seeded directly with snapshot prices (start in
// the past so the completed transition's afterStart guard passes).
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createServiceHandler,
  finaliseVisitHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { BookingError } from '../../lib/domain/booking/errors';
import {
  getShiftReport,
  refundPayment,
} from '../../lib/domain/payments/refunds';
import {
  finaliseVisit,
  getVisitTotals,
  openVisitForAppointment,
  openWalkInVisit,
  setVisitDiscount,
  setVisitTip,
  VisitTotalMismatchError,
} from '../../lib/domain/payments/visits';
import type { TenantContext } from '../../lib/domain/tenancy/context';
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
  staffProfileId: string;
  serviceId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.refunds where tenant_id = ${id}`;
  await sqlDirect`delete from public.payments where tenant_id = ${id}`;
  await sqlDirect`delete from public.invoices where tenant_id = ${id}`;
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
  const ownerEmail = `checkout-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Checkout ${suffix}`,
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
    select id::text as id from public.locations where tenant_id = ${result.tenantId}
  `;
  const [staff] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles
     where member_id = ${member?.id}
  `;
  if (!member || !location || !staff) {
    throw new Error('makeWorkspace: owner member/location/staff missing');
  }
  const serviceResult = await createServiceHandler(
    {
      resolveContext: async () =>
        ownerCtxFor(result.tenantId, ownerUserId, member.id),
    },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  if (!serviceResult.ok) {
    throw new Error(`makeWorkspace service failed: ${serviceResult.message}`);
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
    staffProfileId: staff.id,
    serviceId: serviceResult.data.serviceId,
  };
}

function ownerCtxFor(
  tenantId: string,
  userId: string,
  memberId: string,
): SessionContext {
  return { userId, tenantId, memberId, role: 'owner', actorType: 'member' };
}

function ownerCtx(ws: Workspace): SessionContext {
  return ownerCtxFor(ws.tenantId, ws.ownerUserId, ws.ownerMemberId);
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

async function makeClient(ws: Workspace): Promise<string> {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (
      ${ws.tenantId}, 'Casey', ${`${uniq('client')}@example.test`}, ${`+1${suffix}`}
    )
    returning id::text as id
  `;
  if (!row) throw new Error('makeClient: no row');
  return row.id;
}

interface AppointmentSeed {
  priceMinor?: number;
  addonsMinor?: number;
  serviceName?: string;
  startOffsetMinutes?: number;
}

async function makeAppointment(
  ws: Workspace,
  clientId: string,
  seed: AppointmentSeed = {},
): Promise<string> {
  const startOffset = seed.startOffsetMinutes ?? -120;
  const id = randomUUID();
  await sqlDirect`
    insert into public.appointments (
      id, tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, occupied_start_at, occupied_end_at, timezone,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source
    ) values (
      ${id}, ${ws.tenantId}, ${ws.locationId}, ${ws.serviceId}, ${ws.staffProfileId},
      ${clientId},
      now() + (${startOffset} || ' minutes')::interval,
      now() + (${startOffset + 60} || ' minutes')::interval,
      now() + (${startOffset} || ' minutes')::interval,
      now() + (${startOffset + 60} || ' minutes')::interval,
      'UTC', 60, ${seed.serviceName ?? 'Haircut'},
      ${seed.priceMinor ?? 4500}, ${seed.addonsMinor ?? 0},
      'confirmed', 'admin'
    )
  `;
  return id;
}

async function seedDeposit(
  ws: Workspace,
  input: { appointmentId: string; clientId: string; amountMinor: number },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.payments (
      tenant_id, client_id, appointment_id, kind, status, method, provider,
      amount_minor, currency, provider_payment_intent_id, succeeded_at
    ) values (
      ${ws.tenantId}, ${input.clientId}, ${input.appointmentId}, 'deposit',
      'succeeded', 'card', 'stripe', ${input.amountMinor}, 'USD',
      ${`pi_checkout_${randomUUID().slice(0, 12)}`}, now()
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedDeposit: no row');
  return row.id;
}

async function seedTaxRate(
  ws: Workspace,
  input: { rateBps: number; inclusive: boolean; name?: string },
): Promise<void> {
  await sqlDirect`
    insert into public.tax_rates (tenant_id, name, rate_bps, is_inclusive, is_default)
    values (
      ${ws.tenantId}, ${input.name ?? `Tax ${input.rateBps}`},
      ${input.rateBps}, ${input.inclusive}, true
    )
  `;
}

async function seedDiscountCode(
  ws: Workspace,
  input: {
    code: string;
    kind: 'percent' | 'fixed';
    bps?: number;
    amountMinor?: number;
    appliesTo?: string;
    minSubtotalMinor?: number;
  },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.discount_codes (
      tenant_id, code, kind, value_bps, value_minor, applies_to, min_subtotal_minor
    ) values (
      ${ws.tenantId}, ${input.code}, ${input.kind},
      ${input.kind === 'percent' ? (input.bps ?? null) : null},
      ${input.kind === 'fixed' ? (input.amountMinor ?? null) : null},
      ${input.appliesTo ?? 'all'}, ${input.minSubtotalMinor ?? null}
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedDiscountCode: no row');
  return row.id;
}

async function visitRow(ws: Workspace, visitId: string) {
  const [row] = await sqlDirect<
    Array<{
      status: string;
      total_minor: string;
      discount_code_id: string | null;
    }>
  >`
    select status::text as status, total_minor::text as total_minor,
           discount_code_id::text as discount_code_id
      from public.visits where id = ${visitId} and tenant_id = ${ws.tenantId}
  `;
  return row ?? null;
}

async function countTable(
  table: 'visits' | 'visit_lines' | 'payments' | 'invoices' | 'refunds',
  ws: Workspace,
  extra: string,
  params: unknown[],
): Promise<number> {
  const [row] = await sqlDirect.unsafe<{ n: number }[]>(
    `select count(*)::int as n from public.${table} where tenant_id = $1 ${extra}`,
    [ws.tenantId, ...params] as never[],
  );
  return row?.n ?? 0;
}

async function todayUtc(): Promise<string> {
  const [row] = await sqlDirect<{ d: string }[]>`
    select to_char(now() at time zone 'UTC', 'YYYY-MM-DD') as d
  `;
  return row?.d ?? '';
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
    // Shared lib/db pools stay open (worker reuse across spec files).
  }
});

describe('P1 checkout: deposit applied line, cash finalise, invoice, completed', () => {
  it(
    'seeded deposit appears as a negative line; cash finalise stamps invoice + visit + appointment',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
        addonsMinor: 500,
      });
      const depositPaymentId = await seedDeposit(ws, {
        appointmentId,
        clientId,
        amountMinor: 2000,
      });
      const stripe = new FakeStripePort();

      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      expect(opened.created).toBe(true);

      const totals = await tx(ws, (ctx) => getVisitTotals(ctx, opened.visitId));
      const depositLine = totals.lines.find(
        (line) => line.kind === 'deposit_applied',
      );
      expect(depositLine?.amountMinor).toBe(-2000);
      expect(totals.depositAppliedMinor).toBe(2000);
      // 4500 + 500 - 2000 deposit, no tax rate configured (0% default).
      expect(totals.totalMinor).toBe(3000);

      const done = await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: opened.visitId,
          clientTotalMinor: 3000,
          payments: [{ method: 'cash', amountMinor: 3000 }],
          stripe,
        }),
      );
      expect(done.totalMinor).toBe(3000);
      expect(done.invoiceNumber).toMatch(/^[A-Z0-9]{1,4}-\d{4}-00001$/);
      expect(
        done.invoiceNumber?.startsWith(
          `${ws.slug
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
            .slice(0, 4)}-`,
        ),
      ).toBe(true);

      expect((await visitRow(ws, opened.visitId))?.status).toBe('finalised');
      const [appt] = await sqlDirect<Array<{ status: string }>>`
        select status::text as status from public.appointments where id = ${appointmentId}
      `;
      expect(appt?.status).toBe('completed');

      const [balance] = await sqlDirect<
        Array<{
          kind: string;
          provider: string;
          recorded_by: string | null;
          amount_minor: string;
        }>
      >`
        select kind::text as kind, provider::text as provider,
               recorded_by::text as recorded_by, amount_minor::text as amount_minor
          from public.payments
         where visit_id = ${opened.visitId} and kind = 'balance'
      `;
      expect(balance?.provider).toBe('manual');
      expect(balance?.recorded_by).toBe(ws.ownerMemberId);
      expect(Number(balance?.amount_minor)).toBe(3000);

      const [deposit] = await sqlDirect<Array<{ visit_id: string | null }>>`
        select visit_id::text as visit_id from public.payments where id = ${depositPaymentId}
      `;
      expect(deposit?.visit_id).toBe(opened.visitId);
    },
    TIMEOUT,
  );
});

describe('P9 checkout tip is not taxed', () => {
  it(
    '10% exclusive tax on 10000 with a 15% tip: tax 1000, tip 1500, total 12500',
    async () => {
      const ws = await makeWorkspace();
      await seedTaxRate(ws, { rateBps: 1000, inclusive: false });
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 10000,
      });

      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      await tx(ws, (ctx) =>
        setVisitTip(ctx, opened.visitId, { kind: 'percent', bps: 1500 }),
      );
      const totals = await tx(ws, (ctx) => getVisitTotals(ctx, opened.visitId));
      expect(totals.taxMinor).toBe(1000);
      expect(totals.tipMinor).toBe(1500);
      expect(totals.totalMinor).toBe(12500);
    },
    TIMEOUT,
  );
});

describe('P11 / money-10 tampered client total writes nothing', () => {
  it(
    'domain: VisitTotalMismatchError with server totals; visit stays open, no invoice/payments',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
      });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      const stripe = new FakeStripePort();

      let caught: unknown;
      try {
        await tx(ws, (ctx) =>
          finaliseVisit(ctx, {
            visitId: opened.visitId,
            clientTotalMinor: 9999,
            payments: [{ method: 'cash', amountMinor: 9999 }],
            stripe,
          }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(VisitTotalMismatchError);
      expect((caught as VisitTotalMismatchError).serverTotals.totalMinor).toBe(
        4500,
      );
      expect((await visitRow(ws, opened.visitId))?.status).toBe('open');
      expect(await countTable('invoices', ws, '', [])).toBe(0);
      expect(await countTable('payments', ws, '', [])).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'handler: conflict failure carries details.serverTotals',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
      });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );

      const result = await finaliseVisitHandler(
        {
          resolveContext: async () => ownerCtx(ws),
          stripePort: new FakeStripePort(),
        },
        {
          visitId: opened.visitId,
          clientTotalMinor: 1,
          payments: [{ method: 'cash', amountMinor: 1 }],
        },
      );
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected conflict failure');
      expect(result.code).toBe('conflict');
      const details = result.details as {
        serverTotals?: { totalMinor?: number };
      };
      expect(details.serverTotals?.totalMinor).toBe(4500);
      expect((await visitRow(ws, opened.visitId))?.status).toBe('open');
      expect(await countTable('invoices', ws, '', [])).toBe(0);
    },
    TIMEOUT,
  );
});

describe('P12 concurrent finalise of the same visit', () => {
  it(
    'two simultaneous finalises: exactly one succeeds, one invoice',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
      });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      const stripe = new FakeStripePort();
      const attempt = () =>
        tx(ws, (ctx) =>
          finaliseVisit(ctx, {
            visitId: opened.visitId,
            clientTotalMinor: 4500,
            payments: [{ method: 'cash', amountMinor: 4500 }],
            stripe,
          }),
        );
      const settled = await Promise.allSettled([attempt(), attempt()]);
      const fulfilled = settled.filter((row) => row.status === 'fulfilled');
      expect(fulfilled).toHaveLength(1);
      expect(await countTable('invoices', ws, '', [])).toBe(1);
      expect((await visitRow(ws, opened.visitId))?.status).toBe('finalised');
    },
    TIMEOUT,
  );
});

describe('money-08 deposit applied once', () => {
  it(
    'reopening never seeds a second deposit line; refinalise is refused',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
        addonsMinor: 0,
      });
      await seedDeposit(ws, { appointmentId, clientId, amountMinor: 1500 });
      const stripe = new FakeStripePort();

      const first = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      const second = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      expect(second).toEqual({ visitId: first.visitId, created: false });
      expect(
        await countTable('visit_lines', ws, 'and visit_id = $2 and kind = $3', [
          first.visitId,
          'deposit_applied',
        ]),
      ).toBe(1);

      await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: first.visitId,
          clientTotalMinor: 3000,
          payments: [{ method: 'cash', amountMinor: 3000 }],
          stripe,
        }),
      );
      let caught: unknown;
      try {
        await tx(ws, (ctx) =>
          finaliseVisit(ctx, {
            visitId: first.visitId,
            clientTotalMinor: 3000,
            payments: [{ method: 'cash', amountMinor: 3000 }],
            stripe,
          }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect(
        await countTable('visit_lines', ws, 'and visit_id = $2 and kind = $3', [
          first.visitId,
          'deposit_applied',
        ]),
      ).toBe(1);
      expect(await countTable('invoices', ws, '', [])).toBe(1);
    },
    TIMEOUT,
  );
});

describe('money-09 / P15 concurrent invoice numbering is gap-free', () => {
  it('20 concurrent finalises on distinct visits: numbers unique, suffixes 1..20', async () => {
    const ws = await makeWorkspace();
    const clientId = await makeClient(ws);
    const stripe = new FakeStripePort();
    const visitIds: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      const opened = await tx(ws, (ctx) =>
        openWalkInVisit(ctx, {
          clientId,
          lines: [{ kind: 'service', label: 'Haircut', amountMinor: 1000 }],
        }),
      );
      visitIds.push(opened.visitId);
    }
    const settled = await Promise.allSettled(
      visitIds.map((visitId) =>
        tx(ws, (ctx) =>
          finaliseVisit(ctx, {
            visitId,
            clientTotalMinor: 1000,
            payments: [{ method: 'cash', amountMinor: 1000 }],
            stripe,
          }),
        ),
      ),
    );
    const numbers = settled
      .filter((row) => row.status === 'fulfilled')
      .map(
        (row) =>
          (row as PromiseFulfilledResult<{ invoiceNumber: string }>).value
            .invoiceNumber,
      );
    expect(numbers).toHaveLength(20);
    expect(new Set(numbers).size).toBe(20);
    const suffixes = numbers
      .map((number) => Number(number.split('-').pop()))
      .sort((a, b) => a - b);
    expect(suffixes).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  }, 60_000);
});

describe('money-11 zero total finalises with no payment rows', () => {
  it(
    'deposit covers the full price: empty payments finalise, only the deposit row exists',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 2000,
      });
      await seedDeposit(ws, { appointmentId, clientId, amountMinor: 2000 });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      const totals = await tx(ws, (ctx) => getVisitTotals(ctx, opened.visitId));
      expect(totals.totalMinor).toBe(0);

      const done = await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: opened.visitId,
          clientTotalMinor: 0,
          payments: [],
          stripe: new FakeStripePort(),
        }),
      );
      expect(done.totalMinor).toBe(0);
      expect((await visitRow(ws, opened.visitId))?.status).toBe('finalised');
      expect(
        await countTable('payments', ws, 'and visit_id = $2 and kind = $3', [
          opened.visitId,
          'balance',
        ]),
      ).toBe(0);
      expect(await countTable('payments', ws, '', [])).toBe(1);
    },
    TIMEOUT,
  );
});

describe('P17 manual cash lands in the shift report', () => {
  it(
    'cash finalise appears under the manual group for today (UTC tenant)',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 3300,
      });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );
      await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: opened.visitId,
          clientTotalMinor: 3300,
          payments: [{ method: 'cash', amountMinor: 3300 }],
          stripe: new FakeStripePort(),
        }),
      );
      const dateISO = await todayUtc();
      const shifted = await tx(ws, (ctx) => getShiftReport(ctx, { dateISO }));
      const manual = shifted.groups.find((group) => group.key === 'manual');
      expect(manual?.amountMinor).toBe(3300);
      expect(manual?.count).toBe(1);
      expect(shifted.totalMinor).toBe(3300);
    },
    TIMEOUT,
  );
});

describe('P16 tax modes on the same lines', () => {
  it(
    'exclusive 8% adds tax on top; inclusive 8% extracts it from the gross',
    async () => {
      const exclusiveWs = await makeWorkspace();
      await seedTaxRate(exclusiveWs, { rateBps: 800, inclusive: false });
      const exClient = await makeClient(exclusiveWs);
      const exAppt = await makeAppointment(exclusiveWs, exClient, {
        priceMinor: 10000,
      });
      const exOpened = await tx(exclusiveWs, (ctx) =>
        openVisitForAppointment(ctx, exAppt),
      );
      const exTotals = await tx(exclusiveWs, (ctx) =>
        getVisitTotals(ctx, exOpened.visitId),
      );
      expect(exTotals.taxMinor).toBe(800);
      expect(exTotals.totalMinor).toBe(10800);

      const inclusiveWs = await makeWorkspace();
      await seedTaxRate(inclusiveWs, { rateBps: 800, inclusive: true });
      const inClient = await makeClient(inclusiveWs);
      const inAppt = await makeAppointment(inclusiveWs, inClient, {
        priceMinor: 10000,
      });
      const inOpened = await tx(inclusiveWs, (ctx) =>
        openVisitForAppointment(ctx, inAppt),
      );
      const inTotals = await tx(inclusiveWs, (ctx) =>
        getVisitTotals(ctx, inOpened.visitId),
      );
      // net = 10000 x 10000 / 10800 = 9259.26 -> 9259; tax = 741.
      expect(inTotals.taxMinor).toBe(741);
      expect(inTotals.totalMinor).toBe(10000);
    },
    TIMEOUT,
  );
});

describe('discount codes: apply, min_subtotal refusal, redemption at finalise', () => {
  it(
    'percent code discounts the total, counts only at finalise; undersized subtotal is refused',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      await seedDiscountCode(ws, {
        code: 'SAVE10',
        kind: 'percent',
        bps: 1000,
        minSubtotalMinor: 5000,
      });
      await seedDiscountCode(ws, {
        code: 'BIG',
        kind: 'percent',
        bps: 5000,
        minSubtotalMinor: 20000,
      });
      const appointmentId = await makeAppointment(ws, clientId, {
        priceMinor: 10000,
      });
      const opened = await tx(ws, (ctx) =>
        openVisitForAppointment(ctx, appointmentId),
      );

      let caught: unknown;
      try {
        await tx(ws, (ctx) =>
          setVisitDiscount(ctx, opened.visitId, { kind: 'code', code: 'BIG' }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect((caught as BookingError).code).toBe('VALIDATION');

      const applied = await tx(ws, (ctx) =>
        setVisitDiscount(ctx, opened.visitId, { kind: 'code', code: 'SAVE10' }),
      );
      expect(applied.discountMinor).toBe(1000);
      const [codeRow] = await sqlDirect<Array<{ times_redeemed: number }>>`
        select times_redeemed from public.discount_codes
         where tenant_id = ${ws.tenantId} and code = 'SAVE10'
      `;
      expect(codeRow?.times_redeemed).toBe(0);

      await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: opened.visitId,
          clientTotalMinor: 9000,
          payments: [{ method: 'cash', amountMinor: 9000 }],
          stripe: new FakeStripePort(),
        }),
      );
      const [after] = await sqlDirect<Array<{ times_redeemed: number }>>`
        select times_redeemed from public.discount_codes
         where tenant_id = ${ws.tenantId} and code = 'SAVE10'
      `;
      expect(after?.times_redeemed).toBe(1);
    },
    TIMEOUT,
  );
});

describe('refunds: partial, over-refund refusal, full, stripe refund id', () => {
  it(
    'manual cash refunds walk visit status partially_refunded -> refunded; stripe provider refund is recorded',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const stripe = new FakeStripePort();

      // Manual cash leg.
      const appt1 = await makeAppointment(ws, clientId, {
        priceMinor: 4500,
        startOffsetMinutes: -180,
      });
      const visit1 = await tx(ws, (ctx) => openVisitForAppointment(ctx, appt1));
      await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: visit1.visitId,
          clientTotalMinor: 4500,
          payments: [{ method: 'cash', amountMinor: 4500 }],
          stripe,
        }),
      );
      const [cashPayment] = await sqlDirect<Array<{ id: string }>>`
        select id::text as id from public.payments
         where visit_id = ${visit1.visitId} and kind = 'balance'
      `;
      if (!cashPayment) throw new Error('cash payment missing');

      const partial = await tx(ws, (ctx) =>
        refundPayment(ctx, {
          paymentId: cashPayment.id,
          amountMinor: 1000,
          reason: 'Goodwill',
          stripe,
        }),
      );
      expect(partial.status).toBe('succeeded');
      expect((await visitRow(ws, visit1.visitId))?.status).toBe(
        'partially_refunded',
      );

      let caught: unknown;
      try {
        await tx(ws, (ctx) =>
          refundPayment(ctx, {
            paymentId: cashPayment.id,
            amountMinor: 4000,
            stripe,
          }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BookingError);
      expect((caught as BookingError).code).toBe('VALIDATION');

      await tx(ws, (ctx) =>
        refundPayment(ctx, {
          paymentId: cashPayment.id,
          amountMinor: 3500,
          stripe,
        }),
      );
      expect((await visitRow(ws, visit1.visitId))?.status).toBe('refunded');
      const [paymentRow] = await sqlDirect<
        Array<{ refunded_amount_minor: string }>
      >`
        select refunded_amount_minor::text as refunded_amount_minor
          from public.payments where id = ${cashPayment.id}
      `;
      expect(Number(paymentRow?.refunded_amount_minor)).toBe(4500);

      // Stripe leg: off-session style PI via the fake, refunded in full.
      const appt2 = await makeAppointment(ws, clientId, {
        priceMinor: 2000,
        startOffsetMinutes: -60,
      });
      const visit2 = await tx(ws, (ctx) => openVisitForAppointment(ctx, appt2));
      const intent = await stripe.createPaymentIntent({
        amountMinor: 2000,
        currency: 'USD',
        paymentMethodId: 'pm_card_visa',
        metadata: { tenant_id: ws.tenantId, visit_id: visit2.visitId },
      });
      expect(intent.status).toBe('succeeded');
      await tx(ws, (ctx) =>
        finaliseVisit(ctx, {
          visitId: visit2.visitId,
          clientTotalMinor: 2000,
          payments: [
            {
              method: 'card',
              amountMinor: 2000,
              providerPaymentIntentId: intent.id,
            },
          ],
          stripe,
        }),
      );
      const [cardPayment] = await sqlDirect<Array<{ id: string }>>`
        select id::text as id from public.payments
         where visit_id = ${visit2.visitId} and kind = 'balance'
      `;
      if (!cardPayment) throw new Error('card payment missing');
      const refunded = await tx(ws, (ctx) =>
        refundPayment(ctx, {
          paymentId: cardPayment.id,
          amountMinor: 2000,
          stripe,
        }),
      );
      expect(refunded.providerRefundId).toMatch(/^re_fake_/);
      expect(stripe.callsFor('createRefund')).toHaveLength(1);
      const [refundRow] = await sqlDirect<
        Array<{ provider_refund_id: string | null }>
      >`
        select provider_refund_id from public.refunds where payment_id = ${cardPayment.id}
      `;
      expect(refundRow?.provider_refund_id).toBe(refunded.providerRefundId);
      expect((await visitRow(ws, visit2.visitId))?.status).toBe('refunded');
    },
    TIMEOUT,
  );
});
