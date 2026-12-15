import { loadAddonsPageData } from '@/lib/actions/handlers';
import {
  archiveAddonAction,
  createAddonAction,
  updateAddonAction,
} from '@/lib/actions/catalog';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import type { AddonsPageData } from '../catalog-types';
import { AddonsManager } from './addons-manager';

// Add-ons CRUD (inventory /app/services/addons, compact list,
// 720px). Linking lives in the service editor's Add-ons tab.

export default async function AddonsPage() {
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
    (await loadAddonsPageData()) as unknown as Partial<AddonsPageData>;

  return (
    <div className="flex w-full max-w-180 flex-col gap-6">
      <PageHeader
        title="Add-ons"
        description="Extras clients can add to a service, with their own time and price."
      />
      <AddonsManager
        addons={loaded.addons ?? []}
        currency={loaded.currency ?? ''}
        canWrite={can(role, 'service:write')}
        createAddonAction={createAddonAction}
        updateAddonAction={updateAddonAction}
        archiveAddonAction={archiveAddonAction}
      />
    </div>
  );
}
