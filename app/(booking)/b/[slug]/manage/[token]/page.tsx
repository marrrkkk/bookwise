import {
  getFormByTokenHandler,
  loadPublicBookingData,
  previewManageHandler,
} from '@/lib/actions/booking-handlers';
import { ManageClient } from './manage-client';

// Manage page shell (S06): the token in the URL is the credential;
// the preview is a server-side read so the card renders from the
// committed row, and a dead token renders the honest sentence.
export default async function ManagePage({
  params,
}: {
  params: Promise<{ slug: string; token: string }>;
}) {
  const { slug, token } = await params;
  const [preview, data, formData] = await Promise.all([
    previewManageHandler({}, { token }).catch(() => null),
    loadPublicBookingData({}, slug).catch(() => null),
    // Additive (F4): the required-form outstanding flag drives the
    // 'Complete your intake form' link; any failure reads as no link.
    getFormByTokenHandler({}, { token }).catch(() => null),
  ]);
  const initial = preview && preview.ok ? preview.data : null;
  const hasFormOutstanding =
    formData?.ok === true ? formData.data.hasOutstanding : false;

  const staffNameById: Record<string, string> = {};
  const locationById: Record<string, { name: string; address: string | null }> =
    {};
  if (data) {
    for (const members of Object.values(data.staffByService)) {
      for (const member of members) {
        staffNameById[member.staffProfileId] = member.displayName;
      }
    }
    for (const location of data.locations) {
      locationById[location.id] = {
        name: location.name,
        address: location.address,
      };
    }
  }

  return (
    <ManageClient
      slug={slug}
      token={token}
      initial={initial}
      currency={data?.tenant.currency ?? 'USD'}
      staffNameById={staffNameById}
      locationById={locationById}
      hasFormOutstanding={hasFormOutstanding}
    />
  );
}
