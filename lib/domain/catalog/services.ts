import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError, NotFoundError } from '../tenancy/errors';
import { assertCategoryBelongs } from './categories';
import {
  findOrCreateCategory,
  getTenantCurrencyExponent,
  insertService,
} from './createService';
import { InvalidPriceError, toMinorUnits } from './pricing';
import type { CreateServiceCatalogInput } from './schema';

// Service CRUD (0005 catalog, Phase 4 full editor).
// updateService lives in ./updateService (one concern per file);
// both share assertServiceValues + the slug uniqueness check here.

export interface ServiceRecord {
  id: string;
  categoryId: string | null;
  kind: string;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  color: string | null;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  priceMinor: number;
  taxRateBps: number | null;
  taxInclusive: boolean;
  visibility: string;
  minNoticeMinutes: number | null;
  maxAdvanceDays: number | null;
  maxPerClientPerDay: number | null;
  requiresApproval: boolean;
  depositMode: string;
  depositValueMinor: number | null;
  depositPercentBps: number | null;
  capacity: number;
  position: number;
  archivedAt: string | null;
}

interface ServiceRow {
  id: string;
  category_id: string | null;
  kind: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  color: string | null;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  price_minor_text: string;
  tax_rate_bps: number | null;
  tax_inclusive: boolean;
  visibility: string;
  min_notice_minutes: number | null;
  max_advance_days: number | null;
  max_per_client_per_day: number | null;
  requires_approval: boolean;
  deposit_mode: string;
  deposit_value_text: string | null;
  deposit_percent_bps: number | null;
  capacity: number;
  position: number;
  archived_at: string | null;
}

export const SERVICE_COLUMNS = sql`
  id::text as id, category_id::text as category_id, kind::text as kind,
  name, slug::text as slug, description, image_url, color,
  duration_minutes, buffer_before_minutes, buffer_after_minutes,
  price_minor::text as price_minor_text, tax_rate_bps, tax_inclusive,
  visibility::text as visibility, min_notice_minutes, max_advance_days,
  max_per_client_per_day, requires_approval, deposit_mode::text as deposit_mode,
  deposit_value_minor::text as deposit_value_text, deposit_percent_bps,
  capacity, position, archived_at::text as archived_at
`;

export function toServiceRecord(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    categoryId: row.category_id,
    kind: row.kind,
    name: row.name,
    slug: row.slug,
    description: row.description,
    imageUrl: row.image_url,
    color: row.color,
    durationMinutes: row.duration_minutes,
    bufferBeforeMinutes: row.buffer_before_minutes,
    bufferAfterMinutes: row.buffer_after_minutes,
    priceMinor: Number(row.price_minor_text),
    taxRateBps: row.tax_rate_bps,
    taxInclusive: row.tax_inclusive,
    visibility: row.visibility,
    minNoticeMinutes: row.min_notice_minutes,
    maxAdvanceDays: row.max_advance_days,
    maxPerClientPerDay: row.max_per_client_per_day,
    requiresApproval: row.requires_approval,
    depositMode: row.deposit_mode,
    depositValueMinor:
      row.deposit_value_text === null
        ? null
        : Number(row.deposit_value_text),
    depositPercentBps: row.deposit_percent_bps,
    capacity: row.capacity,
    position: row.position,
    archivedAt: row.archived_at,
  };
}

