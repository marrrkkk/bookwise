import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError, NotFoundError } from '../tenancy/errors';
import type {
  CreateCategoryInput,
  UpdateCategoryInput,
} from './schema';

// Service categories (0005): tenant-scoped CRUD with position
// ordering. Archiving (not deleting) keeps services' category_id
// intact historically; the FK is ON DELETE SET NULL for hard
// deletes, which this surface never performs.

export interface CategoryRecord {
  id: string;
  name: string;
  description: string | null;
  position: number;
  archivedAt: string | null;
}

interface CategoryRow {
  id: string;
  name: string;
  description: string | null;
  position: number;
  archived_at: string | null;
}

const CATEGORY_COLUMNS = sql`
  id::text as id, name, description, position, archived_at::text as archived_at
`;

function toCategoryRecord(row: CategoryRow): CategoryRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    position: row.position,
    archivedAt: row.archived_at,
  };
}

export async function assertCategoryBelongs(
  ctx: TenantContext,
  categoryId: string,
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.service_categories
     where id = ${categoryId} and tenant_id = ${ctx.tenantId}
       and archived_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (rows.length === 0) {
    throw new InvalidReferenceError({
      categoryId: 'Choose a category from the list',
    });
  }
}

export async function getCategory(
  ctx: TenantContext,
  categoryId: string,
): Promise<CategoryRecord> {
  const rows = (await ctx.db.execute(sql`
    select ${CATEGORY_COLUMNS}
      from public.service_categories
     where id = ${categoryId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as CategoryRow[];
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Category not found in this workspace.');
  }
  return toCategoryRecord(row);
}

export async function listCategories(
  ctx: TenantContext,
  includeArchived = false,
): Promise<CategoryRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select ${CATEGORY_COLUMNS}
      from public.service_categories
     where tenant_id = ${ctx.tenantId}
       and (${includeArchived} or archived_at is null)
     order by position asc, created_at asc
  `)) as unknown as CategoryRow[];
  return rows.map(toCategoryRecord);
}

export async function createCategory(
  ctx: TenantContext,
  input: CreateCategoryInput,
): Promise<{ categoryId: string }> {
  const counts = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.service_categories
     where tenant_id = ${ctx.tenantId} and archived_at is null
  `)) as unknown as Array<{ n: number }>;
  const inserted = (await ctx.db.execute(sql`
    insert into public.service_categories (tenant_id, name, description, position)
    values (${ctx.tenantId}, ${input.name}, ${input.description ?? null},
            ${counts[0]?.n ?? 0})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const categoryId = inserted[0]?.id;
  if (!categoryId) {
    throw new Error('createCategory: insert returned no row');
  }
  return { categoryId };
}

export async function updateCategory(
  ctx: TenantContext,
  categoryId: string,
  input: UpdateCategoryInput,
): Promise<{ categoryId: string; changedFields: string[] }> {
  await getCategory(ctx, categoryId);
  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  if (input.name !== undefined) {
    fragments.push(sql`name = ${input.name}`);
    changedFields.push('name');
  }
  if (input.description !== undefined) {
    fragments.push(sql`description = ${input.description}`);
    changedFields.push('description');
  }
  if (fragments.length === 0) {
    return { categoryId, changedFields };
  }
  await ctx.db.execute(sql`
    update public.service_categories
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${categoryId} and tenant_id = ${ctx.tenantId}
  `);
  return { categoryId, changedFields };
}

export async function archiveCategory(
  ctx: TenantContext,
  categoryId: string,
): Promise<{ categoryId: string }> {
  await getCategory(ctx, categoryId);
  await ctx.db.execute(sql`
    update public.service_categories
       set archived_at = now()
     where id = ${categoryId} and tenant_id = ${ctx.tenantId}
  `);
  return { categoryId };
}

export async function reorderCategories(
  ctx: TenantContext,
  orderedIds: string[],
): Promise<{ orderedIds: string[] }> {
  const uniqueIds = [...new Set(orderedIds)];
  if (uniqueIds.length > 0) {
    const rows = (await ctx.db.execute(sql`
      select id::text as id
        from public.service_categories
       where tenant_id = ${ctx.tenantId} and archived_at is null
    `)) as unknown as Array<{ id: string }>;
    const valid = new Set(rows.map((row) => row.id));
    if (uniqueIds.some((id) => !valid.has(id))) {
      throw new InvalidReferenceError({
        orderedIds: 'Choose categories from the list',
      });
    }
  }
  for (const [index, categoryId] of uniqueIds.entries()) {
    await ctx.db.execute(sql`
      update public.service_categories
         set position = ${index}
       where id = ${categoryId} and tenant_id = ${ctx.tenantId}
    `);
  }
  return { orderedIds: uniqueIds };
}
