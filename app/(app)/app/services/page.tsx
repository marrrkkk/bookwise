import { loadServicesPageData } from '@/lib/actions/handlers';
import {
  archiveServiceAction,
  reorderServicesAction,
  restoreServiceAction,
} from '@/lib/actions/catalog';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { EmptyState } from '@/components/ui/empty-state';
import { requireTenantContext } from '../guard';
import type { ServicesPageData } from './catalog-types';
import { ServicesList } from './services-list';

// Services list (inventory: grouped by category, drag to reorder;
// §3.1: every role can read, only service:write roles see primary
// actions). Loader lives in handlers.ts per the T-C pattern; the
// cast keeps the page shape local while C-A's loader lands.

export default async function ServicesPage() {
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
    (await loadServicesPageData()) as unknown as Partial<ServicesPageData>;
  const services = loaded.services ?? [];
  const categories = loaded.categories ?? [];
  const currency = loaded.currency ?? '';
  const canWrite = can(role, 'service:write');

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Services"
        description="What you offer, in the order clients see it."
        actions={
          <>
            <Button asChild variant="secondary">
              <a href="/app/services/categories">Categories</a>
            </Button>
            <Button asChild variant="secondary">
              <a href="/app/services/addons">Add-ons</a>
            </Button>
            {canWrite ? (
              <Button asChild>
                <a href="/app/services/new">Add service</a>
              </Button>
            ) : null}
          </>
        }
      />
      <ServicesList
        services={services}
        categories={categories}
        currency={currency}
        canWrite={canWrite}
        reorderServicesAction={reorderServicesAction}
        archiveServiceAction={archiveServiceAction}
        restoreServiceAction={restoreServiceAction}
      />
    </div>
  );
}
