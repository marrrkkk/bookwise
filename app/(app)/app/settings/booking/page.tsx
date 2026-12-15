import { loadBookingSettingsPageData } from '@/lib/actions/handlers';
import { updateBookingSettingsAction } from '@/lib/actions/settings';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { requireTenantContext } from '../../guard';
import type { BookingSettingsPageData } from '../../services/catalog-types';
import { BookingSettingsForm } from './booking-form';

// Booking page settings (workflow §2.3, inventory Phase 4):
// owner/manager only, like the other full settings pages —
// own-account roles land on Account from the settings nav and
// see this permission state if they arrive directly.

export default async function BookingSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (role !== 'owner' && role !== 'manager') {
    return (
      <EmptyState
        title="Only owners and managers can change booking settings"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  const loaded =
    (await loadBookingSettingsPageData()) as unknown as Partial<BookingSettingsPageData>;
  const settings = loaded.settings;
  if (!settings) {
    return (
      <EmptyState
        title="Booking settings unavailable"
        message="We couldn't load your booking settings. Try again."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Booking"
        description="How your booking page offers times and takes bookings."
      />
      <BookingSettingsForm
        settings={settings}
        updateBookingSettingsAction={updateBookingSettingsAction}
      />
    </div>
  );
}
