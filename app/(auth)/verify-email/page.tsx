import { resendConfirmationAction } from '@/lib/actions/auth';
import { VerifyEmailForm } from './form';

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const email = Array.isArray(params.email) ? params.email[0] : params.email;
  return (
    <VerifyEmailForm
      resendConfirmationAction={resendConfirmationAction}
      initialEmail={email}
    />
  );
}
