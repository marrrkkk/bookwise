import { sql } from 'drizzle-orm';
import { newId } from '@/lib/db/ids';
import type { Tx } from './context';
import {
  InvalidReferenceError,
  SlugTakenError,
  TenantExistsError,
} from './errors';
import { slugify } from './schema';

// lib/db/ids is a pure leaf (no client/connection) — the eslint domain
// block carves out exactly this subpath for UUIDv7 generation here,
// mirroring the tenancy/context leaf in the other direction.

export interface CreateTenantParams {
  userId: string;
  email: string;
  displayName: string;
  name: string;
  slug?: string;
  timezone: string;
  currency: string;
  locale: string;
}

// Drizzle wraps PG errors in .cause; walk the chain for the SQLSTATE.
function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

// Creates tenant + owner member + default location + owner
// staff_profile. Runs on the privileged transaction the action
// supplies (Ruling 6 — tenants has no INSERT policy): the caller owns
// the transaction boundary, so any failure here rolls back every row.
// Slug: input.slug ?? slugify(name); a pre-check catches the common
// collision and the partial unique index (23505) catches the race.
// Duplicate-workspace race: an advisory xact lock keyed by user id is
// the FIRST statement, and membership is re-checked inside the lock —
// a concurrent second create blocks on the lock, then sees the first
// commit's owner row and fails with TenantExistsError.
export async function createTenant(
  executor: Tx,
  input: CreateTenantParams,
): Promise<{ tenantId: string; slug: string }> {
  const slug = input.slug ?? slugify(input.name);

  await executor.execute(sql`
    select pg_advisory_xact_lock(hashtextextended(${input.userId}, 0))
  `);

  const memberships = (await executor.execute(sql`
    select m.id::text as id
      from public.members m
      join public.tenants t on t.id = m.tenant_id
     where m.user_id = ${input.userId}
       and m.deactivated_at is null
       and m.joined_at is not null
       and t.deleted_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (memberships.length > 0) {
    throw new TenantExistsError();
  }

  // Seeded-reference check inside the tx: a bogus timezone/currency
  // must surface as field validation, not a raw FK violation.
  const fieldErrors: Record<string, string> = {};
  const zones = (await executor.execute(sql`
    select name from public.time_zones where name = ${input.timezone} limit 1
  `)) as unknown as Array<{ name: string }>;
  if (zones.length === 0) {
    fieldErrors.timezone = 'Choose a time zone from the list';
  }
  const currencies = (await executor.execute(sql`
    select code from public.currencies where code = ${input.currency} limit 1
  `)) as unknown as Array<{ code: string }>;
  if (currencies.length === 0) {
    fieldErrors.currency = 'Choose a currency from the list';
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }

  const existing = (await executor.execute(sql`
    select id::text as id
      from public.tenants
     where slug = ${slug} and deleted_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (existing.length > 0) {
    throw new SlugTakenError();
  }

  const tenantId = newId();
  try {
    await executor.execute(sql`
      insert into public.tenants (id, slug, name, timezone, currency, locale)
      values (${tenantId}, ${slug}, ${input.name}, ${input.timezone}, ${input.currency}, ${input.locale})
    `);
  } catch (error) {
    if (pgErrorCode(error) === '23505') {
      throw new SlugTakenError();
    }
    throw error;
  }

  const members = (await executor.execute(sql`
    insert into public.members
      (tenant_id, user_id, email, display_name, role, joined_at)
    values (${tenantId}, ${input.userId}, ${input.email}, ${input.displayName}, 'owner', now())
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const memberId = members[0]?.id;
  if (!memberId) {
    throw new Error('createTenant: owner member insert returned no row');
  }

  const locations = (await executor.execute(sql`
    insert into public.locations (tenant_id, name, timezone, hours)
    values (${tenantId}, 'Main location', ${input.timezone}, '{}'::jsonb)
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const locationId = locations[0]?.id;
  if (!locationId) {
    throw new Error('createTenant: default location insert returned no row');
  }

  await executor.execute(sql`
    insert into public.staff_profiles
      (tenant_id, member_id, default_location_id, color, is_bookable)
    values (${tenantId}, ${memberId}, ${locationId}, 'data-1', true)
  `);

  return { tenantId, slug };
}
