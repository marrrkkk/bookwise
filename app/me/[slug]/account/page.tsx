import { getMyPortalHandler } from '@/lib/actions/me-handlers';
import { loadPublicBookingData } from '@/lib/actions/booking-handlers';
import { MagicLinkForm } from '../../magic-link-form';
import { AccountClient } from './account-client';

// Account page (workflow §9): contact edit + marketing toggles +
// download/delete. Unlinked or signed-out visits render the
// magic-link form, same as the portal home.
export default async function MyAccountPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [portal, booking] = await Promise.all([
    getMyPortalHandler({}, { slug }).catch(() => null),
    loadPublicBookingData({}, slug).catch(() => null),
  ]);

  if (!booking) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your account
        </h1>
        <p className="text-base text-text-secondary">
          This business is not available.
        </p>
      </div>
    );
  }

  if (!portal?.ok || !portal.data.client) {
    return <MagicLinkForm slug={slug} />;
  }

  return <AccountClient slug={slug} client={portal.data.client} />;
}
