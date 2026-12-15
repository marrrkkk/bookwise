import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError } from '../tenancy/errors';
import { slugify, type CreateServiceInput } from '../tenancy/schema';
import { toMinorUnits, InvalidPriceError } from './pricing';

// Service creation (0005 catalog; onboarding step 3 manual path).
// Validation mirrors the services DDL checks and lands on
// fieldErrors (durationMinutes / priceMajor / bufferAfterMinutes) so
// the form highlights the field. Slugs derive from the name and
// de-collide with a numeric suffix inside the tenant.

export async function getTenantCurrencyExponent(
  ctx: TenantContext,
): Promise<number> {
  const rows = (await ctx.db.execute(sql`
    select c.minor_unit as minor_unit
      from public.tenants t
      join public.currencies c on c.code = t.currency
     where t.id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ minor_unit: number }>;
  const exponent = rows[0]?.minor_unit;
  if (exponent === undefined) {
    throw new Error('createService: tenant currency exponent not found');
  }
  return exponent;
}

export async function findOrCreateCategory(
  ctx: TenantContext,
  categoryName: string,
): Promise<string> {
  const existing = (await ctx.db.execute(sql`
    select id::text as id
      from public.service_categories
     where tenant_id = ${ctx.tenantId}
       and name = ${categoryName}
       and archived_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (existing[0]?.id) {
    return existing[0].id;
  }
  const counts = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.service_categories
     where tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ n: number }>;
  const inserted = (await ctx.db.execute(sql`
    insert into public.service_categories (tenant_id, name, position)
    values (${ctx.tenantId}, ${categoryName}, ${counts[0]?.n ?? 0})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const categoryId = inserted[0]?.id;
  if (!categoryId) {
    throw new Error('findOrCreateCategory: insert returned no row');
  }
  return categoryId;
}

export interface InsertServiceFields {
  name: string;
  durationMinutes: number;
  priceMinorUnits: number;
  bufferAfterMinutes: number;
  categoryId: string | null;
  kind: 'appointment' | 'class';
  capacity: number;
  visibility: 'public' | 'link' | 'hidden';
  // Phase 4 full-editor fields (optional; template/manual callers
  // omit them and get the DB defaults/nulls):
  slug?: string;
  description?: string | null;
  imageUrl?: string | null;
  color?: string | null;
  bufferBeforeMinutes?: number;
  depositMode?: 'none' | 'fixed' | 'percent' | 'full';
  depositValueMinor?: number | null;
  depositPercentBps?: number | null;
  taxRateBps?: number | null;
  taxInclusive?: boolean;
  minNoticeMinutes?: number | null;
  maxAdvanceDays?: number | null;
  maxPerClientPerDay?: number | null;
  requiresApproval?: boolean;
}

async function uniqueServiceSlug(
  ctx: TenantContext,
  name: string,
): Promise<string> {
  const base = slugify(name);
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.services
       where tenant_id = ${ctx.tenantId} and slug = ${candidate}
         and archived_at is null
       limit 1
    `)) as unknown as Array<{ id: string }>;
    if (rows.length === 0) {
      return candidate;
    }
  }
  throw new InvalidReferenceError({
    name: 'A service with this name already exists',
  });
}

export async function insertService(
  ctx: TenantContext,
  fields: InsertServiceFields,
): Promise<string> {
  // An explicit slug arrives pre-checked for uniqueness by the
  // caller (services.ts); otherwise slugify+decollide from name.
  const slug = fields.slug ?? (await uniqueServiceSlug(ctx, fields.name));
  const counts = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.services
     where tenant_id = ${ctx.tenantId} and archived_at is null
  `)) as unknown as Array<{ n: number }>;
  const inserted = (await ctx.db.execute(sql`
    insert into public.services
      (tenant_id, category_id, kind, name, slug, description, image_url,
       color, duration_minutes, buffer_before_minutes, buffer_after_minutes,
       price_minor, tax_rate_bps, tax_inclusive, visibility,
       min_notice_minutes, max_advance_days, max_per_client_per_day,
       requires_approval, deposit_mode, deposit_value_minor,
       deposit_percent_bps, capacity, position)
    values
      (${ctx.tenantId}, ${fields.categoryId}, ${fields.kind}, ${fields.name},
       ${slug}, ${fields.description ?? null}, ${fields.imageUrl ?? null},
       ${fields.color ?? null}, ${fields.durationMinutes},
       ${fields.bufferBeforeMinutes ?? 0}, ${fields.bufferAfterMinutes},
       ${fields.priceMinorUnits}, ${fields.taxRateBps ?? null},
       ${fields.taxInclusive ?? false}, ${fields.visibility},
       ${fields.minNoticeMinutes ?? null}, ${fields.maxAdvanceDays ?? null},
       ${fields.maxPerClientPerDay ?? null},
       ${fields.requiresApproval ?? false},
       ${fields.depositMode ?? 'none'},
       ${fields.depositValueMinor ?? null},
       ${fields.depositPercentBps ?? null},
       ${fields.capacity}, ${counts[0]?.n ?? 0})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const serviceId = inserted[0]?.id;
  if (!serviceId) {
    throw new Error('insertService: insert returned no row');
  }
  return serviceId;
}

export function validateServiceInput(input: {
  durationMinutes: number;
  bufferAfterMinutes: number;
}): void {
  const fieldErrors: Record<string, string> = {};
  if (
    !Number.isInteger(input.durationMinutes) ||
    input.durationMinutes < 5 ||
    input.durationMinutes > 1440 ||
    input.durationMinutes % 5 !== 0
  ) {
    fieldErrors.durationMinutes =
      'Duration must be between 5 and 1440 minutes, in multiples of 5';
  }
  if (
    !Number.isInteger(input.bufferAfterMinutes) ||
    input.bufferAfterMinutes < 0 ||
    input.bufferAfterMinutes > 240
  ) {
    fieldErrors.bufferAfterMinutes =
      'Buffer after must be between 0 and 240 minutes';
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }
}

export async function createServiceManual(
  ctx: TenantContext,
  input: CreateServiceInput,
): Promise<{ serviceId: string }> {
  const bufferAfterMinutes = input.bufferAfterMinutes ?? 0;
  validateServiceInput({
    durationMinutes: input.durationMinutes,
    bufferAfterMinutes,
  });
  const exponent = await getTenantCurrencyExponent(ctx);
  let priceMinorUnits: number;
  try {
    priceMinorUnits = toMinorUnits(input.priceMajor, exponent);
  } catch (error) {
    if (error instanceof InvalidPriceError) {
      throw new InvalidReferenceError({ priceMajor: error.message });
    }
    throw error;
  }
  const categoryId = input.categoryName
    ? await findOrCreateCategory(ctx, input.categoryName)
    : null;
  const serviceId = await insertService(ctx, {
    name: input.name,
    durationMinutes: input.durationMinutes,
    priceMinorUnits,
    bufferAfterMinutes,
    categoryId,
    kind: 'appointment',
    capacity: 1,
    visibility: input.showOnBookingPage === false ? 'hidden' : 'public',
  });
  return { serviceId };
}
