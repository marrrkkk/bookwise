// Phase 5 public booking e2e (M6): real DB worlds built in
// beforeAll (postgres.js direct, mirroring tests/integration/
// booking.test.ts setupBookable: UTC tenant, Mon–Fri location hours
// + rules, min_notice 0) against the dev server. Public pages need
// no auth bypass. Covers B1/B2/B6/B7/B8/B15/B17/B19/B21/B22 +
// book-24/26 (initial HTML carries slots with no client fetch).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { createTenant } from '../../lib/domain/tenancy/createTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];

interface World {
  tenantId: string;
  slug: string;
  locationId: string;
  serviceId: string;
  serviceSlug: string;
  staffIds: string[];
}

let worldOne: World;
let worldTwo: World;

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorld(secondStaff: boolean): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `e2e-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const created = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `E2E Booking ${suffix}`,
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
  const hours = {
    mon: [['00:00', '23:59']],
    tue: [['00:00', '23:59']],
    wed: [['00:00', '23:59']],
    thu: [['00:00', '23:59']],
    fri: [['00:00', '23:59']],
    sat: [] as string[][],
    sun: [] as string[][],
  };
  await sqlDirect`
    update public.locations set hours = ${sqlDirect.json(hours)}
     where id = ${location.id}
  `;

  const serviceSlug = 'e2e-haircut';
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services
      (tenant_id, name, slug, duration_minutes, price_minor)
    values (${created.tenantId}, 'E2E Haircut', ${serviceSlug}, 60, 4500)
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
  const staffIds = [ownerProfile.id];

  if (secondStaff) {
    const secondUserId = randomUUID();
    await sqlDirect`
      insert into auth.users (id, email)
      values (${secondUserId}, ${`e2e-second-${suffix}@example.test`})
    `;
    authUserIds.push(secondUserId);
    const [secondMember] = await sqlDirect<{ id: string }[]>`
      insert into public.members (tenant_id, user_id, email, display_name, role)
      values (${created.tenantId}, ${secondUserId},
              ${`e2e-second-${suffix}@example.test`}, 'Second Staff', 'staff')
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
  }

  for (const staffId of staffIds) {
    await sqlDirect`
      insert into public.staff_services
        (staff_profile_id, service_id, tenant_id)
      values (${staffId}, ${service.id}, ${created.tenantId})
    `;
    for (let weekday = 1; weekday <= 5; weekday += 1) {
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
    serviceSlug,
    staffIds,
  };
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  worldOne = await makeWorld(false);
  worldTwo = await makeWorld(true);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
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
    await getDirectDb().$client.end();
  }
});

function uniqueEmail(tag: string): string {
  return `${tag}-${randomUUID().slice(0, 8)}@example.test`;
}

async function fillDetails(page: Page, email: string): Promise<void> {
  await page.getByLabel('First name').fill('Casey');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill('555 010 2030');
}

async function completeFromSlot(page: Page, email: string): Promise<void> {
  await page.getByTestId('slot-chip').first().click();
  await page.getByTestId('continue-booking').click();
  await fillDetails(page, email);
  await page.evaluate(() => {
    const log: string[] = [];
    (window as unknown as Record<string, unknown>).__zz = log;
    const btn = document.querySelector('[data-testid="submit-booking"]');
    const snap = (tag: string) => {
      const r = btn?.getBoundingClientRect();
      log.push(
        `${tag} rect=${r ? `${Math.round(r.x)},${Math.round(r.y)}` : 'none'}`,
      );
    };
    for (const t of [
      'pointerdown',
      'mousedown',
      'focusin',
      'pointerup',
      'mouseup',
      'click',
      'submit',
    ]) {
      document.addEventListener(
        t,
        (e) => {
          const el = e.target as HTMLElement;
          log.push(
            `${t}@${el.tagName}.${el.getAttribute('data-testid') ?? ''}`,
          );
          snap(t);
        },
        true,
      );
    }
    snap('setup');
  });
  await page.getByTestId('submit-booking').click();
  await page.waitForTimeout(8000);
  console.log(
    'ZZ_EVENTS',
    await page.evaluate(() =>
      JSON.stringify(
        (window as unknown as Record<string, unknown>).__zz ?? 'none',
      ),
    ),
  );
  console.log('ZZ_AFTER_CLICK_URL', page.url());
  console.log(
    'ZZ_MAIN',
    (await page.locator('main').innerText())
      .slice(0, 500)
      .replace(/\n+/g, ' | '),
  );
  await expect(
    page.getByRole('heading', { name: "You're booked" }),
  ).toBeVisible();
}

