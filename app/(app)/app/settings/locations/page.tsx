import { EmptyState } from '@/components/ui/empty-state';
import { loadLocationsPageData } from '@/lib/actions/handlers';
import {
  createLocationAction,
  deleteLocationAction,
  updateLocationAction,
} from '@/lib/actions/settings';
import { PageHeader } from '@/components/ui/page-header';
import { requireTenantContext } from '../../guard';
import { LocationsManager } from './locations-manager';

// Locations settings (workflow §2.2): list + add/edit with hours;
// delete blocked by the domain while future appointments exist
// (count 0 until appointments land Phase 5 — the refusal carries
// the count when it matters).

export default async function LocationsSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (role !== 'owner' && role !== 'manager') {
    return (
      <EmptyState
        title="Only owners and managers can change locations"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  const { locations, timeZones } = await loadLocationsPageData();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Locations"
        description="Where you work, with hours, time zone and phone for each place."
      />
      <LocationsManager
        locations={locations}
        timeZones={timeZones}
        createLocationAction={createLocationAction}
        updateLocationAction={updateLocationAction}
        deleteLocationAction={deleteLocationAction}
      />
    </div>
  );
}
