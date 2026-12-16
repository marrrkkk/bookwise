// Phase 8 /me + manage-policy e2e (Task P6): B12 (reschedule to a
// taken slot changes nothing, alternatives shown), B13 (cancel inside
// the free window frees the slot), B14-preview (cancel inside the
// free window's edge shows the policy consequence before any write —
// the charge half is Phase 9, Ruling 3), plus the magic-link legs.
//
// World-building mirrors booking.spec.ts/calendar.spec.ts: one UTC
// tenant, all-day location hours + all-day availability rules,
// min_notice 0, built over direct SQL in beforeAll. Appointments are
// seeded directly (calendar.spec insertAppointment shape, plus a
// policy_version_id) and manage tokens are minted as sha256 rows —
// the same hash-only storage the domain writes.
//
// Magic link: the request leg runs WITHOUT hosted auth (the answer is
// enumeration-safe by construction and identical for known/unknown
// emails). The full claim leg needs the hosted Supabase env — it
// provisions a hosted user for the client's email, generates a
// magiclink via the Admin API, follows the action link through
// /me/{slug}/auth/callback and asserts the claimed portal. Without
// the env it SKIPS loudly (calendar.spec.ts requireHostedAuth
// contract): set NEXT_PUBLIC_SUPABASE_URL +
// NEXT_PUBLIC_SUPABASE_ANON_KEY + SUPABASE_SERVICE_ROLE_KEY
// (process env or .env.local) to run it.
import { createHash, randomUUID } from 'node:crypto';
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
const hostedUserIds: string[] = [];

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

function requireHostedAuth(): void {
  test.skip(
    !HOSTED_AUTH_CONFIGURED,
    'hosted Supabase env absent (NEXT_PUBLIC_SUPABASE_URL/' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY) — ' +
      'magic-link claim e2e leg deferred (calendar.spec.ts contract)',
  );
}

interface World {
  tenantId: string;
  slug: string;
  locationId: string;
  serviceId: string;
  staffId: string;
  policyId: string;
}

let world: World;

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.slot_holds where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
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
  const ownerEmail = `e2e-me-owner-${suffix}@example.test`;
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
      name: `E2E Me ${suffix}`,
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
    values (${created.tenantId}, 'E2E Haircut', 'e2e-me-haircut', 60, 4500)
    returning id::text as id
  `;
  if (!service) {
    throw new Error('makeWorld: service insert returned no row');
  }

  const [ownerProfile] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles
     where member_id = ${member.id}
  `;
  if (!ownerProfile) {
    throw new Error('makeWorld: owner staff profile missing');
  }

  await sqlDirect`
    insert into public.staff_services
      (staff_profile_id, service_id, tenant_id)
    values (${ownerProfile.id}, ${service.id}, ${created.tenantId})
  `;
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday,
         start_time, end_time)
      values (${created.tenantId}, ${ownerProfile.id}, ${location.id},
              ${weekday}, '00:00', '23:59')
    `;
  }

  // Policy v1: free until 24h before; late = 50% (manual outcome in
  // Phase 8 — no instrument exists yet, Ruling 3); free reschedules 2.
  const [policy] = await sqlDirect<{ id: string }[]>`
    insert into public.cancellation_policies (
      tenant_id, version, terms_text, terms_hash,
      free_cancellation_hours, late_fee_type, late_fee_value_bps,
      no_show_fee_type, no_show_fee_value_bps,
      reschedule_limit, reschedule_min_hours, effective_from
    )
    values (
      ${created.tenantId}, 1,
      'Free cancellation until 24 hours before the appointment.',
      'e2e-me-policy-hash',
      24, 'percent', 5000, 'percent', 10000, 2, 0, now()
    )
    returning id::text as id
  `;
  if (!policy) {
    throw new Error('makeWorld: policy insert returned no row');
  }

  return {
    tenantId: created.tenantId,
    slug: created.slug,
    locationId: location.id,
    serviceId: service.id,
    staffId: ownerProfile.id,
    policyId: policy.id,
  };
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  world = await makeWorld();
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  try {
    for (const id of [...hostedUserIds]) {
      try {
        await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
          method: 'DELETE',
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY as string,
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
        });
      } catch {
        // Best-effort: local rows must not leak either way.
      }
    }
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

// --- direct-SQL seeds -------------------------------------------------

async function dbDate(offsetDays: number): Promise<string> {
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((now() at time zone 'UTC')::date
            + ${offsetDays}::int)::text as d
  `;
  if (!row) throw new Error('dbDate: no row');
  return row.d.slice(0, 10);
}

// Start = current UTC hour + offsetHours (B14-preview leg).
async function relativeSlot(offsetHours: number): Promise<string> {
  const [row] = await sqlDirect<Array<{ start_at: string; end_at: string }>>`
    select to_char(start_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS"Z"') as start_at,
           to_char(end_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS"Z"') as end_at
      from (
        select date_trunc('hour', now())
                 + ${offsetHours}::int * interval '1 hour' as start_at
      ) base
  `;
  if (!row) throw new Error('relativeSlot: no row');
  return row.start_at;
}

