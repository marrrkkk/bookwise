import {
  loadAppointmentDrawerData,
  loadAvailabilityEditorData,
  loadBusinessSettingsPageData,
  loadLocationsPageData,
  loadServicesPageData,
} from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { AppointmentDrawer } from './appointment-drawer';

// Shared server wrapper for the appointment drawer routes: the
// @drawer intercept (panel over the calendar), the /app/
// appointments/[id] full-page fallback, and the hard-navigation
// fallback under /app/calendar/appointments/[id] all render the
// same AppointmentDrawer with the same loader data.

export async function AppointmentDrawerRoute({
  id,
  variant,
}: {
  id: string;
  variant: 'panel' | 'page';
}) {
  const data = await loadAppointmentDrawerData({}, id);
  if (!data) {
    const sentence = (
      <Alert variant="danger">
        Appointment not found in this workspace.{' '}
        <a
          href="/app/calendar"
          className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          Back to the calendar
        </a>
      </Alert>
    );
    return variant === 'panel' ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Appointment"
        className="fixed inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l border-border-subtle bg-bg-surface-raised shadow-lg"
        style={{ width: 'min(480px, 100vw)' }}
      >
        <div className="px-4 py-4">{sentence}</div>
      </div>
    ) : (
      <div className="mx-auto w-full max-w-180 px-4 py-4">{sentence}</div>
    );
  }

  const [base, locationsData, servicesData, settingsData] = await Promise.all([
    loadAvailabilityEditorData({}),
    loadLocationsPageData(),
    loadServicesPageData(),
    loadBusinessSettingsPageData(),
  ]);

  return (
    <AppointmentDrawer
      data={data}
      services={servicesData.services.map((service) => ({
        id: service.id,
        name: service.name,
        kind: service.kind,
        durationMinutes: service.durationMinutes,
        priceMinor: service.priceMinor,
        categoryId: service.categoryId,
      }))}
      categories={servicesData.categories.map((category) => ({
        id: category.id,
        name: category.name,
      }))}
      staff={base.staff.map((member) => ({
        id: member.id,
        name: member.name,
      }))}
      locations={locationsData.locations.map((location) => ({
        id: location.id,
        name: location.name,
        timezone: location.timezone,
      }))}
      currency={settingsData.settings?.currency ?? 'USD'}
      variant={variant}
      appointmentHref={(appointmentId) =>
        variant === 'panel'
          ? `/app/calendar/appointments/${appointmentId}`
          : `/app/appointments/${appointmentId}`
      }
    />
  );
}
