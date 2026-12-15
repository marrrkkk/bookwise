import { redirect } from 'next/navigation';
import { getServerEnv } from '@/lib/config/env';
import { loadOnboardingPageData } from '@/lib/actions/handlers';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { CopyField } from '@/components/ui/copy-field';
import { PageHeader } from '@/components/ui/page-header';
import { resolvePageContext } from './guard';

// Workspace home (inventory §1.2: /app redirects to onboarding while
// setup is incomplete; calendar lands Phase 6): tenantless users
// and businesses without hours+services go to onboarding; a
// bookable business gets the Phase-1 home summary upgraded to a
// tenant card with the booking link.

export default async function AppHomePage() {
  const ctx = await resolvePageContext();
  if (!ctx.tenantId || !ctx.memberId) {
    redirect('/app/onboarding');
  }

  const loaded = await loadOnboardingPageData();
  if (loaded.tenantless) {
    redirect('/app/onboarding');
  }
  const { data } = loaded;
  if (!data.facts.hasLocationWithHours || data.facts.serviceCount === 0) {
    redirect('/app/onboarding');
  }

  const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');
  const bookingLink = `${appUrl}/b/${data.tenant.slug}`;

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title={data.tenant.name}
        description={`Signed in as ${data.members.find((m) => m.id === ctx.memberId)?.displayName ?? ''}`}
      />
      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold text-text-primary">
            Your booking page
          </h2>
        </CardHeader>
        <CardBody>
          <div className="flex flex-col gap-4">
            <p className="text-base text-text-secondary">
              You can take bookings now.
            </p>
            <CopyField
              id="booking-link"
              label="Booking link"
              value={bookingLink}
            />
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-text-secondary">Locations</dt>
                <dd className="font-medium text-text-primary">
                  {data.locations.length}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">Services</dt>
                <dd className="font-medium text-text-primary">
                  {data.facts.serviceCount}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">Team members</dt>
                <dd className="font-medium text-text-primary">
                  {data.facts.memberCount}
                </dd>
              </div>
            </dl>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
