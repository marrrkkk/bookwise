import { notFound } from 'next/navigation';
import { loadPublicBookingData } from '@/lib/actions/booking-handlers';
import { ConfirmationClient } from './confirmation-client';

// Confirmation shell (S05): the appointment itself is read client-side
// through the session-stored manage token (see confirmation-client);
// this server shell only supplies tenant naming/currency context.
export default async function ConfirmationPage({
  params,
}: {
  params: Promise<{ slug: string; reference: string }>;
}) {
  const { slug, reference } = await params;
  const data = await loadPublicBookingData({}, slug).catch(() => null);
  if (!data) {
    notFound();
  }
  const staffNameById: Record<string, string> = {};
  for (const members of Object.values(data.staffByService)) {
    for (const member of members) {
      staffNameById[member.staffProfileId] = member.displayName;
    }
  }
  const locationById: Record<
    string,
    { name: string; address: string | null }
  > = {};
  for (const location of data.locations) {
    locationById[location.id] = {
      name: location.name,
      address: location.address,
    };
  }
  return (
    <ConfirmationClient
      slug={slug}
      reference={reference}
      currency={data.tenant.currency}
      tenantName={data.tenant.name}
      tenantPhone={data.tenant.phone}
      staffNameById={staffNameById}
      locationById={locationById}
    />
  );
}
