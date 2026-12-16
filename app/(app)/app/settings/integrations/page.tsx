import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { loadIntegrationsData } from '@/lib/actions/handlers';
import { can } from '@/lib/domain/tenancy/permissions';
import { requireTenantContext } from '../../guard';
import { IntegrationsClient } from './integrations-client';

// Calendar integrations settings (08-calendar-sync §5): per-staff
// Google/Microsoft connections, direction, last sync and the
// degraded ('Sync paused') state. Visible to anyone who may manage
// a calendar connection (own or all); the loader re-checks and
// scopes rows the same way.

export default async function IntegrationsSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (
    !can(role, 'availability:write:own') &&
    !can(role, 'availability:write:all')
  ) {
    return (
      <EmptyState
        title="Calendar connections live in your own account settings"
        message="Ask an owner if you need a change here."
      />
    );
  }

  const data = await loadIntegrationsData();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Calendar integrations"
        description="Keep your personal calendar and your bookings in agreement. Personal event titles stay private to each staff member."
      />
      <IntegrationsClient staff={data.staff} connections={data.connections} />
    </div>
  );
}
