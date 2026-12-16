// Phase 7 clients+forms e2e (Task F5): clients list/search/sort/
// create, client detail (header facts, internal note, Forms-tab
// summary), block badge, the C7 browser leg (public booking with a
// required intake form → drawer check-in blocked with the resend
// sheet → public form submit → check-in enabled), edge-01/02/09,
// and the merge-page smoke. Locators are the F4 data-testids
// (clients-*, client-row, client-tab-*, note-add-btn,
// drawer-send-form-again, form-resend-dialog, confirmation-form-link,
// intake-field-{id}, intake-form-submit, merge-*) — see
// .superpowers/sdd/phase7/task-f5-report.md for the testid audit.
//
// World-building mirrors tests/e2e/calendar.spec.ts (one UTC tenant,
// all-day location hours + all-day rules weekdays 0–6, min_notice 0,
// second staff always) plus the booking.spec.ts public world: the
// service carries a REQUIRED intake form (forms/form_fields rows via
// sqlDirect.json, services.intake_form_id) with one required
// non-sensitive text field, so the C7 leg needs no ENCRYPTION_KEY
// (sensitive-field proof is integration C6).
//
// Auth mirrors calendar.spec.ts exactly: hosted owner provisioned
// through the Supabase Auth Admin API with the same uuid as the local
// auth.users/membership row; without the hosted env the
// authenticated legs SKIP loudly. Serial: one shared tenant, and the
// C7 public booking + drawer legs must not race other seeds.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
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

// calendar.spec.ts hosted-env reading, verbatim: the Next server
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
const OWNER_PASSWORD = 'clients-e2e-password-123';

// Loud skip when hosted auth is absent (calendar.spec.ts contract).
function requireHostedAuth(): void {
  test.skip(
    !HOSTED_AUTH_CONFIGURED,
    'hosted Supabase env absent (NEXT_PUBLIC_SUPABASE_URL/' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY) — ' +
      'authenticated clients e2e legs deferred (calendar.spec.ts contract)',
  );
}

interface World {
  tenantId: string;
  slug: string;
  locationId: string;
  serviceId: string;
  ownerEmail: string;
  ownerUserId: string;
  staffIds: string[]; // [owner, second]
  formId: string;
  formName: string;
  formFieldId: string;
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
  // 422 = already registered (orphan from an interrupted prior
  // run); the UI login below then fails loudly if the password
  // differs, which is the honest signal.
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
  await sqlDirect`delete from public.form_submissions where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  // audit_log.tenant_id is a plain FK (0030): clear this tenant's
  // rows or the tenant delete below is refused.
  await sqlDirect`delete from public.audit_log where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

// calendar.spec.ts makeWorld (second staff always, weekday 0–6
// all-day rules) + booking.spec.ts public-world shape, plus the
// required intake form attached to the service via SQL.
async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `e2e-clients-owner-${suffix}@example.test`;
  // ON CONFLICT: when DATABASE_URL_DIRECT is the hosted Supabase
  // postgres, the admin-API provisioning may already have created
  // this auth.users row with the same id.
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
      name: `E2E Clients ${suffix}`,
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
    values (${created.tenantId}, 'E2E Haircut', 'e2e-clients-haircut', 60, 4500)
    returning id::text as id
  `;
  if (!service) {
    throw new Error('makeWorld: service insert returned no row');
  }

  // Required intake form (0031): one required text field; attached
  // to the service so absence semantics (Ruling 2) apply to every
  // booking of it, public or SQL-seeded.
  const formName = `E2E Intake ${suffix}`;
  const [form] = await sqlDirect<{ id: string }[]>`
    insert into public.forms (tenant_id, name, description, is_required)
    values (${created.tenantId}, ${formName},
            'Questions before your visit', true)
    returning id::text as id
  `;
  if (!form) throw new Error('makeWorld: form insert returned no row');
  const [field] = await sqlDirect<{ id: string }[]>`
    insert into public.form_fields (
      tenant_id, form_id, type, label, is_required, validation,
      is_sensitive, position
    )
    values (
      ${created.tenantId}, ${form.id}, 'text'::public.form_field_type,
      'Any allergies or conditions?', true,
      ${sqlDirect.json({ maxLength: 500 })}, false, 0
    )
    returning id::text as id
  `;
  if (!field) throw new Error('makeWorld: form field insert returned no row');
  await sqlDirect`
    update public.services set intake_form_id = ${form.id}
     where id = ${service.id}
  `;

  const [ownerProfile] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles
     where member_id = ${member.id}
  `;
  if (!ownerProfile) {
    throw new Error('makeWorld: owner staff profile missing');
  }
  const staffIds = [ownerProfile.id];