interface InsertOptions {
  firstName: string;
  email: string;
  startAt: string;
  endAt: string;
}

async function insertAppointment(opts: InsertOptions): Promise<string> {
  const suffix = randomUUID().replace(/[^0-9]/g, '').slice(0, 10);
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${world.tenantId}, ${opts.firstName}, ${opts.email},
            ${`+1${suffix}`})
    returning id::text as id
  `;
  if (!client) throw new Error('insertAppointment: client insert no row');
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor,
      status, source, confirmed_at, policy_version_id
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffId}, ${client.id},
      ${opts.startAt}, ${opts.endAt}, 'UTC', ${opts.startAt}, ${opts.endAt},
      60, 'E2E Haircut', 4500,
      'confirmed'::public.appointment_status, 'admin',
      ${opts.startAt}, ${world.policyId}
    )
    returning id::text as id
  `;
  if (!row) throw new Error('insertAppointment: insert returned no row');
  return row.id;
}

async function makeManageToken(appointmentId: string): Promise<string> {
  const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
  const hash = createHash('sha256').update(token).digest('hex');
  await sqlDirect`
    insert into public.appointment_manage_tokens
      (tenant_id, appointment_id, token_hash, expires_at)
    values (${world.tenantId}, ${appointmentId}, ${hash},
            now() + interval '30 days')
  `;
  return token;
}

async function fetchAppointment(id: string): Promise<{
  status: string;
  start_at: string;
}> {
  const [row] = await sqlDirect<Array<{ status: string; start_at: string }>>`
    select status::text as status,
           to_char(start_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS"Z"') as start_at
      from public.appointments where id = ${id}
  `;
  if (!row) throw new Error(`fetchAppointment: missing ${id}`);
  return row;
}

async function gotoManage(page: Page, token: string): Promise<void> {
  await page.goto(`/b/${world.slug}/manage/${token}`);
  await expect(page.getByText('E2E Haircut')).toBeVisible();
}

// Serial: the legs share one staff member's calendar on purpose.
test.describe.configure({ mode: 'serial' });
test.describe('manage policy legs (public, no hosted auth)', () => {
  test.setTimeout(120_000);

  test('B12: reschedule to a taken slot changes nothing and shows alternatives', async ({
    page,
  }) => {
    const date = await dbDate(10);
    const originalStart = `${date}T10:00:00Z`;
    const id = await insertAppointment({
      firstName: 'B12Casey',
      email: `b12-${randomUUID().slice(0, 8)}@example.test`,
      startAt: originalStart,
      endAt: `${date}T11:00:00Z`,
    });
    const token = await makeManageToken(id);

    await gotoManage(page, token);
    await page.getByRole('button', { name: 'Reschedule' }).click();
    const targetStart = `${date}T11:00:00Z`;
    const chip = page.locator(
      `[data-testid="reschedule-slot"][data-start-at="${targetStart}"]`,
    );
    await expect(chip).toBeVisible();

    // The slot is taken between picker load and confirm (the race the
    // alternatives path exists for): block it with another booking.
    await insertAppointment({
      firstName: 'BlockerCasey',
      email: `b12-block-${randomUUID().slice(0, 8)}@example.test`,
      startAt: targetStart,
      endAt: `${date}T12:00:00Z`,
    });

    await chip.click();
    await page.getByRole('button', { name: 'Confirm move' }).click();

    await expect(page.getByText('That time was just taken.')).toBeVisible();
    // Alternatives are offered as clickable chips...
    await expect(
      page.locator('[role="alert"] button').first(),
    ).toBeVisible();
    // ...and the original appointment is untouched.
    const after = await fetchAppointment(id);
    expect(after.status).toBe('confirmed');
    expect(after.start_at).toBe(originalStart);
  });

  test('B13: cancel inside the free window releases the slot', async ({
    page,
  }) => {
    const date = await dbDate(10);
    const freedStart = `${date}T14:00:00Z`;
    const id = await insertAppointment({
      firstName: 'B13Casey',
      email: `b13-${randomUUID().slice(0, 8)}@example.test`,
      startAt: freedStart,
      endAt: `${date}T15:00:00Z`,
    });
    const token = await makeManageToken(id);

    // A second appointment whose reschedule picker proves the freed
    // slot is bookable again through the availability read.
    const witnessDate = await dbDate(12);
    const witnessId = await insertAppointment({
      firstName: 'WitnessCasey',
      email: `b13-wit-${randomUUID().slice(0, 8)}@example.test`,
      startAt: `${witnessDate}T10:00:00Z`,
      endAt: `${witnessDate}T11:00:00Z`,
    });
    const witnessToken = await makeManageToken(witnessId);

    await gotoManage(page, token);
    await page.getByRole('button', { name: 'Cancel appointment' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Cancel this appointment?',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Cancelling now is free.');
    await dialog
      .getByRole('button', { name: 'Cancel appointment' })
      .click();
    await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await fetchAppointment(id)).status)
      .toBe('cancelled');

    // The freed start reappears in a fresh availability read (the
    // witness reschedule picker covers today + 13 days).
    await gotoManage(page, witnessToken);
    await page.getByRole('button', { name: 'Reschedule' }).click();
    await expect(
      page.locator(
        `[data-testid="reschedule-slot"][data-start-at="${freedStart}"]`,
      ),
    ).toBeVisible();
  });

  test('B14-preview: cancel inside the free window shows the policy consequence, writes nothing', async ({
    page,
  }) => {
    // Starts within the 24h free window → late branch. Phase 8 has no
    // instrument on file, so the evaluator outcome is `manual`: the
    // dialog states the business may enforce its fee directly and the
    // confirm carries no amount (the charge leg is Phase 9).
    const startAt = await relativeSlot(2);
    const endAt = await relativeSlot(3);
    const id = await insertAppointment({
      firstName: 'B14Casey',
      email: `b14-${randomUUID().slice(0, 8)}@example.test`,
      startAt,
      endAt,
    });
    const token = await makeManageToken(id);

    await gotoManage(page, token);
    await page.getByRole('button', { name: 'Cancel appointment' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Cancel this appointment?',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'The business may contact you about any fee.',
    );
    await expect(
      dialog.getByRole('button', { name: 'Cancel appointment' }),
    ).toBeVisible();

    // Preview only: closing the dialog writes nothing.
    await dialog.getByRole('button', { name: 'Keep appointment' }).click();
    await expect(dialog).toBeHidden();
    const after = await fetchAppointment(id);
    expect(after.status).toBe('confirmed');
    expect(after.start_at).toBe(startAt);
  });
});

