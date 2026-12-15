import Link from 'next/link';
import {
  changePasswordAction,
  disableTwoFactorAction,
  enableTwoFactorAction,
  signOutOtherDevicesAction,
  verifyTwoFactorAction,
} from '@/lib/actions/auth';
import { updateAccountAction } from '@/lib/actions/settings';
import { loadAccountPageData } from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { Section } from '@/components/ui/section';
import { resolvePageContext } from '../../guard';
import {
  PasswordForm,
  PreferencesForm,
  ProfileForm,
  SignOutOthersButton,
} from './account-forms';
import { TwoFactorForm } from './two-factor-form';

// Account settings (own account for every role, tenantless too):
// profile + preferences need a member row; without a tenant only
// password / 2FA / sign-out sections render, with the reason
// stated instead of fake fields (tenantless honesty flow).

export default async function AccountSettingsPage() {
  await resolvePageContext();
  const data = await loadAccountPageData();

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Account"
        description="Your profile, preferences and sign-in security."
      />

      <Section heading="Profile">
        {data.member ? (
          <ProfileForm
            member={data.member}
            timeZones={data.timeZones}
            updateAccountAction={updateAccountAction}
          />
        ) : (
          <Alert variant="info">
            Create your business to finish your profile.{' '}
            <Link
              href="/app/onboarding"
              className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
            >
              Set up your business
            </Link>
          </Alert>
        )}
      </Section>

      <Section
        heading="Preferences"
        description="Theme and density apply on this device right away."
      >
        <PreferencesForm
          hasMember={data.member !== null}
          updateAccountAction={updateAccountAction}
        />
      </Section>

      <Section heading="Password">
        <PasswordForm changePasswordAction={changePasswordAction} />
      </Section>

      <Section heading="Two-factor authentication">
        <TwoFactorForm
          factors={data.factors}
          unconfigured={data.twoFactorUnconfigured}
          enableTwoFactorAction={enableTwoFactorAction}
          verifyTwoFactorAction={verifyTwoFactorAction}
          disableTwoFactorAction={disableTwoFactorAction}
        />
      </Section>

      <Section
        heading="Sessions"
        description="Sign out everywhere else while keeping this browser signed in."
      >
        <SignOutOthersButton
          signOutOtherDevicesAction={signOutOtherDevicesAction}
        />
      </Section>
    </div>
  );
}
