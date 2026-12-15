import { cookies } from 'next/headers';
import {
  applyTemplateAction,
  createServiceAction,
} from '@/lib/actions/onboarding';
import { inviteMemberAction } from '@/lib/actions/team';
import { createTenantAction } from '@/lib/actions/tenancy';
import {
  createLocationAction,
  updateLocationAction,
} from '@/lib/actions/settings';
import { loadOnboardingPageData } from '@/lib/actions/handlers';
import { getServerEnv } from '@/lib/config/env';
import {
  deriveOnboardingProgress,
  ONBOARDING_COOKIE,
  parseOnboardingCookie,
  type OnboardingFacts,
} from '@/lib/domain/onboarding/progress';
import { SERVICE_TEMPLATES } from '@/lib/domain/onboarding/templates';
import { resolvePageContext } from '../guard';
import { OnboardingForm } from './onboarding-form';

// Onboarding (5 steps + done, refresh-safe via ?step=): server page
// derives progress from real rows + the bw-onboarding cookie and
// passes everything the client wizard needs as props. Tenantless
// users always start at step 1 (create the tenant); steps 2+ need
// the tenant the step-1 create produced.

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await resolvePageContext();
  const params = await searchParams;
  const stepRaw = Array.isArray(params.step) ? params.step[0] : params.step;

  const cookieStore = await cookies();
  const cookieState = parseOnboardingCookie(
    cookieStore.get(ONBOARDING_COOKIE)?.value,
  );

  const loaded = await loadOnboardingPageData();
  const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');

  if (loaded.tenantless) {
    const facts: OnboardingFacts = {
      hasTenant: false,
      businessName: null,
      hasLocationWithHours: false,
      serviceCount: 0,
      memberCount: 0,
      pendingInvitationCount: 0,
    };
    return (
      <OnboardingForm
        tenantless
        referenceData={loaded.referenceData}
        tenant={null}
        locations={[]}
        services={[]}
        members={[]}
        templates={SERVICE_TEMPLATES}
        appUrl={appUrl}
        facts={facts}
        initialCookieState={cookieState}
        derived={deriveOnboardingProgress(facts, cookieState)}
        initialStep={1}
        createTenantAction={createTenantAction}
        createLocationAction={createLocationAction}
        updateLocationAction={updateLocationAction}
        applyTemplateAction={applyTemplateAction}
        createServiceAction={createServiceAction}
        inviteMemberAction={inviteMemberAction}
      />
    );
  }

  const parsedStep =
    stepRaw === 'done'
      ? 'done'
      : Math.min(5, Math.max(1, Number(stepRaw) || 1));
  const derived = deriveOnboardingProgress(loaded.data.facts, cookieState);

  return (
    <OnboardingForm
      tenantless={false}
      referenceData={loaded.referenceData}
      tenant={loaded.data.tenant}
      locations={loaded.data.locations}
      services={loaded.data.services}
      members={loaded.data.members}
      templates={SERVICE_TEMPLATES}
      appUrl={appUrl}
      facts={loaded.data.facts}
      initialCookieState={cookieState}
      derived={derived}
      initialStep={parsedStep}
      createTenantAction={createTenantAction}
      createLocationAction={createLocationAction}
      updateLocationAction={updateLocationAction}
      applyTemplateAction={applyTemplateAction}
      createServiceAction={createServiceAction}
      inviteMemberAction={inviteMemberAction}
    />
  );
}
