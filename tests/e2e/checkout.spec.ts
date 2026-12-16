// Phase 9 M7 checkout e2e scout: the cash checkout usability leg
// (drawer Complete & pay → cash → Complete → paid + invoice,
// timed against the ≤45s gate from workflow 03 §4/O3 — logged +
// annotated, soft-asserted: hosted latency must not flake the leg),
// the sales-list render smoke, and the B9/B10 browser legs
// (payment-element reveal on the public booking page) which skip
// loudly without NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY. Card capture
// itself is never driven here (integration proofs gate B9/B10);
// these legs stop at the reveal.
//
// World-building + hosted-auth pattern mirror tests/e2e/
// clients.spec.ts / calendar.spec.ts: one UTC tenant seeded via
// SQL, owner provisioned through the Supabase Auth Admin API with
// the local row's uuid; without the hosted env the authenticated
// legs SKIP loudly. Serial: one shared tenant.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { withPrivileged } from '../../lib/db/privileged';
import { createTenant } from '../../lib/domain/tenancy/createTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];

// clients.spec.ts hosted-env reading, verbatim: the Next server
// loads .env.local itself; the Playwright process does not.
function envFileValue(name: string): string | undefined {
  for (const file of ['.env.local', '.env']) {
    const path = join(process.cwd(), file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([^#=]+)=(.*)$/);
      if (match?.[1]?.trim() === name) {
        return match[2]?.trim().replace(/^["']|["']$/g, '') || undefined;
      }
    }
  }
  return undefined;
}

function hostedEnv(name: string): string | undefined {
  return process.env[name] || envFileValue(name);
}

const SUPABASE_URL = hostedEnv('NEXT_PUBLIC_SUPABASE_URL');
const SUPABASE_ANON_KEY = hostedEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');
const SUPABASE_SERVICE_ROLE_KEY = hostedEnv('SUPABASE_SERVICE_ROLE_KEY');
const HOSTED_AUTH_CONFIGURED = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY,
);
const STRIPE_PUBLISHABLE_KEY = hostedEnv(
  'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
);
const OWNER_PASSWORD = 'checkout-e2e-password-123';

// Loud skip when hosted auth is absent (calendar.spec.ts contract).
function requireHostedAuth(): void {
  test.skip(
    !HOSTED_AUTH_CONFIGURED,
    'hosted Supabase env absent (NEXT_PUBLIC_SUPABASE_URL/' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY) — ' +
      'authenticated checkout e2e legs deferred (calendar.spec.ts contract)',
  );
}

function requireStripePublishableKey(): void {
  test.skip(
    !STRIPE_PUBLISHABLE_KEY,
    'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY absent — B9/B10 browser legs ' +
      'deferred (integration proofs in payments-booking/webhooks gate)',
  );
}

interface World {
  tenantId: string;
  slug: string;
  locationId: string;
  serviceId: string;
  depositServiceId: string;
  depositServiceName: string;
  ownerEmail: string;
  ownerUserId: string;
  staffId: string;
}

let world: World;

async function provisionHostedOwner(): Promise<void> {
  if (!HOSTED_AUTH_CONFIGURED) return;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY as string,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: world.ownerUserId,
      email: world.ownerEmail,
      password: OWNER_PASSWORD,
      email_confirm: true,
      user_metadata: { display_name: 'Olivia Owner' },
    }),
  });
  if (!response.ok && response.status !== 422) {
    throw new Error(
      `provisionHostedOwner: admin create user failed (${response.status})`,
    );
  }
}