test.describe('magic link', () => {
  test.setTimeout(120_000);

  test('request answers identically for known and unknown emails (no hosted auth needed)', async ({
    page,
  }) => {
    const date = await dbDate(14);
    const knownEmail = `known-${randomUUID().slice(0, 8)}@example.test`;
    await insertAppointment({
      firstName: 'KnownCasey',
      email: knownEmail,
      startAt: `${date}T10:00:00Z`,
      endAt: `${date}T11:00:00Z`,
    });

    async function requestAndReadSent(email: string): Promise<string> {
      await page.goto(`/me/${world.slug}`);
      await page.getByLabel('Email').fill(email);
      await page
        .getByRole('button', { name: 'Email me a sign-in link' })
        .click();
      const status = page.getByRole('status');
      await expect(status).toBeVisible();
      return (await status.textContent()) ?? '';
    }

    const unknownText = await requestAndReadSent(
      `nobody-${randomUUID().slice(0, 8)}@example.test`,
    );
    expect(unknownText).toContain('sign-in link is on its way');

    const knownText = await requestAndReadSent(knownEmail);
    expect(knownText).toBe(unknownText);
  });

  test('magic-link claim through the callback (hosted only)', async ({
    page,
  }) => {
    requireHostedAuth();
    const date = await dbDate(15);
    const clientEmail = `claim-${randomUUID().slice(0, 8)}@example.test`;
    const firstName = 'ClaimCasey';
    await insertAppointment({
      firstName,
      email: clientEmail,
      startAt: `${date}T10:00:00Z`,
      endAt: `${date}T11:00:00Z`,
    });

    // Provision the hosted auth user for the client's email, then ask
    // the Admin API for a magiclink whose action link lands on our
    // callback with the PKCE code.
    const hostedUserId = randomUUID();
    hostedUserIds.push(hostedUserId);
    const created = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY as string,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: hostedUserId,
        email: clientEmail,
        email_confirm: true,
      }),
    });
    if (!created.ok && created.status !== 422) {
      throw new Error(
        `magic-link claim leg: admin create user failed (${created.status})`,
      );
    }

    // Land on the app first so the callback origin is the test
    // server's (playwright.config baseURL), not about:blank.
    await page.goto(`/me/${world.slug}`);
    const origin = new URL(page.url()).origin;
    const generated = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/generateLink`,
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY as string,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'magiclink',
          email: clientEmail,
          options: {
            redirectTo: `${origin}/me/${world.slug}/auth/callback`,
          },
        }),
      },
    );
    if (!generated.ok) {
      throw new Error(
        `magic-link claim leg: generateLink failed (${generated.status})`,
      );
    }
    const payload = (await generated.json()) as {
      properties?: { action_link?: string };
    };
    const actionLink = payload.properties?.action_link;
    if (!actionLink) {
      throw new Error('magic-link claim leg: no action_link returned');
    }

    await page.goto(actionLink);
    await expect(page).toHaveURL(new RegExp(`/me/${world.slug}/?$`));
    await expect(page.getByText('Next appointment')).toBeVisible();
    await expect(page.getByText('E2E Haircut')).toBeVisible();
  });
});