// Merged-row invariants (DDL checks re-stated so a direct domain
// call, not only the zod layer, fails with fieldErrors). Deposit
// predicate mirrors ck_services__deposit_consistent exactly;
// class capacity >= 2 / appointment = 1 mirrors 0005 (the domain
// doc's ">= 1" for classes loses to the schema, per ruling).
export function assertServiceValues(values: {
  kind: string;
  capacity: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  deposit: {
    depositMode: string;
    depositValueMinor?: number | null;
    depositPercentBps?: number | null;
  };
}): void {
  const fieldErrors: Record<string, string> = {};
  if (
    !Number.isInteger(values.bufferBeforeMinutes) ||
    values.bufferBeforeMinutes < 0 ||
    values.bufferBeforeMinutes > 240
  ) {
    fieldErrors.bufferBeforeMinutes =
      'Buffer before must be between 0 and 240 minutes';
  }
  if (
    !Number.isInteger(values.bufferAfterMinutes) ||
    values.bufferAfterMinutes < 0 ||
    values.bufferAfterMinutes > 240
  ) {
    fieldErrors.bufferAfterMinutes =
      'Buffer after must be between 0 and 240 minutes';
  }
  if (values.kind === 'class' && values.capacity < 2) {
    fieldErrors.capacity = 'A class needs capacity of at least 2';
  }
  if (values.kind === 'appointment' && values.capacity !== 1) {
    fieldErrors.capacity = 'An appointment has capacity 1';
  }
  const { depositMode, depositValueMinor, depositPercentBps } =
    values.deposit;
  if (depositMode === 'none') {
    if (depositValueMinor != null) {
      fieldErrors.depositValueMinor =
        'Clear the deposit amount when no deposit is required';
    }
    if (depositPercentBps != null) {
      fieldErrors.depositPercentBps =
        'Clear the deposit percent when no deposit is required';
    }
  } else if (depositMode === 'fixed') {
    if (depositValueMinor == null || depositValueMinor <= 0) {
      fieldErrors.depositValueMinor = 'Enter a deposit amount above 0';
    }
  } else if (depositMode === 'percent') {
    if (depositPercentBps == null || depositPercentBps <= 0) {
      fieldErrors.depositPercentBps = 'Enter a deposit percent above 0';
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }
}

// Active-service slug uniqueness inside the tenant (the partial
// unique index uq_services__tenant_slug). citext compares
// case-insensitively; excludeId supports the update self-row.
export async function assertServiceSlugFree(
  ctx: TenantContext,
  slug: string,
  excludeId?: string,
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.services
     where tenant_id = ${ctx.tenantId} and slug = ${slug}
       and archived_at is null
       and (${excludeId ?? null}::uuid is null or id <> ${excludeId ?? null})
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (rows.length > 0) {
    throw new InvalidReferenceError({
      slug: 'That link is already used by another service',
    });
  }
}

export async function getService(
  ctx: TenantContext,
  serviceId: string,
): Promise<ServiceRecord> {
  const rows = (await ctx.db.execute(sql`
    select ${SERVICE_COLUMNS}
      from public.services
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as ServiceRow[];
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Service not found in this workspace.');
  }
  return toServiceRecord(row);
}

export async function listServices(
  ctx: TenantContext,
  includeArchived = false,
): Promise<ServiceRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select ${SERVICE_COLUMNS}
      from public.services
     where tenant_id = ${ctx.tenantId}
       and (${includeArchived} or archived_at is null)
     order by position asc, created_at asc
  `)) as unknown as ServiceRow[];
  return rows.map(toServiceRecord);
}

export async function createService(
  ctx: TenantContext,
  input: CreateServiceCatalogInput,
): Promise<{ serviceId: string }> {
  const kind = input.kind ?? 'appointment';
  const capacity =
    input.capacity ?? (kind === 'class' ? 2 : 1);
  const depositMode = input.depositMode ?? 'none';
  assertServiceValues({
    kind,
    capacity,
    bufferBeforeMinutes: input.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: input.bufferAfterMinutes ?? 0,
    deposit: {
      depositMode,
      depositValueMinor:
        depositMode === 'none' ? null : (input.depositValueMinor ?? null),
      depositPercentBps:
        depositMode === 'none' ? null : (input.depositPercentBps ?? null),
    },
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

  let categoryId: string | null = null;
  if (input.categoryId != null) {
    await assertCategoryBelongs(ctx, input.categoryId);
    categoryId = input.categoryId;
  } else if (input.categoryName) {
    categoryId = await findOrCreateCategory(ctx, input.categoryName);
  }

  if (input.slug !== undefined) {
    await assertServiceSlugFree(ctx, input.slug);
  }

  const visibility =
    input.visibility ??
    (input.showOnBookingPage === false ? 'hidden' : 'public');
  const serviceId = await insertService(ctx, {
    name: input.name,
    slug: input.slug,
    description: input.description ?? null,
    imageUrl: input.imageUrl ?? null,
    color: input.color ?? null,
    durationMinutes: input.durationMinutes,
    bufferBeforeMinutes: input.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: input.bufferAfterMinutes ?? 0,
    priceMinorUnits,
    taxRateBps: input.taxRateBps ?? null,
    taxInclusive: input.taxInclusive ?? false,
    visibility,
    minNoticeMinutes: input.minNoticeMinutes ?? null,
    maxAdvanceDays: input.maxAdvanceDays ?? null,
    maxPerClientPerDay: input.maxPerClientPerDay ?? null,
    requiresApproval: input.requiresApproval ?? false,
    depositMode,
    depositValueMinor:
      depositMode === 'none' ? null : (input.depositValueMinor ?? null),
    depositPercentBps:
      depositMode === 'none' ? null : (input.depositPercentBps ?? null),
    categoryId,
    kind,
    capacity,
  });
  return { serviceId };
}

export async function archiveService(
  ctx: TenantContext,
  serviceId: string,
): Promise<{ serviceId: string }> {
  await getService(ctx, serviceId);
  await ctx.db.execute(sql`
    update public.services
       set archived_at = now()
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
  `);
  return { serviceId };
}

export async function restoreService(
  ctx: TenantContext,
  serviceId: string,
): Promise<{ serviceId: string }> {
  const current = await getService(ctx, serviceId);
  await assertServiceSlugFree(ctx, current.slug, serviceId);
  await ctx.db.execute(sql`
    update public.services
       set archived_at = null
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
  `);
  return { serviceId };
}

export async function reorderServices(
  ctx: TenantContext,
  orderedIds: string[],
): Promise<{ orderedIds: string[] }> {
  const uniqueIds = [...new Set(orderedIds)];
  if (uniqueIds.length > 0) {
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.services
       where tenant_id = ${ctx.tenantId} and archived_at is null
    `)) as unknown as Array<{ id: string }>;
    const valid = new Set(rows.map((row) => row.id));
    if (uniqueIds.some((id) => !valid.has(id))) {
      throw new InvalidReferenceError({
        orderedIds: 'Choose services from the list',
      });
    }
  }
  for (const [index, serviceId] of uniqueIds.entries()) {
    await ctx.db.execute(sql`
      update public.services
         set position = ${index}
       where id = ${serviceId} and tenant_id = ${ctx.tenantId}
    `);
  }
  return { orderedIds: uniqueIds };
}