  const secondUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${secondUserId}, ${`e2e-clients-second-${suffix}@example.test`})
  `;
  authUserIds.push(secondUserId);
  const [secondMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${created.tenantId}, ${secondUserId},
            ${`e2e-clients-second-${suffix}@example.test`}, 'Second Staff', 'staff')
    returning id::text as id
  `;
  const [secondProfile] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id, position)
    values (${created.tenantId}, ${secondMember?.id}, 1)
    returning id::text as id
  `;
  if (!secondProfile) {
    throw new Error('makeWorld: second staff profile missing');
  }
  staffIds.push(secondProfile.id);

  for (const staffId of staffIds) {
    await sqlDirect`
      insert into public.staff_services
        (staff_profile_id, service_id, tenant_id)
      values (${staffId}, ${service.id}, ${created.tenantId})
    `;
    for (let weekday = 0; weekday <= 6; weekday += 1) {
      await sqlDirect`
        insert into public.availability_rules
          (tenant_id, staff_profile_id, location_id, weekday,
           start_time, end_time)
        values (${created.tenantId}, ${staffId}, ${location.id},
                ${weekday}, '00:00', '23:59')
      `;
    }
  }

  return {
    tenantId: created.tenantId,
    slug: created.slug,
    locationId: location.id,
    serviceId: service.id,
    ownerEmail,
    ownerUserId,
    staffIds,
    formId: form.id,
    formName,
    formFieldId: field.id,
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
    // NOTE: shared lib/db pools stay open — worker processes are
    // reused across spec files; ending them kills the next file.
  }
});

// --- session --------------------------------------------------------
// Real UI login flow, calendar.spec.ts pattern: land on the
// calendar (proven redirect target), then navigate per test.

async function loginAsOwner(page: Page): Promise<void> {
  requireHostedAuth();
  await page.goto('/app/calendar');
  await page.getByLabel('Email').fill(world.ownerEmail);
  await page.getByLabel('Password').fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app\/calendar/);
  await expect(page.getByTestId('view-switch')).toBeVisible();
}

async function gotoCalendar(page: Page, query: string): Promise<void> {
  await page.goto(`/app/calendar?${query}`);
  await expect(page.getByTestId('view-switch')).toBeVisible();
}

async function gotoClients(page: Page): Promise<void> {
  await page.goto('/app/clients');
  await expect(page.getByTestId('clients-search')).toBeVisible();
}

function blockById(page: Page, id: string): Locator {
  return page.locator(
    `[data-testid="appointment-block"][data-appointment-id="${id}"]`,
  );
}

function rowByName(page: Page, name: string): Locator {
  return page.getByTestId('client-row').filter({ hasText: name });
}

// --- direct-SQL seeds ----------------------------------------------

function uniqueEmail(tag: string): string {
  return `${tag}-${randomUUID().slice(0, 8)}@example.test`;
}

function uniquePhone(): string {
  return `+1${randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10)}`;
}

async function insertClient(opts: {
  firstName: string;
  lastName?: string | null;
  email?: string;
  phone?: string;
}): Promise<string> {
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, last_name, email, phone)
    values (${world.tenantId}, ${opts.firstName}, ${opts.lastName ?? null},
            ${opts.email ?? uniqueEmail('client')},
            ${opts.phone ?? uniquePhone()})
    returning id::text as id
  `;
  if (!client) throw new Error('insertClient: insert returned no row');
  return client.id;
}

