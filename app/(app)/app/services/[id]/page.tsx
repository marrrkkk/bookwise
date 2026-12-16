import Link from 'next/link';
import { loadServiceEditorData } from '@/lib/actions/handlers';
import {
  archiveServiceAction,
  createServiceAction,
  previewServiceChangeAction,
  setServiceAddonsAction,
  setServiceResourcesAction,
  setServiceStaffAction,
  updateServiceAction,
} from '@/lib/actions/catalog';
import { attachIntakeFormAction } from '@/lib/actions/forms';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import type { ServiceEditorData } from '../catalog-types';
import { ServiceEditor } from './service-editor';

// Service editor route (inventory: settings form, 720px, sticky
// save). Create mode is the 'new' sentinel on this [id] route —
// /app/services/new resolves here and the loader returns a null
// service with the option lists (deviation from a literal /new
// route, noted in task-cb-report.md). Readonly-visibility roles
// (staff/front_desk/readonly per §3.1) see the same form disabled
// with NO save bar; the shell already carries the one notice for
// the readonly role.

export default async function ServiceEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  const { id } = await params;

  if (!canAccess(role, 'services')) {
    return (
      <EmptyState
        title="You don't have access to services"
        message="Ask an owner if you need a change."
      />
    );
  }

  const canWrite = can(role, 'service:write');
  const isNew = id === 'new';

  if (isNew && !canWrite) {
    return (
      <EmptyState
        title="Only owners and managers can add services"
        message="You can browse your services, but adding one needs a manager or owner."
      />
    );
  }

  const loaded = (await loadServiceEditorData(
    {},
    id,
  )) as unknown as Partial<ServiceEditorData>;
  const data: ServiceEditorData = {
    service: loaded.service ?? null,
    categories: loaded.categories ?? [],
    staff: loaded.staff ?? [],
    staffAssignments: loaded.staffAssignments ?? [],
    resources: loaded.resources ?? [],
    locations: loaded.locations ?? [],
    resourceLinks: loaded.resourceLinks ?? [],
    addons: loaded.addons ?? [],
    addonLinks: loaded.addonLinks ?? [],
    currency: loaded.currency ?? '',
    forms: loaded.forms ?? [],
  };

  if (!isNew && !data.service) {
    return (
      <div className="flex w-full max-w-180 flex-col gap-4">
        <PageHeader title="Service" />
        <Alert variant="danger">
          Service not found in this workspace.{' '}
          <Link
            href="/app/services"
            className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
          >
            Back to the services list
          </Link>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-180 flex-col gap-6">
      <PageHeader
        title={isNew ? 'Add a service' : (data.service?.name ?? 'Service')}
        description={
          isNew
            ? 'Name, price and duration are all a client needs to book it.'
            : 'Change a price here and it applies to new bookings.'
        }
        actions={
          data.service?.archivedAt ? (
            <Badge tone="warning">Archived</Badge>
          ) : undefined
        }
      />
      <ServiceEditor
        data={data}
        readOnly={!canWrite}
        createServiceAction={createServiceAction}
        updateServiceAction={updateServiceAction}
        setServiceStaffAction={setServiceStaffAction}
        setServiceResourcesAction={setServiceResourcesAction}
        setServiceAddonsAction={setServiceAddonsAction}
        previewServiceChangeAction={previewServiceChangeAction}
        archiveServiceAction={archiveServiceAction}
        attachIntakeFormAction={attachIntakeFormAction}
      />
    </div>
  );
}
