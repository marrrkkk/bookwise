import { sql, type SQL } from 'drizzle-orm';
import { brandColorContrastError } from './brandColor';
import type { TenantContext } from './context';
import { ConflictError, InvalidReferenceError, SlugTakenError } from './errors';
import type { UpdateBusinessSettingsInput } from './schema';

// Business settings (07-workflows/05 §2.1): allow-listed tenant
// fields only — the strict schema already rejects anything else.
// Immutability seams (plan Phase 3 ruling): slug locks at the first
// booking, timezone at the first appointment, currency at the first
// payment. Those tables land in Phase 5/9, so each seam checks the
// relation's existence with to_regclass: absent relation ⇒ zero rows
// ⇒ the change is allowed today; Phase 5 attaches the DB triggers
// (tg_tenants_immutable_time is defined, unattached, in 0002) and
// these same checks become live.

export interface BusinessSettingsRecord {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  logoUrl: string | null;
  brandColor: string | null;
  displayFont: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  about: string | null;
}

interface BusinessSettingsRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  logo_url: string | null;
  brand_color: string | null;
  display_font: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  about: string | null;
}

export async function loadBusinessSettings(
  ctx: TenantContext,
): Promise<BusinessSettingsRecord | null> {
  const rows = (await ctx.db.execute(sql`
    select
      id::text as id,
      slug::text as slug,
      name, timezone, currency::text as currency, locale,
      logo_url, brand_color, display_font, phone,
      email::text as email, website, about
    from public.tenants
    where id = ${ctx.tenantId}
    limit 1
  `)) as unknown as BusinessSettingsRow[];
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    currency: row.currency.trim(),
    locale: row.locale,
    logoUrl: row.logo_url,
    brandColor: row.brand_color,
    displayFont: row.display_font,
    phone: row.phone,
    email: row.email,
    website: row.website,
    about: row.about,
  };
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

async function relationRowCount(
  ctx: TenantContext,
  relation: 'appointments' | 'visits',
): Promise<number> {
  const relations = (await ctx.db.execute(sql`
    select to_regclass(${`public.${relation}`})::text as reg
  `)) as unknown as Array<{ reg: string | null }>;
  if (!relations[0]?.reg) {
    return 0;
  }
  // Phase 5/9 seam guard: while the relation is absent this query
  // never runs; once present it counts this tenant's rows.
  const counts = (await ctx.db.execute(
    sql.raw(
      `select count(*)::int as n from public.${relation} where tenant_id = '${ctx.tenantId.replace(/'/g, "''")}'`,
    ),
  )) as unknown as Array<{ n: number }>;
  return counts[0]?.n ?? 0;
}

const FIELD_COLUMNS: Record<string, string> = {
  name: 'name',
  slug: 'slug',
  logoUrl: 'logo_url',
  brandColor: 'brand_color',
  displayFont: 'display_font',
  phone: 'phone',
  email: 'email',
  website: 'website',
  about: 'about',
  locale: 'locale',
  timezone: 'timezone',
  currency: 'currency',
};

export async function updateBusinessSettings(
  ctx: TenantContext,
  input: UpdateBusinessSettingsInput,
): Promise<{ changedFields: string[] }> {
  const current = await loadBusinessSettings(ctx);
  if (!current) {
    throw new Error('updateBusinessSettings: tenant row missing');
  }

  const fieldErrors: Record<string, string> = {};

  if (input.brandColor) {
    const contrastError = brandColorContrastError(input.brandColor);
    if (contrastError) {
      fieldErrors.brandColor = contrastError;
    }
  }
  if (input.timezone !== undefined) {
    const zones = (await ctx.db.execute(sql`
      select name from public.time_zones
       where name = ${input.timezone} limit 1
    `)) as unknown as Array<{ name: string }>;
    if (zones.length === 0) {
      fieldErrors.timezone = 'Choose a time zone from the list';
    }
  }
  if (input.currency !== undefined) {
    const currencies = (await ctx.db.execute(sql`
      select code from public.currencies
       where code = ${input.currency} limit 1
    `)) as unknown as Array<{ code: string }>;
    if (currencies.length === 0) {
      fieldErrors.currency = 'Choose a currency from the list';
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }

  // Immutability seams (see header). Messages mirror the words the
  // Phase 5/9 triggers will raise so the UI copy does not change.
  if (input.slug !== undefined && input.slug !== current.slug) {
    const bookings = await relationRowCount(ctx, 'appointments');
    if (bookings > 0) {
      throw new ConflictError(
        'Changing this would break links your clients already have',
        {
          slug: 'Changing this would break links your clients already have',
        },
      );
    }
    const clash = (await ctx.db.execute(sql`
      select id::text as id
        from public.tenants
       where slug = ${input.slug} and deleted_at is null and id <> ${ctx.tenantId}
       limit 1
    `)) as unknown as Array<{ id: string }>;
    if (clash.length > 0) {
      throw new SlugTakenError();
    }
  }
  if (input.timezone !== undefined && input.timezone !== current.timezone) {
    const appointments = await relationRowCount(ctx, 'appointments');
    if (appointments > 0) {
      throw new ConflictError(
        'Time zone is immutable after the first appointment',
        { timezone: 'Time zone is immutable after the first appointment' },
      );
    }
  }
  if (input.currency !== undefined && input.currency !== current.currency) {
    const visits = await relationRowCount(ctx, 'visits');
    if (visits > 0) {
      throw new ConflictError('Currency is immutable after the first payment', {
        currency: 'Currency is immutable after the first payment',
      });
    }
  }

  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  for (const [field, column] of Object.entries(FIELD_COLUMNS)) {
    const value = (input as Record<string, unknown>)[field];
    if (value !== undefined) {
      fragments.push(
        sql
          .raw(column) // column names are the allow-list above, never client input
          .append(sql` = ${value}`),
      );
      changedFields.push(field);
    }
  }
  if (fragments.length === 0) {
    return { changedFields: [] };
  }

  try {
    await ctx.db.execute(sql`
      update public.tenants
         set ${sql.join(fragments, sql.raw(', '))}
       where id = ${ctx.tenantId}
    `);
  } catch (error) {
    if (pgErrorCode(error) === '23505') {
      throw new SlugTakenError();
    }
    throw error;
  }
  return { changedFields };
}