async function deleteHostedOwner(): Promise<void> {
  if (!HOSTED_AUTH_CONFIGURED) return;
  try {
    await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${world.ownerUserId}`, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY as string,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });
  } catch {
    // Best-effort: the local rows are the ones that must not leak.
  }
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.slot_holds where tenant_id = ${id}`;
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

async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `e2e-checkout-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
    on conflict (id) do nothing
  `;
  authUserIds.push(ownerUserId);

  const created = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `E2E Checkout ${suffix}`,
      timezone: 'UTC',
      currency: 'USD',
      locale: 'en-US',
    }),
  );
  tenantIds.push(created.tenantId);

  const [member] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.members
     where tenant_id = ${created.tenantId} and role = 'owner'
  `;
  const [location] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.locations
     where tenant_id = ${created.tenantId}
  `;
  if (!member || !location) {
    throw new Error('makeWorld: owner member/location missing');
  }

  await sqlDirect`
    update public.tenants set min_notice_minutes = 0
     where id = ${created.tenantId}
  `;
  const day = [['00:00', '23:59']] as string[][];
  const hours = {
    mon: day,
    tue: day,
    wed: day,
    thu: day,
    fri: day,
    sat: day,
    sun: day,
  };
  await sqlDirect`
    update public.locations set hours = ${sqlDirect.json(hours)}
     where id = ${location.id}
  `;

  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services
      (tenant_id, name, slug, duration_minutes, price_minor)
    values (${created.tenantId}, 'E2E Haircut', 'e2e-checkout-haircut', 60, 4500)
    returning id::text as id
  `;
  if (!service) throw new Error('makeWorld: service insert returned no row');

  const depositServiceName = `E2E Deposit Cut ${suffix}`;
  const [depositService] = await sqlDirect<{ id: string }[]>`
    insert into public.services
      (tenant_id, name, slug, duration_minutes, price_minor,
       deposit_mode, deposit_value_minor)
    values (${created.tenantId}, ${depositServiceName},
            'e2e-checkout-deposit', 60, 4500, 'fixed', 2000)
    returning id::text as id
  `;
  if (!depositService) {
    throw new Error('makeWorld: deposit service insert returned no row');
  }

  const [ownerProfile] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles
     where member_id = ${member.id}
  `;
  if (!ownerProfile) throw new Error('makeWorld: owner staff profile missing');

  for (const serviceId of [service.id, depositService.id]) {
    await sqlDirect`
      insert into public.staff_services (staff_profile_id, service_id, tenant_id)
      values (${ownerProfile.id}, ${serviceId}, ${created.tenantId})
    `;
  }
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${created.tenantId}, ${ownerProfile.id}, ${location.id},
              ${weekday}, '00:00', '23:59')
    `;
  }

  return {
    tenantId: created.tenantId,
    slug: created.slug,
    locationId: location.id,
    serviceId: service.id,
    depositServiceId: depositService.id,
    depositServiceName,
    ownerEmail,
    ownerUserId,
    staffId: ownerProfile.id,
  };
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  world = await makeWorld();
  await provisionHostedOwner();
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  try {
    await deleteHostedOwner();
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    // Shared lib/db pools stay open (clients.spec.ts contract).
  }
});

async function loginAsOwner(page: Page): Promise<void> {
  requireHostedAuth();
  await page.goto('/app/calendar');
  await page.getByLabel('Email').fill(world.ownerEmail);
  await page.getByLabel('Password').fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/calendar/);
  await expect(page.getByTestId('view-switch')).toBeVisible();
}

function uniqueEmail(tag: string): string {
  return `${tag}-${randomUUID().slice(0, 8)}@example.test`;
}

function uniquePhone(): string {
  return `+1${randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10)}`;
}

// Serial: one shared tenant (clients.spec.ts contract).
test.describe.configure({ mode: 'serial' });
test.describe('checkout (Phase 9 M7 scout)', () => {
  test.setTimeout(120_000);

  test('cash checkout: drawer Complete & pay → cash → Complete → paid + invoice (timed ≤45s soft)', async ({
    page,
  }) => {
    requireHostedAuth();
    const suffix = randomUUID().slice(0, 8);
    const firstName = `Checkoutcasey${suffix}`;

    const [client] = await sqlDirect<{ id: string }[]>`
      insert into public.clients (tenant_id, first_name, email, phone)
      values (${world.tenantId}, ${firstName}, ${uniqueEmail('co')},
              ${uniquePhone()})
      returning id::text as id
    `;
    if (!client) throw new Error('checkout leg: client insert returned no row');

    // Past confirmed appointment inside today's day view: the drawer
    // offers Complete & pay, checkout opens with the 4500 snapshot.
    const [appointment] = await sqlDirect<{ id: string }[]>`
      insert into public.appointments (
        tenant_id, location_id, service_id, staff_profile_id, client_id,
        start_at, end_at, timezone, occupied_start_at, occupied_end_at,
        duration_minutes, service_name, service_price_minor,
        status, source, confirmed_at
      )
      values (
        ${world.tenantId}, ${world.locationId}, ${world.serviceId},
        ${world.staffId}, ${client.id},
        now() - interval '2 hours', now() - interval '1 hour', 'UTC',
        now() - interval '2 hours', now() - interval '1 hour',
        60, 'E2E Haircut', 4500,
        'confirmed'::public.appointment_status, 'admin',
        now() - interval '2 hours'
      )
      returning id::text as id
    `;
    if (!appointment) {
      throw new Error('checkout leg: appointment insert returned no row');
    }

    const [today] = await sqlDirect<{ d: string }[]>`
      select (now() at time zone 'UTC')::date::text as d
    `;
    const todayISO = (today?.d ?? '').slice(0, 10);

    await loginAsOwner(page);
    await page.goto(`/app/calendar?view=day&date=${todayISO}`);
    await expect(page.getByTestId('view-switch')).toBeVisible();
    await page
      .locator(
        `[data-testid="appointment-block"][data-appointment-id="${appointment.id}"]`,
      )
      .click();
    const drawer = page.getByRole('dialog', {
      name: new RegExp(`Appointment with ${firstName}`),
    });
    await expect(drawer).toBeVisible();

    // Usability clock: Complete & pay click → paid confirmation.
    const startedMs = Date.now();
    await drawer.getByTestId('drawer-complete-and-pay').click();
    await expect(page).toHaveURL(/\/app\/sales\//, { timeout: 15_000 });

    // Default tender is already cash/auto-full-amount (M5); select
    // explicitly so the leg proves the cash path, then complete.
    await page.getByLabel('Method').selectOption('cash');
    await page
      .getByRole('button', { name: /^Complete payment/ })
      .click();
    await expect(page.getByText(/Paid — invoice/)).toBeVisible({
      timeout: 20_000,
    });
    const elapsedMs = Date.now() - startedMs;
    // Soft gate (workflow 03 O3 ≤45s): logged + annotated, not a hard
    // assert — hosted latency would flake the leg; the gate verdict
    // rides the phase doc's usability note.
    console.log(
      `[checkout-usability] drawer→paid ${elapsedMs}ms (gate ≤45000ms, soft-assert)`,
    );
    test.info().annotations.push({
      type: 'checkout-usability-ms',
      description: `${elapsedMs}ms (gate 45000ms, soft)`,
    });
  });

  test('sales list renders the finalised visit', async ({ page }) => {
    requireHostedAuth();
    await loginAsOwner(page);
    await page.goto('/app/sales');
    await expect(
      page.getByRole('heading', { name: 'Sales' }),
    ).toBeVisible();
    await expect(page.getByText(/Finalised/)).toBeVisible({ timeout: 15_000 });
  });

  test('B9 browser leg: charge_now booking reveals the payment element (skips without publishable key)', async ({
    page,
  }) => {
    requireHostedAuth();
    requireStripePublishableKey();
    await sqlDirect`
      update public.tenants
         set charges_enabled = true, require_card = false
       where id = ${world.tenantId}
    `;
    await page.goto(`/b/${world.slug}`);
    await page
      .getByTestId('service-option')
      .filter({ hasText: world.depositServiceName })
      .click();
    await page
      .locator('[data-testid="staff-option"][data-staff-id="any"]')
      .click();
    await page.getByTestId('slot-chip').first().click();
    await page.getByTestId('continue-booking').click();
    await page.getByLabel('First name').fill('Paycasey');
    await page.getByLabel('Email').fill(uniqueEmail('b9'));
    await page.getByLabel('Phone').fill(uniquePhone());
    await page.getByTestId('submit-booking').click();
    // Reveal only: real card entry/capture is the integration gate
    // (payments-booking B9) — Elements iframes are not driven here.
    await expect(page.getByTestId('payment-element')).toBeVisible({
      timeout: 20_000,
    });
  });

  test('B10 browser leg: save_card booking reveals the payment element (skips without publishable key)', async ({
    page,
  }) => {
    requireHostedAuth();
    requireStripePublishableKey();
    await sqlDirect`
      update public.tenants
         set charges_enabled = true, require_card = true
       where id = ${world.tenantId}
    `;
    await page.goto(`/b/${world.slug}`);
    await page.getByTestId('service-option').first().click();
    await page
      .locator('[data-testid="staff-option"][data-staff-id="any"]')
      .click();
    await page.getByTestId('slot-chip').first().click();
    await page.getByTestId('continue-booking').click();
    await page.getByLabel('First name').fill('Savecasey');
    await page.getByLabel('Email').fill(uniqueEmail('b10'));
    await page.getByLabel('Phone').fill(uniquePhone());
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('payment-element')).toBeVisible({
      timeout: 20_000,
    });
  });
});
