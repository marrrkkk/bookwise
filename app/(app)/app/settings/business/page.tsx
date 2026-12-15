import { EmptyState } from '@/components/ui/empty-state';
import { loadBusinessSettingsPageData } from '@/lib/actions/handlers';
import { updateBusinessSettingsAction } from '@/lib/actions/settings';
import { PageHeader } from '@/components/ui/page-header';
import { requireTenantContext } from '../../guard';
import { BusinessSettingsForm } from './business-form';

// Business settings (inventory: owner/manager full; own-account
// roles are redirected by the nav to their account page and see
// this permission state if they land here directly — §2 states:
// no-permission explains itself, never pretends empty data).

export default async function BusinessSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (role !== 'owner' && role !== 'manager') {
    return (
      <EmptyState
        title="Only owners and managers can change business settings"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  const { settings, referenceData } = await loadBusinessSettingsPageData();
  if (!settings) {
    return (
      <EmptyState
        title="Business settings unavailable"
        message="We couldn't load your business settings. Try again."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Business"
        description="Name, booking link, brand colour and contact details for your booking page."
      />
      <BusinessSettingsForm
        settings={settings}
        timeZones={referenceData.timeZones}
        currencies={referenceData.currencies}
        updateBusinessSettingsAction={updateBusinessSettingsAction}
      />
    </div>
  );
}
