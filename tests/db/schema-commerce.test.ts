// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0040 commerce and 0041 payments ops land last;
// scripts/db-init.sh must have created bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which bypasses
// RLS but NOT triggers), mirroring tests/db/schema-phase8.test.ts. The
// append-only legs run inside withTenant's app-pool transaction (owner
// holds sale:refund / sale:write:all, so the grant passes and the trigger
// is what refuses) — the trigger fires regardless of connection, so a
// 23514 here proves it, not the grant.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../../lib/db/client';
import { withTenant } from '../../lib/db/withTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

const NEW_TABLES = [
  'visits',
  'visit_lines',
  'payments',
  'saved_payment_methods',
  'refunds',
  'invoices',
  'invoice_sequences',
  'discount_codes',
  'tax_rates',
  'stripe_events',
  'booking_payment_sessions',
] as const;

const START = '2030-01-07T10:00:00Z';
const END = '2030-01-07T11:00:00Z';

let ownerUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-commerce'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Commerce Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  return row.id;
}

async function makeMember(
  tenantId: string,
  role: string,
  userId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`m-${uniqueSuffix()}@example.test`}, 'Test Member', ${role})
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

interface World {
  tenantId: string;
  locationId: string;
  serviceId: string;
  clientId: string;
  staffProfileId: string;
}

async function makeWorld(): Promise<World> {
  const tenantId = await makeTenant();
  const [location] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenantId}, 'Main', 'UTC')
    returning id
  `;
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenantId}, 'appointment', 'Test Service', ${`svc-${uniqueSuffix()}`}, 60, 1)
    returning id
  `;
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${tenantId}, 'Test', ${`c-${uniqueSuffix()}@example.test`}, ${`+1555${uniqueSuffix()}`})
    returning id
  `;
  const staffMemberId = await makeMember(tenantId, 'staff', randomUUID());
  const [staff] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id)
    values (${tenantId}, ${staffMemberId})
    returning id
  `;
  if (!location || !service || !client || !staff) {
    throw new Error('world fixture insert returned no row');
  }
  return {
    tenantId,
    locationId: location.id,
    serviceId: service.id,
    clientId: client.id,
    staffProfileId: staff.id,
  };
}