// calendar.spec.ts dbDate/relativeSlot, verbatim shapes.
async function dbDate(offsetDays: number): Promise<string> {
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((now() at time zone 'UTC')::date
            + ${offsetDays}::int)::text as d
  `;
  if (!row) throw new Error('dbDate: no row');
  return row.d.slice(0, 10);
}

interface RelativeSlot {
  date: string;
  startAt: string;
  endAt: string;
}

async function relativeSlot(
  offsetHours: number,
  durationMinutes = 60,
): Promise<RelativeSlot> {
  const [row] = await sqlDirect<
    Array<{ d: string; start_at: string; end_at: string }>
  >`
    with base as (
      select date_trunc('hour', now()) + ${offsetHours}::int * interval '1 hour'
        as start_at
    )
    select to_char((start_at at time zone 'UTC')::date, 'YYYY-MM-DD') as d,
           to_char(start_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS"Z"') as start_at,
           to_char((start_at + ${durationMinutes}::int * interval '1 minute')
                      at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS"Z"') as end_at
      from base
  `;
  if (!row) throw new Error('relativeSlot: no row');
  return { date: row.d.slice(0, 10), startAt: row.start_at, endAt: row.end_at };
}

// calendar.spec.ts insertAppointment shape, for an EXISTING client
// and a caller-chosen price (the -lifetime sort leg needs spend
// differences the fixed 4500 seed cannot give).
async function insertAppointmentForClient(
  clientId: string,
  opts: {
    startAt: string;
    endAt: string;
    priceMinor: number;
    status?: string;
    staffId?: string;
  },
): Promise<string> {
  const status = opts.status ?? 'confirmed';
  const duration = Math.round(
    (Date.parse(opts.endAt) - Date.parse(opts.startAt)) / 60_000,
  );
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor,
      status, source, confirmed_at
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${opts.staffId ?? world.staffIds[0]}, ${clientId},
      ${opts.startAt}, ${opts.endAt}, 'UTC', ${opts.startAt}, ${opts.endAt},
      ${duration}, 'E2E Haircut', ${opts.priceMinor},
      ${status}::public.appointment_status, 'admin', ${opts.startAt}
    )
    returning id::text as id
  `;
  if (!row) throw new Error('insertAppointmentForClient: no row');
  return row.id;
}

// The public flow books the first available slot, which may sit
// >12h out — outside the check-in window [start−12h, end+12h], where
// check-in is disabled for a TIME reason and would mask the form
// block this leg proves. Moving the row to next-hour on the second
// staff member puts it inside the window, so the only thing that
// can disable check-in afterwards is the outstanding form.
async function moveIntoCheckInWindow(
  appointmentId: string,
): Promise<RelativeSlot> {
  const slot = await relativeSlot(1);
  await sqlDirect`
    update public.appointments
       set start_at = ${slot.startAt},
           end_at = ${slot.endAt},
           occupied_start_at = ${slot.startAt},
           occupied_end_at = ${slot.endAt},
           staff_profile_id = ${world.staffIds[1] as string}
     where id = ${appointmentId}
  `;
  return slot;
}

// Serial: one shared tenant (booking.spec.ts contract) — the C7
// public booking and the list legs share the world's clients.
test.describe.configure({ mode: 'serial' });
test.describe('clients and forms', () => {
  test.setTimeout(120_000);

  test('list: seeded client renders, search filters, clearing restores', async ({
    page,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const findable = `Zzfind${suffix}`;
    const other = `Qqother${suffix}`;
    await insertClient({ firstName: findable });
    await insertClient({ firstName: other });

    await loginAsOwner(page);
    await gotoClients(page);
    await expect(rowByName(page, findable)).toBeVisible();
    await expect(rowByName(page, other)).toBeVisible();

    // Name-fragment search (250ms debounce → ?query= server list).
    await page.getByTestId('clients-search').fill(findable.slice(0, 6));
    await expect(rowByName(page, findable)).toBeVisible();
    await expect(rowByName(page, other)).toHaveCount(0);

    await page.getByTestId('clients-search').fill('');
    await expect(rowByName(page, other)).toBeVisible();
    await expect(rowByName(page, findable)).toBeVisible();
  });

  test('list: -lifetime sort orders by spend descending', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const highName = `Spendhigh${suffix}`;
    const lowName = `Spendlow${suffix}`;
    const highId = await insertClient({ firstName: highName });
    const lowId = await insertClient({ firstName: lowName });
    const day = await dbDate(-3);
    await insertAppointmentForClient(highId, {
      startAt: `${day}T09:00:00Z`,
      endAt: `${day}T10:00:00Z`,
      priceMinor: 9900,
      status: 'completed',
    });
    await insertAppointmentForClient(lowId, {
      startAt: `${day}T10:00:00Z`,
      endAt: `${day}T11:00:00Z`,
      priceMinor: 1100,
      status: 'completed',
    });

    await loginAsOwner(page);
    await gotoClients(page);
    await page.getByTestId('clients-sort').selectOption('-lifetime');
    await expect.poll(() => page.url()).toContain('sort=-lifetime');
    await expect(rowByName(page, highName)).toBeVisible();
    await expect(rowByName(page, lowName)).toBeVisible();
    const texts = await page
      .getByTestId('client-row')
      .evaluateAll((els) => els.map((el) => el.textContent ?? ''));
    const highIdx = texts.findIndex((text) => text.includes(highName));
    const lowIdx = texts.findIndex((text) => text.includes(lowName));
    expect(highIdx).toBeGreaterThanOrEqual(0);
    expect(lowIdx).toBeGreaterThanOrEqual(0);
    expect(highIdx).toBeLessThan(lowIdx);
  });

  test('list: New client dialog creates a client that appears', async ({
    page,
  }) => {
    const firstName = `Created${randomUUID().slice(0, 8)}`;
    await loginAsOwner(page);
    await gotoClients(page);
    await page.getByTestId('new-client-btn').click();
    await page.getByLabel('First name').fill(firstName);
    await page.getByLabel(/Phone/).fill(uniquePhone());
    await page.getByTestId('new-client-submit').click();
    await expect(rowByName(page, firstName)).toBeVisible();
  });

  test('detail: header facts, internal note, seeded Forms summary', async ({
    page,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const firstName = `Detail${suffix}`;
    const clientId = await insertClient({
      firstName,
      lastName: 'VonTest',
    });
    const day = await dbDate(-2);
    const appointmentId = await insertAppointmentForClient(clientId, {
      startAt: `${day}T09:00:00Z`,
      endAt: `${day}T10:00:00Z`,
      priceMinor: 4500,
      status: 'completed',
    });
    // Seeded submission (answers {} / encrypted false): the Forms
    // tab summary is loader-driven, no public submit needed here.
    await sqlDirect`
      insert into public.form_submissions
        (tenant_id, form_id, client_id, appointment_id, answers, encrypted)
      values (${world.tenantId}, ${world.formId}, ${clientId},
              ${appointmentId}, ${sqlDirect.json({})}, false)
    `;

    await loginAsOwner(page);
    await page.goto(`/app/clients/${clientId}`);
    await expect(
      page.getByRole('heading', { name: new RegExp(`^${firstName} VonTest$`) }),
    ).toBeVisible();
    // Header facts line: visits + lifetime spend (S10/Ruling 9).
    await expect(page.getByText(/1 visit/)).toBeVisible();
    await expect(page.getByText(/\$45\.00 lifetime/)).toBeVisible();

    // Notes tab: internal note add → appears in the list.
    await page.getByTestId('client-tab-notes').click();
    const noteBody = `Internal e2e note ${suffix}`;
    await page.getByLabel('Visible to').selectOption('internal');
    await page.getByLabel('Note').fill(noteBody);
    await page.getByTestId('note-add-btn').click();
    await expect(page.getByText(noteBody)).toBeVisible();

    // Forms tab: seeded submission summary shows the form name.
    await page.getByTestId('client-tab-forms').click();
    await expect(page.getByText(world.formName)).toBeVisible();
  });

  test('detail: blocking a client shows the Blocked badge and reason', async ({
    page,
  }) => {
    const clientId = await insertClient({
      firstName: `Blockme${randomUUID().slice(0, 8)}`,
    });
    await loginAsOwner(page);
    await page.goto(`/app/clients/${clientId}`);
    await page.getByTestId('client-block-btn').click();
    await page.getByLabel('Reason').fill('Repeated no-shows (e2e)');
    await page.getByRole('button', { name: 'Block client' }).click();
    await expect(
      page.getByText('Blocked', { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText('Repeated no-shows (e2e)')).toBeVisible();
  });

  test('C7: required form blocks drawer check-in until the public form is submitted', async ({
    page,
  }) => {
    // Decide the skip BEFORE creating anything public (the booking
    // below is guest flow and must only run when the drawer legs
    // can follow it).
    requireHostedAuth();
    const suffix = randomUUID().slice(0, 8);
    const firstName = `Formcasey${suffix}`;
    const email = uniqueEmail('c7');

    // Public booking (booking.spec.ts B1 pattern, unstopped).
    await page.goto(`/b/${world.slug}`);
    await page.getByTestId('service-option').first().click();
    await expect(page.getByText('Step 2 of 4 · Choose who')).toBeVisible();
    await page
      .locator('[data-testid="staff-option"][data-staff-id="any"]')
      .click();
    await page.getByTestId('slot-chip').first().click();
    await page.getByTestId('continue-booking').click();
    await page.getByLabel('First name').fill(firstName);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Phone').fill('555 010 2030');
    await page.getByTestId('submit-booking').click();
    await expect(
      page.getByRole('heading', { name: "You're booked" }),
    ).toBeVisible();
    // Confirmation carries the outstanding-form link (F4).
    const confirmationLink = page.getByTestId('confirmation-form-link');
    await expect(confirmationLink).toBeVisible();
    const formHref = await confirmationLink.getAttribute('href');
    if (!formHref) throw new Error('C7: confirmation form link has no href');
    expect(formHref).toContain(`/b/${world.slug}/manage/`);
    expect(formHref.endsWith('/form')).toBe(true);

    const [booked] = await sqlDirect<{ id: string }[]>`
      select a.id::text as id
        from public.appointments a
        join public.clients c on c.id = a.client_id
       where a.tenant_id = ${world.tenantId} and c.email = ${email}
       order by a.created_at desc limit 1
    `;
    if (!booked) throw new Error('C7: booked appointment not found by email');
    const slot = await moveIntoCheckInWindow(booked.id);

    // Authenticated drawer BEFORE the form submit: check-in is
    // disabled with the form reason, and F4's resend sheet offers
    // the copyable /form link.
    await loginAsOwner(page);
    await gotoCalendar(page, `view=day&date=${slot.date}`);
    await blockById(page, booked.id).click();
    const drawer = page.getByRole('dialog', {
      name: new RegExp(`Appointment with ${firstName}`),
    });
    await expect(drawer).toBeVisible();
    const checkIn = drawer.getByRole('button', { name: 'Check in' });
    await expect(checkIn).toBeDisabled({ timeout: 15_000 });
    await expect(
      drawer.getByText(/A required form is outstanding/),
    ).toBeVisible();
    await drawer.getByTestId('drawer-send-form-again').click();
    await expect(page.getByTestId('form-resend-dialog')).toBeVisible();
    await expect(page.locator('#drawer-form-link')).toHaveValue(
      new RegExp(`/b/${world.slug}/manage/`),
    );
    await expect(page.locator('#drawer-form-link')).toHaveValue(/\/form$/);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('form-resend-dialog')).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Close appointment' }).click();

    // Public form (confirmation link): fill required field, submit.
    await page.goto(formHref);
    await page
      .getByTestId(`intake-field-${world.formFieldId}`)
      .fill('No known allergies');
    await page.getByTestId('intake-form-submit').click();
    await expect(page.getByText(/Thanks — we've got your form/)).toBeVisible();
    await expect
      .poll(async () => {
        const [count] = await sqlDirect<{ n: number }[]>`
          select count(*)::int as n from public.form_submissions
           where tenant_id = ${world.tenantId}
             and appointment_id = ${booked.id}
             and form_id = ${world.formId}
        `;
        return count?.n ?? 0;
      })
      .toBe(1);

    // Drawer AFTER: check-in enabled, no form block, no resend.
    await gotoCalendar(page, `view=day&date=${slot.date}`);
    await blockById(page, booked.id).click();
    const drawerAfter = page.getByRole('dialog', {
      name: new RegExp(`Appointment with ${firstName}`),
    });
    await expect(drawerAfter).toBeVisible();
    await expect(
      drawerAfter.getByRole('button', { name: 'Check in' }),
    ).toBeEnabled({ timeout: 15_000 });
    await expect(drawerAfter.getByTestId('drawer-send-form-again')).toHaveCount(
      0,
    );
    await expect(
      drawerAfter.getByText(/A required form is outstanding/),
    ).toHaveCount(0);
  });

  test('edge-01: 60-character first name renders without horizontal overflow', async ({
    page,
  }) => {
    const longName = `${'L'.repeat(52)}${randomUUID().slice(0, 8)}`;
    expect(longName).toHaveLength(60);
    await insertClient({ firstName: longName });
    await loginAsOwner(page);
    await gotoClients(page);
    await expect(rowByName(page, longName)).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });

  test('edge-02: emoji name renders and is searchable', async ({ page }) => {
    const emojiName = `Sun🌞${randomUUID().slice(0, 8)}`;
    await insertClient({ firstName: emojiName });
    await loginAsOwner(page);
    await gotoClients(page);
    await page.getByTestId('clients-search').fill('🌞');
    await expect(rowByName(page, emojiName)).toBeVisible();
  });

  test('edge-09: clients list at 380px shows rows without horizontal scroll', async ({
    page,
  }) => {
    const name = `Narrow${randomUUID().slice(0, 8)}`;
    await insertClient({ firstName: name });
    await page.setViewportSize({ width: 380, height: 800 });
    await loginAsOwner(page);
    await gotoClients(page);
    await expect(rowByName(page, name)).toBeVisible();
    const widths = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(widths.scrollWidth).toBeLessThanOrEqual(widths.clientWidth);
    expect(widths.scrollWidth).toBeLessThanOrEqual(380);
  });

  test('merge smoke: compare renders; Merge enables only on typed keeper name', async ({
    page,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const keeperName = `Keeper${suffix}`;
    const loserName = `Loser${suffix}`;
    await insertClient({ firstName: keeperName, email: uniqueEmail('keeper') });
    await insertClient({ firstName: loserName, email: uniqueEmail('loser') });

    await loginAsOwner(page);
    await page.goto('/app/clients/merge');
    await page.getByTestId('merge-search-keeper').fill(keeperName);
    await page
      .getByTestId('merge-option-keeper')
      .filter({ hasText: keeperName })
      .click();
    await page.getByTestId('merge-search-loser').fill(loserName);
    await page
      .getByTestId('merge-option-loser')
      .filter({ hasText: loserName })
      .click();

    // Side-by-side compare + counts preview rendered.
    await expect(page.getByText('What moves')).toBeVisible();
    const mergeBtn = page.getByTestId('merge-btn');
    await expect(mergeBtn).toBeVisible();
    await expect(mergeBtn).toBeDisabled();
    await page.getByTestId('merge-confirm-input').fill('wrong');
    await expect(mergeBtn).toBeDisabled();
    await page.getByTestId('merge-confirm-input').fill(keeperName);
    await expect(mergeBtn).toBeEnabled();
    // Smoke only: the merge itself is proven by integration C4.
  });
});
