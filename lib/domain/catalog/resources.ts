import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError, NotFoundError } from '../tenancy/errors';
import { getService } from './services';
import type {
  CreateResourceInput,
  ResourceKind,
  SetServiceResourcesInput,
  UpdateResourceInput,
} from './schema';

// Resources (0005): location-scoped tenant CRUD plus the
// service_resources replace-set. service_resources RLS is bespoke
// in 0005 (tenant derived from the parent service) and DOES carry
// a delete policy, so replace-set runs under withTenant. Links
// validate against LIVE resources only — an archived resource
// cannot be newly assigned (mirrors the active-only service
// validation in setStaffServices).

export interface ResourceRecord {
  id: string;
  locationId: string;
  name: string;
  kind: ResourceKind;
  description: string | null;
  isActive: boolean;
  archivedAt: string | null;
}

interface ResourceRow {
  id: string;
  location_id: string;
  name: string;
  kind: string;
  description: string | null;
  is_active: boolean;
  archived_at: string | null;
}

const RESOURCE_COLUMNS = sql`
  id::text as id, location_id::text as location_id, name,
  kind, description, is_active, archived_at::text as archived_at
`;

function toResourceRecord(row: ResourceRow): ResourceRecord {
  return {
    id: row.id,
    locationId: row.location_id,
    name: row.name,
    kind: row.kind as ResourceKind,
    description: row.description,
    isActive: row.is_active,
    archivedAt: row.archived_at,
  };
}

export async function assertLocationBelongs(
  ctx: TenantContext,
  locationId: string,
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.locations
     where id = ${locationId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (rows.length === 0) {
    throw new InvalidReferenceError({
      locationId: 'Choose a location from the list',
    });
  }
}

export async function getResource(
  ctx: TenantContext,
  resourceId: string,
): Promise<ResourceRecord> {
  const rows = (await ctx.db.execute(sql`
    select ${RESOURCE_COLUMNS}
      from public.resources
     where id = ${resourceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as ResourceRow[];
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Resource not found in this workspace.');
  }
  return toResourceRecord(row);
}

export async function listResourcesByLocation(
  ctx: TenantContext,
  locationId: string,
  includeArchived = false,
): Promise<ResourceRecord[]> {
  await assertLocationBelongs(ctx, locationId);
  const rows = (await ctx.db.execute(sql`
    select ${RESOURCE_COLUMNS}
      from public.resources
     where tenant_id = ${ctx.tenantId} and location_id = ${locationId}
       and (${includeArchived} or archived_at is null)
     order by created_at asc
  `)) as unknown as ResourceRow[];
  return rows.map(toResourceRecord);
}

export async function createResource(
  ctx: TenantContext,
  input: CreateResourceInput,
): Promise<{ resourceId: string }> {
  await assertLocationBelongs(ctx, input.locationId);
  const inserted = (await ctx.db.execute(sql`
    insert into public.resources
      (tenant_id, location_id, name, kind, description, is_active)
    values (${ctx.tenantId}, ${input.locationId}, ${input.name},
            ${input.kind ?? 'room'}, ${input.description ?? null},
            ${input.isActive ?? true})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const resourceId = inserted[0]?.id;
  if (!resourceId) {
    throw new Error('createResource: insert returned no row');
  }
  return { resourceId };
}

export async function updateResource(
  ctx: TenantContext,
  resourceId: string,
  input: UpdateResourceInput,
): Promise<{ resourceId: string; changedFields: string[] }> {
  await getResource(ctx, resourceId);
  if (input.locationId !== undefined) {
    await assertLocationBelongs(ctx, input.locationId);
  }
  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  const set = (field: string, fragment: SQL) => {
    fragments.push(fragment);
    changedFields.push(field);
  };
  if (input.locationId !== undefined) {
    set('locationId', sql`location_id = ${input.locationId}`);
  }
  if (input.name !== undefined) {
    set('name', sql`name = ${input.name}`);
  }
  if (input.kind !== undefined) {
    set('kind', sql`kind = ${input.kind}`);
  }
  if (input.description !== undefined) {
    set('description', sql`description = ${input.description}`);
  }
  if (input.isActive !== undefined) {
    set('isActive', sql`is_active = ${input.isActive}`);
  }
  if (fragments.length === 0) {
    return { resourceId, changedFields };
  }
  await ctx.db.execute(sql`
    update public.resources
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${resourceId} and tenant_id = ${ctx.tenantId}
  `);
  return { resourceId, changedFields };
}

export async function archiveResource(
  ctx: TenantContext,
  resourceId: string,
): Promise<{ resourceId: string }> {
  await getResource(ctx, resourceId);
  await ctx.db.execute(sql`
    update public.resources
       set archived_at = now()
     where id = ${resourceId} and tenant_id = ${ctx.tenantId}
  `);
  return { resourceId };
}

export interface ServiceResourceLink {
  resourceId: string;
  requirement: 'required' | 'optional';
}

export async function listServiceResources(
  ctx: TenantContext,
  serviceId: string,
): Promise<ServiceResourceLink[]> {
  await getService(ctx, serviceId);
  const rows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id,
           requirement::text as requirement
      from public.service_resources
     where service_id = ${serviceId}
     order by resource_id asc
  `)) as unknown as Array<{ resource_id: string; requirement: string }>;
  return rows.map((row) => ({
    resourceId: row.resource_id,
    requirement: row.requirement as ServiceResourceLink['requirement'],
  }));
}

// Replace-set: absence of a link row IS the 'none' requirement
// (the enum has only required|optional in 0005).
export async function setServiceResources(
  ctx: TenantContext,
  serviceId: string,
  input: SetServiceResourcesInput,
): Promise<{ serviceId: string; resourceIds: string[] }> {
  await getService(ctx, serviceId);
  const links = input.links;
  const uniqueIds = [...new Set(links.map((link) => link.resourceId))];
  if (uniqueIds.length > 0) {
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.resources
       where tenant_id = ${ctx.tenantId} and archived_at is null
    `)) as unknown as Array<{ id: string }>;
    const valid = new Set(rows.map((row) => row.id));
    if (uniqueIds.some((id) => !valid.has(id))) {
      throw new InvalidReferenceError({
        links: 'Choose resources from the list',
      });
    }
  }
  await ctx.db.execute(sql`
    delete from public.service_resources where service_id = ${serviceId}
  `);
  const byId = new Map(
    links.map((link) => [link.resourceId, link.requirement]),
  );
  for (const resourceId of uniqueIds) {
    await ctx.db.execute(sql`
      insert into public.service_resources (service_id, resource_id, requirement)
      values (${serviceId}, ${resourceId}, ${byId.get(resourceId) ?? 'required'})
    `);
  }
  return { serviceId, resourceIds: uniqueIds };
}
