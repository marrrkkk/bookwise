import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import {
  InvalidReferenceError,
  NotFoundError,
} from '../tenancy/errors';
import { getTenantCurrencyExponent } from './createService';
import { getService } from './services';
import { InvalidPriceError, toMinorUnits } from './pricing';
import type {
  CreateAddonInput,
  SetServiceAddonsInput,
  UpdateAddonInput,
} from './schema';

// Addons (0005): tenant CRUD plus the service_addons replace-set.
// service_addons RLS is bespoke in 0005 (tenant derived from the
// parent service) and DOES carry a delete policy, so replace-set
// delete+insert runs under withTenant like staff_services.

export interface AddonRecord {
  id: string;
  name: string;
  durationMinutes: number;
  priceMinor: number;
  archivedAt: string | null;
}

interface AddonRow {
  id: string;
  name: string;
  duration_minutes: number;
  price_minor_text: string;
  archived_at: string | null;
}

const ADDON_COLUMNS = sql`
  id::text as id, name, duration_minutes,
  price_minor::text as price_minor_text, archived_at::text as archived_at
`;

function toAddonRecord(row: AddonRow): AddonRecord {
  return {
    id: row.id,
    name: row.name,
    durationMinutes: row.duration_minutes,
    priceMinor: Number(row.price_minor_text),
    archivedAt: row.archived_at,
  };
}

export async function getAddon(
  ctx: TenantContext,
  addonId: string,
): Promise<AddonRecord> {
  const rows = (await ctx.db.execute(sql`
    select ${ADDON_COLUMNS}
      from public.addons
     where id = ${addonId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as AddonRow[];
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Addon not found in this workspace.');
  }
  return toAddonRecord(row);
}

export async function listAddons(
  ctx: TenantContext,
  includeArchived = false,
): Promise<AddonRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select ${ADDON_COLUMNS}
      from public.addons
     where tenant_id = ${ctx.tenantId}
       and (${includeArchived} or archived_at is null)
     order by created_at asc
  `)) as unknown as AddonRow[];
  return rows.map(toAddonRecord);
}

async function addonPriceMinor(
  ctx: TenantContext,
  priceMajor: string | undefined,
): Promise<number | undefined> {
  if (priceMajor === undefined) {
    return undefined;
  }
  const exponent = await getTenantCurrencyExponent(ctx);
  try {
    return toMinorUnits(priceMajor, exponent);
  } catch (error) {
    if (error instanceof InvalidPriceError) {
      throw new InvalidReferenceError({ priceMajor: error.message });
    }
    throw error;
  }
}

export async function createAddon(
  ctx: TenantContext,
  input: CreateAddonInput,
): Promise<{ addonId: string }> {
  const priceMinorUnits = (await addonPriceMinor(ctx, input.priceMajor)) ?? 0;
  const inserted = (await ctx.db.execute(sql`
    insert into public.addons (tenant_id, name, duration_minutes, price_minor)
    values (${ctx.tenantId}, ${input.name},
            ${input.durationMinutes ?? 0}, ${priceMinorUnits})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const addonId = inserted[0]?.id;
  if (!addonId) {
    throw new Error('createAddon: insert returned no row');
  }
  return { addonId };
}

export async function updateAddon(
  ctx: TenantContext,
  addonId: string,
  input: UpdateAddonInput,
): Promise<{ addonId: string; changedFields: string[] }> {
  await getAddon(ctx, addonId);
  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  if (input.name !== undefined) {
    fragments.push(sql`name = ${input.name}`);
    changedFields.push('name');
  }
  if (input.durationMinutes !== undefined) {
    fragments.push(sql`duration_minutes = ${input.durationMinutes}`);
    changedFields.push('durationMinutes');
  }
  const priceMinorUnits = await addonPriceMinor(ctx, input.priceMajor);
  if (priceMinorUnits !== undefined) {
    fragments.push(sql`price_minor = ${priceMinorUnits}`);
    changedFields.push('priceMajor');
  }
  if (fragments.length === 0) {
    return { addonId, changedFields };
  }
  await ctx.db.execute(sql`
    update public.addons
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${addonId} and tenant_id = ${ctx.tenantId}
  `);
  return { addonId, changedFields };
}

export async function archiveAddon(
  ctx: TenantContext,
  addonId: string,
): Promise<{ addonId: string }> {
  await getAddon(ctx, addonId);
  await ctx.db.execute(sql`
    update public.addons
       set archived_at = now()
     where id = ${addonId} and tenant_id = ${ctx.tenantId}
  `);
  return { addonId };
}

export interface ServiceAddonLink {
  addonId: string;
  position: number;
}

export async function listServiceAddons(
  ctx: TenantContext,
  serviceId: string,
): Promise<ServiceAddonLink[]> {
  await getService(ctx, serviceId);
  const rows = (await ctx.db.execute(sql`
    select addon_id::text as addon_id, position
      from public.service_addons
     where service_id = ${serviceId}
     order by position asc, addon_id asc
  `)) as unknown as Array<{ addon_id: string; position: number }>;
  return rows.map((row) => ({ addonId: row.addon_id, position: row.position }));
}

export async function setServiceAddons(
  ctx: TenantContext,
  serviceId: string,
  input: SetServiceAddonsInput,
): Promise<{ serviceId: string; addonIds: string[] }> {
  await getService(ctx, serviceId);
  const links = input.links;
  const uniqueIds = [...new Set(links.map((link) => link.addonId))];
  if (uniqueIds.length > 0) {
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.addons
       where tenant_id = ${ctx.tenantId} and archived_at is null
    `)) as unknown as Array<{ id: string }>;
    const valid = new Set(rows.map((row) => row.id));
    if (uniqueIds.some((id) => !valid.has(id))) {
      throw new InvalidReferenceError({
        links: 'Choose addons from the list',
      });
    }
  }
  await ctx.db.execute(sql`
    delete from public.service_addons where service_id = ${serviceId}
  `);
  const byId = new Map(links.map((link) => [link.addonId, link.position]));
  for (const [index, addonId] of uniqueIds.entries()) {
    await ctx.db.execute(sql`
      insert into public.service_addons (service_id, addon_id, position)
      values (${serviceId}, ${addonId}, ${byId.get(addonId) ?? index})
    `);
  }
  return { serviceId, addonIds: uniqueIds };
}

// Occupied duration (04-domain-model §4.3):
//   occupied = bufferBefore + (duration + Σ addon durations)
//              + bufferAfter
// Pure: the scheduling engine (Phase 5) consumes the same math.
export interface OccupiedServiceInput {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}

export interface OccupiedAddonInput {
  durationMinutes: number;
}

export function occupiedMinutes(
  service: OccupiedServiceInput,
  addons: readonly OccupiedAddonInput[],
): number {
  let addonMinutes = 0;
  for (const addon of addons) {
    addonMinutes += addon.durationMinutes;
  }
  return (
    service.bufferBeforeMinutes +
    service.durationMinutes +
    addonMinutes +
    service.bufferAfterMinutes
  );
}
