import { loadCategoriesPageData } from '@/lib/actions/handlers';
import {
  archiveCategoryAction,
  createCategoryAction,
  reorderCategoriesAction,
  updateCategoryAction,
} from '@/lib/actions/catalog';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import type { CategoriesPageData } from '../catalog-types';
import { CategoriesManager } from './categories-manager';

// Categories CRUD + order (inventory /app/services/categories,
// compact list, 720px).

export default async function CategoriesPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!canAccess(role, 'services')) {
    return (
      <EmptyState
        title="You don't have access to services"
        message="Ask an owner if you need a change."
      />
    );
  }

  const loaded =
    (await loadCategoriesPageData()) as unknown as Partial<CategoriesPageData>;

  return (
    <div className="flex w-full max-w-180 flex-col gap-6">
      <PageHeader
        title="Categories"
        description="Groups on your booking page, in order."
      />
      <CategoriesManager
        categories={loaded.categories ?? []}
        canWrite={can(role, 'service:write')}
        createCategoryAction={createCategoryAction}
        updateCategoryAction={updateCategoryAction}
        archiveCategoryAction={archiveCategoryAction}
        reorderCategoriesAction={reorderCategoriesAction}
      />
    </div>
  );
}
