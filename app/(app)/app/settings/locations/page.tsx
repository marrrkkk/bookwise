import { EmptyState } from '@/components/ui/empty-state';
import { loadLocationsPageData } from '@/lib/actions/handlers';
import {
  archiveResourceAction,
  createResourceAction,
  updateResourceAction,
} from '@/lib/actions/catalog';
import {
  createLocationAction,
  deleteLocationAction,
  updateLocationAction,
} from '@/lib/actions/settings';
import { PageHeader } from '@/components/ui/page-header';
import { requireTenantContext } from '../../guard';
import type { ResourceRecord } from '../../services/catalog-types';
import { LocationsManager } from './locations-manager';
import { ResourcesManager } from './resources-manager';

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

  const loaded = await loadLocationsPageData();
  const { locations, timeZones } = loaded;
  // C-A extends this loader with resources; absent ⇒ empty list
  // (the add-resource forms still work, they only need location ids).
  const resources =
    (loaded as { resources?: ResourceRecord[] }).resources ?? [];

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
      <ResourcesManager
        locations={locations.map((location) => ({
          id: location.id,
          name: location.name,
        }))}
        resources={resources}
        createResourceAction={createResourceAction}
        updateResourceAction={updateResourceAction}
        archiveResourceAction={archiveResourceAction}
      />
    </div>
  );
}