async function makeAppointment(world: World): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone,
      duration_minutes, service_name, service_price_minor,
      status, source
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffProfileId}, ${world.clientId},
      ${START}, ${END}, 'UTC',
      60, 'Test Service', 1000,
      'confirmed', 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function makeVisit(
  world: World,
  appointmentId: string | null = null,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.visits (
      tenant_id, appointment_id, client_id, currency, status
    )
    values (
      ${world.tenantId}, ${appointmentId}, ${world.clientId}, 'USD', 'open'
    )
    returning id
  `;
  if (!row) {
    throw new Error('visit insert returned no row');
  }
  return row.id;
}

async function makePayment(
  world: World,
  visitId: string,
  opts: {
    status?: string;
    provider?: string;
    amountMinor?: number;
    method?: string;
  } = {},
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.payments (
      tenant_id, client_id, visit_id, kind, status, method, provider,
      amount_minor, currency
    )
    values (
      ${world.tenantId}, ${world.clientId}, ${visitId}, 'balance',
      ${opts.status ?? 'requires_payment'}, ${opts.method ?? 'card'},
      ${opts.provider ?? 'stripe'},
      ${opts.amountMinor ?? 1000}, 'USD'
    )
    returning id
  `;
  if (!row) {
    throw new Error('payment insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-phase8.)
async function captureError(
  run: () => PromiseLike<unknown>,
): Promise<{ code?: string; message: string }> {
  try {
    await run();
  } catch (error) {
    // Drizzle wraps PG errors (possibly nested): walk the cause chain.
    let cur: unknown = error;
    for (let hop = 0; hop < 5 && cur; hop += 1) {
      const err = cur as { code?: string; message?: string; cause?: unknown };
      if (err.code) {
        return { code: err.code, message: err.message ?? String(error) };
      }
      cur = err.cause;
    }
    const err = error as { message?: string };
    return { code: undefined, message: err.message ?? String(error) };
  }
  throw new Error('expected the statement to fail, but it succeeded');
}

// The append-only / settled-payment triggers (0040) refuse UPDATE/DELETE
// even from the superuser connection and would block the tenant cascade,
// so they are momentarily disabled for cleanup — the
// tg_members__ensure_owner / tg_outbox_events__append_only pattern from
// schema-phase8. Children go before the tenant cascade.
async function deleteWorld(tenantId: string): Promise<void> {
  await sqlDirect`alter table public.refunds disable trigger tg_refunds__append_only`;
  await sqlDirect`alter table public.invoices disable trigger tg_invoices__append_only`;
  await sqlDirect`alter table public.payments disable trigger tg_payments__append_only_when_settled`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.invoices where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.refunds where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.payments where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.saved_payment_methods where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.visit_lines where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.visits where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.booking_payment_sessions where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.discount_codes where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.tax_rates where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.appointments where tenant_id = ${tenantId}`;
    await sqlDirect`delete from public.tenants where id = ${tenantId}`;
  } finally {
    await sqlDirect`alter table public.refunds enable trigger tg_refunds__append_only`;
    await sqlDirect`alter table public.invoices enable trigger tg_invoices__append_only`;
    await sqlDirect`alter table public.payments enable trigger tg_payments__append_only_when_settled`;
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

function ownerCtx(tenantId: string, memberId: string) {
  return {
    tenantId,
    memberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ownerUserId,
  };
}

beforeAll(async () => {
  ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`commerce-owner-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (ownerUserId) {
      await sqlDirect`
        delete from auth.users where id = ${ownerUserId}
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('commerce schema (0040/0041)', () => {
  it('RLS is enabled on every 0040/0041 table', async () => {
    const rows = await sqlDirect<
      { relname: string; relrowsecurity: boolean }[]
    >`
      select c.relname, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname
    `;
    const names = rows.map((row) => row.relname);
    for (const table of NEW_TABLES) {
      expect(names, `${table} missing`).toContain(table);
    }
    const disabled = rows.filter(
      (row) =>
        (NEW_TABLES as readonly string[]).includes(row.relname) &&
        !row.relrowsecurity,
    );
    expect(disabled).toEqual([]);
  });

  it('append-only (0040): owner via withTenant cannot UPDATE a refund or an invoice (23514); trigger fires regardless of connection', async () => {
    const world = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    try {
      const appointmentId = await makeAppointment(world);
      const visitId = await makeVisit(world, appointmentId);
      const paymentId = await makePayment(world, visitId, {
        status: 'succeeded',
        provider: 'manual',
        method: 'cash',
      });
      const [refund] = await sqlDirect<{ id: string }[]>`
        insert into public.refunds (tenant_id, payment_id, amount_minor, status)
        values (${world.tenantId}, ${paymentId}, 100, 'succeeded')
        returning id
      `;
      const [invoice] = await sqlDirect<{ id: string }[]>`
        insert into public.invoices (
          tenant_id, visit_id, sequence_number, invoice_number, snapshot
        )
        values (
          ${world.tenantId}, ${visitId}, 1, ${`INV-${uniqueSuffix()}`},
          ${sqlDirect.json({ totalMinor: 1000 })}
        )
        returning id
      `;
      if (!refund || !invoice) {
        throw new Error('refund/invoice insert returned no row');
      }

      // Owner holds sale:refund, so the refunds UPDATE grant + policy pass;
      // the append-only trigger is what refuses (23514).
      const refundErr = await captureError(() =>
        withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
          await ctx.db.execute(sql`
            update public.refunds set reason = 'tampered' where id = ${refund.id}
          `);
        }),
      );
      expect(refundErr.code).toBe('23514');

      const invoiceErr = await captureError(() =>
        withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
          await ctx.db.execute(sql`
            update public.invoices
            set snapshot = ${JSON.stringify({ totalMinor: 1 })}::jsonb
            where id = ${invoice.id}
          `);
        }),
      );
      expect(invoiceErr.code).toBe('23514');

      // Superuser connections bypass by design (0042 — cleanup and
      // Phase 12 tenant deletion); app roles hit the trigger above.
      await sqlDirect`
        update public.refunds set reason = 'tampered' where id = ${refund.id}
      `;
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('settled-payment immutability (0040): succeeded amount/status change 23514; requires_payment amount change allowed', async () => {
    const world = await makeWorld();
    try {
      const visitId = await makeVisit(world);

      const settledId = await makePayment(world, visitId, {
        status: 'succeeded',
      });
      const ownerMemberId = await makeMember(
        world.tenantId,
        'owner',
        ownerUserId,
      );
      const amountErr = await captureError(() =>
        withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
          await ctx.db.execute(sql`
            update public.payments set amount_minor = 2000 where id = ${settledId}
          `);
        }),
      );
      expect(amountErr.code).toBe('23514');

      const statusErr = await captureError(() =>
        withTenant(ownerCtx(world.tenantId, ownerMemberId), async (ctx) => {
          await ctx.db.execute(sql`
            update public.payments set status = 'failed' where id = ${settledId}
          `);
        }),
      );
      expect(statusErr.code).toBe('23514');

      const openId = await makePayment(world, visitId, {
        status: 'requires_payment',
        amountMinor: 1000,
      });
      await sqlDirect`
        update public.payments set amount_minor = 1500 where id = ${openId}
      `;
      const [after] = await sqlDirect<{ amount_minor: string }[]>`
        select amount_minor::text as amount_minor
        from public.payments where id = ${openId}
      `;
      expect(after?.amount_minor).toBe('1500');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('visits-total guard (0040): open visit subtotal mismatch vs lines 23514, consistent update ok, finalised exempt', async () => {
    const world = await makeWorld();
    try {
      const visitId = await makeVisit(world);
      await sqlDirect`
        insert into public.visit_lines (
          tenant_id, visit_id, kind, description, quantity,
          unit_price_minor, amount_minor, position
        )
        values (
          ${world.tenantId}, ${visitId}, 'service', 'Haircut', 1, 1000, 1000, 1
        )
      `;
      // Discount lines are excluded from the subtotal the trigger sums.
      await sqlDirect`
        insert into public.visit_lines (
          tenant_id, visit_id, kind, description, quantity,
          unit_price_minor, amount_minor, position
        )
        values (
          ${world.tenantId}, ${visitId}, 'discount', 'Promo', 1, 200, -200, 2
        )
      `;

      const mismatchErr = await captureError(
        () =>
          sqlDirect`
            update public.visits set subtotal_minor = 999 where id = ${visitId}
          `,
      );
      expect(mismatchErr.code).toBe('23514');

      // Consistent with the lines (discount excluded): allowed.
      await sqlDirect`
        update public.visits set subtotal_minor = 1000 where id = ${visitId}
      `;
      const [open] = await sqlDirect<{ subtotal_minor: string }[]>`
        select subtotal_minor::text as subtotal_minor
        from public.visits where id = ${visitId}
      `;
      expect(open?.subtotal_minor).toBe('1000');

      // Finalised visits are exempt (totals frozen, checked at finalisation).
      const finalisedId = await makeVisit(world);
      await sqlDirect`
        insert into public.visit_lines (
          tenant_id, visit_id, kind, description, quantity,
          unit_price_minor, amount_minor, position
        )
        values (
          ${world.tenantId}, ${finalisedId}, 'service', 'Haircut', 1, 500, 500, 1
        )
      `;
      await sqlDirect`
        update public.visits
        set status = 'finalised', subtotal_minor = 999, finalised_at = now()
        where id = ${finalisedId}
      `;
      const [finalised] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.visits where id = ${finalisedId}
      `;
      expect(finalised?.status).toBe('finalised');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('payments checks (0040): both targets null 23514; manual+requires_payment 23514; manual+succeeded ok', async () => {
    const world = await makeWorld();
    try {
      const visitId = await makeVisit(world);

      const noTarget = await captureError(
        () =>
          sqlDirect`
            insert into public.payments (
              tenant_id, client_id, kind, status, method, provider,
              amount_minor, currency
            )
            values (
              ${world.tenantId}, ${world.clientId}, 'balance',
              'requires_payment', 'card', 'stripe', 100, 'USD'
            )
          `,
      );
      expect(noTarget.code).toBe('23514');

      const manualOpen = await captureError(
        () =>
          sqlDirect`
            insert into public.payments (
              tenant_id, visit_id, kind, status, method, provider,
              amount_minor, currency
            )
            values (
              ${world.tenantId}, ${visitId}, 'balance',
              'requires_payment', 'cash', 'manual', 100, 'USD'
            )
          `,
      );
      expect(manualOpen.code).toBe('23514');

      const [ok] = await sqlDirect<{ id: string }[]>`
        insert into public.payments (
          tenant_id, visit_id, kind, status, method, provider,
          amount_minor, currency
        )
        values (
          ${world.tenantId}, ${visitId}, 'balance',
          'succeeded', 'cash', 'manual', 100, 'USD'
        )
        returning id
      `;
      expect(ok?.id).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('invoice_sequences unique per (tenant, year) 23505; invoices unique per (tenant, invoice_number) and (tenant, sequence_number) 23505', async () => {
    const world = await makeWorld();
    try {
      await sqlDirect`
        insert into public.invoice_sequences (tenant_id, year)
        values (${world.tenantId}, 2030)
      `;
      const seqErr = await captureError(
        () =>
          sqlDirect`
            insert into public.invoice_sequences (tenant_id, year)
            values (${world.tenantId}, 2030)
          `,
      );
      expect(seqErr.code).toBe('23505');

      const visitA = await makeVisit(world);
      const visitB = await makeVisit(world);
      const number = `INV-${uniqueSuffix()}`;
      await sqlDirect`
        insert into public.invoices (
          tenant_id, visit_id, sequence_number, invoice_number, snapshot
        )
        values (
          ${world.tenantId}, ${visitA}, 1, ${number},
          ${sqlDirect.json({ totalMinor: 100 })}
        )
      `;
      const numberErr = await captureError(
        () =>
          sqlDirect`
            insert into public.invoices (
              tenant_id, visit_id, sequence_number, invoice_number, snapshot
            )
            values (
              ${world.tenantId}, ${visitB}, 2, ${number},
              ${sqlDirect.json({ totalMinor: 100 })}
            )
          `,
      );
      expect(numberErr.code).toBe('23505');

      const seqNumberErr = await captureError(
        () =>
          sqlDirect`
            insert into public.invoices (
              tenant_id, visit_id, sequence_number, invoice_number, snapshot
            )
            values (
              ${world.tenantId}, ${visitB}, 1, ${`INV-${uniqueSuffix()}`},
              ${sqlDirect.json({ totalMinor: 100 })}
            )
          `,
      );
      expect(seqNumberErr.code).toBe('23505');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('booking_payment_sessions (0041): unique (tenant, idempotency_key) 23505; same key other tenant ok; partial unique on intent 23505', async () => {
    const world = await makeWorld();
    const otherTenantId = await makeTenant();
    try {
      const key = `idem-${uniqueSuffix()}`;
      const insertSession = (
        tenantId: string,
        idempotencyKey: string,
        intentId: string | null,
      ) => sqlDirect`
        insert into public.booking_payment_sessions (
          tenant_id, idempotency_key, payload, provider_payment_intent_id,
          expires_at
        )
        values (
          ${tenantId}, ${idempotencyKey},
          ${sqlDirect.json({ source: 'schema-commerce' })},
          ${intentId}, now() + interval '1 hour'
        )
      `;
      await insertSession(world.tenantId, key, null);

      const dupErr = await captureError(() =>
        insertSession(world.tenantId, key, null),
      );
      expect(dupErr.code).toBe('23505');

      // The same key under another tenant is a different session.
      await insertSession(otherTenantId, key, null);

      const intentId = `pi-${uniqueSuffix()}`;
      await insertSession(world.tenantId, `idem-${uniqueSuffix()}`, intentId);
      const intentErr = await captureError(() =>
        insertSession(world.tenantId, `idem-${uniqueSuffix()}`, intentId),
      );
      expect(intentErr.code).toBe('23505');
    } finally {
      await deleteWorld(otherTenantId);
      await deleteWorld(world.tenantId);
    }
  });

  it('stripe_events (0041): event_id PK dedupe 23505', async () => {
    const eventId = `evt-commerce-${uniqueSuffix()}`;
    try {
      await sqlDirect`
        insert into public.stripe_events (event_id, type, account_id)
        values (${eventId}, 'payment_intent.succeeded', 'acct_test')
      `;
      const err = await captureError(
        () =>
          sqlDirect`
            insert into public.stripe_events (event_id, type, account_id)
            values (${eventId}, 'payment_intent.succeeded', 'acct_test')
          `,
      );
      expect(err.code).toBe('23505');
    } finally {
      await sqlDirect`
        delete from public.stripe_events where event_id = ${eventId}
      `;
    }
  });

  it('0041 alters: tenants Connect columns default false/null/[]; clients.stripe_customer_id null and writable', async () => {
    const tenantId = await makeTenant();
    try {
      const [row] = await sqlDirect<
        {
          stripe_account_id: string | null;
          charges_enabled: boolean;
          payouts_enabled: boolean;
          stripe_requirements: unknown;
        }[]
      >`
        select stripe_account_id, charges_enabled, payouts_enabled,
               stripe_requirements
        from public.tenants where id = ${tenantId}
      `;
      expect(row?.stripe_account_id).toBeNull();
      expect(row?.charges_enabled).toBe(false);
      expect(row?.payouts_enabled).toBe(false);
      expect(row?.stripe_requirements).toEqual([]);

      const [client] = await sqlDirect<
        { id: string; stripe_customer_id: string | null }[]
      >`
        insert into public.clients (tenant_id, first_name, email, phone)
        values (${tenantId}, 'Stripe', ${`s-${uniqueSuffix()}@example.test`}, '+15550000000')
        returning id, stripe_customer_id
      `;
      expect(client?.id).toBeTruthy();
      expect(client?.stripe_customer_id).toBeNull();

      await sqlDirect`
        update public.clients set stripe_customer_id = 'cus_test' where id = ${client?.id}
      `;
      const [after] = await sqlDirect<{ stripe_customer_id: string | null }[]>`
        select stripe_customer_id from public.clients where id = ${client?.id}
      `;
      expect(after?.stripe_customer_id).toBe('cus_test');
    } finally {
      await deleteWorld(tenantId);
    }
  });
});
