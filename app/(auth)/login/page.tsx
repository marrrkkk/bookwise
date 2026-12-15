import { requestMagicLinkAction, signInAction } from '@/lib/actions/auth';
import { safeNextPath } from '@/lib/auth/redirect';
import { LoginForm } from './form';

// Server page: validates ?next= (proxy preserves it on the login
// redirect) and passes the server actions down as props.
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const nextRaw = Array.isArray(params.next) ? params.next[0] : params.next;
  return (
    <LoginForm
      signInAction={signInAction}
      requestMagicLinkAction={requestMagicLinkAction}
      next={safeNextPath(nextRaw)}
      authError={params.error === 'auth'}
      resetDone={params.reset === '1'}
    />
  );
}