test.describe('public booking flow', () => {
  test.setTimeout(120_000);

  test('B1: any-available books end to end', async ({ page }) => {
    await page.goto(`/b/${worldTwo.slug}`);
    await page.getByTestId('service-option').first().click();
    await expect(page.getByText('Step 2 of 4 · Choose who')).toBeVisible();
    await page
      .locator('[data-testid="staff-option"][data-staff-id="any"]')
      .click();
    await page.getByTestId('slot-chip').first().click();
    await page.getByTestId('continue-booking').click();
    await fillDetails(page, uniqueEmail('b1'));
    await page.getByTestId('submit-booking').click();
    await expect(
      page.getByRole('heading', { name: "You're booked" }),
    ).toBeVisible();
    await expect(page.getByText('E2E Haircut')).toBeVisible();
  });

  test('B2: a specific staff member books', async ({ page }) => {
    page.on('console', (msg) =>
      console.log('ZZ_CONSOLE', msg.type(), msg.text().slice(0, 400)),
    );
    page.on('pageerror', (err) =>
      console.log('ZZ_PAGEERROR', String(err).slice(0, 600)),
    );
    page.on('response', (res) => {
      if (res.request().method() === 'POST')
        console.log('ZZ_POST', res.status(), res.url().slice(0, 180));
    });
    await page.goto(`/b/${worldTwo.slug}`);
    await page.getByTestId('service-option').first().click();
    await page
      .locator(
        `[data-testid="staff-option"][data-staff-id="${worldTwo.staffIds[0]}"]`,
      )
      .click();
    await completeFromSlot(page, uniqueEmail('b2'));
  });

  test('B6: ?service= deep link lands on step 2', async ({ page }) => {
    await page.goto(`/b/${worldTwo.slug}?service=${worldTwo.serviceSlug}`);
    await expect(page.getByText('Step 2 of 4 · Choose who')).toBeVisible();
  });

  test('B8: single-staff service skips step 2 and records staff=', async ({
    page,
  }) => {
    await page.goto(`/b/${worldOne.slug}`);
    await page.getByTestId('service-option').first().click();
    await expect(page.getByText('Step 3 of 4 · Choose a time')).toBeVisible();
    await expect(
      page.locator('[aria-label="Step 2 of 4 · Choose who"]'),
    ).toBeHidden();
    await expect.poll(() => page.url()).toContain('staff=');
  });

  test('B7: a full/closed day shows the empty state and next-available works', async ({
    page,
  }) => {
    await page.goto(`/b/${worldOne.slug}`);
    await page.getByTestId('service-option').first().click();
    await page
      .locator('[data-testid="date-option"][aria-label^="Saturday"]')
      .first()
      .click();
    await expect(page.getByText(/Fully booked on Saturday/)).toBeVisible();
    await page.getByRole('button', { name: /Next available:/ }).click();
    await expect(page.getByTestId('slot-chip').first()).toBeVisible();
  });

  test('B22: double submit creates exactly one appointment', async ({
    page,
  }) => {
    const email = uniqueEmail('b22');
    await page.goto(`/b/${worldOne.slug}`);
    await page.getByTestId('service-option').first().click();
    await page.getByTestId('slot-chip').first().click();
    await page.getByTestId('continue-booking').click();
    await fillDetails(page, email);
    await page.getByTestId('submit-booking').click();
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>(
        '[data-testid="submit-booking"]',
      );
      button?.click();
    });
    await expect(
      page.getByRole('heading', { name: "You're booked" }),
    ).toBeVisible();
    const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n
        from public.appointments a
        join public.clients c on c.id = a.client_id
       where a.tenant_id = ${worldOne.tenantId} and c.email = ${email}
    `;
    expect(count?.n).toBe(1);
  });

  test('B15: keyboard-only path completes the booking', async ({ page }) => {
    async function tabToTestId(testId: string): Promise<void> {
      for (let attempt = 0; attempt < 400; attempt += 1) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() =>
          document.activeElement?.getAttribute('data-testid'),
        );
        if (focused === testId) {
          return;
        }
      }
      throw new Error(`tab never reached ${testId}`);
    }

    await page.goto(`/b/${worldOne.slug}`);
    await tabToTestId('service-option');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Step 3 of 4 · Choose a time')).toBeVisible();
    await tabToTestId('slot-chip');
    await page.keyboard.press('Space');
    await tabToTestId('continue-booking');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Step 4 of 4 · Your details')).toBeVisible();
    await fillDetails(page, uniqueEmail('b15'));
    await tabToTestId('submit-booking');
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: "You're booked" }),
    ).toBeVisible();
  });
});

test.describe('book-24/26 initial HTML', () => {
  test.setTimeout(120_000);

  test('initial HTML carries services, staff and first-date slots without JS', async ({
    request,
  }) => {
    const response = await request.get(`/b/${worldOne.slug}`);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('E2E Haircut');
    expect(html).toContain('Olivia Owner');
    expect(html).toMatch(/\d{1,2}:\d{2}/);
  });
});

test.describe('B17 320px', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.setTimeout(120_000);

  test('no horizontal scroll on step 1 at 320px', async ({ page }) => {
    await page.goto(`/b/${worldOne.slug}`);
    await expect(page.getByTestId('service-option').first()).toBeVisible();
    const scrollWidth = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    );
    expect(scrollWidth).toBeLessThanOrEqual(320);
  });
});

test.describe('B19 reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test.setTimeout(120_000);

  test('flow completes with reduced motion', async ({ page }) => {
    await page.goto(`/b/${worldOne.slug}`);
    await page.getByTestId('service-option').first().click();
    await completeFromSlot(page, uniqueEmail('b19'));
  });
});

test.describe('B21 viewer timezone', () => {
  test.use({ timezoneId: 'America/New_York' });
  test.setTimeout(120_000);

  test('New York viewer sees the UTC zone label for a UTC location', async ({
    page,
  }) => {
    await page.goto(`/b/${worldOne.slug}`);
    await page.getByTestId('service-option').first().click();
    await expect(page.getByText(/Times shown in UTC/)).toBeVisible();
  });
});
