import { redirect } from 'next/navigation';
import { resolveContext } from '@/lib/auth/guards';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import type { SessionContext } from '@/lib/auth/session';

// Page guards for the workspace segment: resolveContext is the
// trusted-header identity (proxy-set). Unauthenticated → login with
// next preserved by the proxy on its own redirect path; layouts
// here re-check as defence in depth. Tenantless signed-in users
// (user-only context) belong on onboarding — tenant surfaces call
// requireTenantContext and redirect there, except onboarding itself
// and account settings, which handle the null member explicitly.

export async function resolvePageContext(): Promise<SessionContext> {
  try {
    return await resolveContext();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      redirect('/login?next=/app');
    }
    throw error;
  }
}

export async function requireTenantContext(): Promise<SessionContext> {
  const ctx = await resolvePageContext();
  if (!ctx.tenantId || !ctx.memberId || !ctx.role) {
    redirect('/app/onboarding');
  }
  return ctx;
}
