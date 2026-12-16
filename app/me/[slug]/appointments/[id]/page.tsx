import { previewMyAppointmentHandler } from '@/lib/actions/me-handlers';
import { loadPublicBookingData } from '@/lib/actions/booking-handlers';
import { MagicLinkForm } from '../../../magic-link-form';
import { AppointmentClient } from './appointment-client';

// Appointment detail (session-bound twin of the S06 manage page): the
// preview core asserts ownership (appointment.client_id in the
// signed-in user's linked clients) before reading anything — a
// foreign id reads as not-found, indistinguishable from a missing one.
export default async function MyAppointmentPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const [preview, booking] = await Promise.all([
    previewMyAppointmentHandler({}, { slug, appointmentId: id }).catch(
      () => null,
    ),
    loadPublicBookingData({}, slug).catch(() => null),
  ]);

  if (!booking) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your appointment
        </h1>
        <p className="text-base text-text-secondary">
          This business is not available.
        </p>
      </div>
    );
  }

  if (!preview?.ok) {
    if (preview?.code === 'unauthenticated') {
      return <MagicLinkForm slug={slug} />;
    }
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your appointment
        </h1>
        <p className="text-base text-text-secondary">
          This appointment is not available.
        </p>
      </div>
    );
  }

  const staffNameById: Record<string, string> = {};
  const locationById: Record<string, { name: string; address: string | null }> =
    {};
  for (const members of Object.values(booking.staffByService)) {
    for (const member of members) {
      staffNameById[member.staffProfileId] = member.displayName;
    }
  }
  for (const location of booking.locations) {
    locationById[location.id] = {
      name: location.name,
      address: location.address,
    };
  }

  return (
    <AppointmentClient
      slug={slug}
      initial={preview.data}
      currency={booking.tenant.currency}
      staffNameById={staffNameById}
      locationById={locationById}
    />
  );
}
