'use server';

import { resolveContext } from '@/lib/auth/guards';
import { createRateLimiter } from '@/lib/auth/rate-limit';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';
import { getServerEnv } from '@/lib/config/env';
import { withPrivileged } from '@/lib/db/privileged';
import {
  signIn as signInFlow,
  signOut as signOutFlow,
  signOutOtherDevices as signOutOtherDevicesFlow,
  signUp as signUpFlow,
  requestPasswordReset as requestPasswordResetFlow,
  updatePassword as updatePasswordFlow,
} from '@/lib/domain/tenancy/auth';
import {
  acceptInvitation,
  findInvitationByToken,
} from '@/lib/domain/tenancy/acceptInvitation';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import {
  acceptInvitationInput,
  requestResetInput,
  resetPasswordInput,
  signInInput,
  signUpInput,
  updateProfileInput,
} from '@/lib/domain/tenancy/schema';
import { updateMemberProfile } from '@/lib/domain/tenancy/updateProfile';
import {
  runAction,
  validationFailure,
  type ActionResult,
} from './result';

// Pre-session actions (sign-in/up/reset/invite-accept) have no tenant
// context by definition: they parse, then go through the auth port —
// no withTenant (plan Global Constraints deviation, documented).
// Session actions (change password, update profile, sign out other
// devices) resolve the verified user via guards first.
const passwordResetLimiter = createRateLimiter();

export async function signInAction(
  raw: unknown,
): Promise<ActionResult<{ userId: string }>> {
  return runAction(async () => {
    const parsed = signInInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = createSupabaseAuthPort();
    const result = await signInFlow(port, parsed.data);
    if (!result.ok) {
      return { ok: false, code: 'unauthenticated', message: result.message };
    }
    return { ok: true, data: { userId: result.data.userId } };
  });
}

export async function signUpAction(
  raw: unknown,
): Promise<ActionResult<{ userId: string | null }>> {
  return runAction(async () => {
    const parsed = signUpInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = createSupabaseAuthPort();
    const result = await signUpFlow(port, parsed.data);
    if (!result.ok) {
      return { ok: false, code: 'conflict', message: result.message };
    }
    return { ok: true, data: { userId: result.data.userId } };
  });
}

export async function signOutAction(): Promise<ActionResult<null>> {
  return runAction(async () => {
    const port = createSupabaseAuthPort();
    const result = await signOutFlow(port, 'global');
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export async function signOutOtherDevicesAction(): Promise<
  ActionResult<null>
> {
  return runAction(async () => {
    await resolveContext();
    const port = createSupabaseAuthPort();
    const result = await signOutOtherDevicesFlow(port);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export async function requestPasswordResetAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = requestResetInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const redirectTo = `${getServerEnv().APP_URL.replace(/\/$/, '')}/reset-password`;
    const port = createSupabaseAuthPort();
    // Domain flow always resolves ok (rate-limit and provider outcomes
    // are indistinguishable to the caller — no enumeration).
    await requestPasswordResetFlow(
      port,
      passwordResetLimiter,
      parsed.data.email,
      Date.now(),
      redirectTo,
    );
    return { ok: true, data: null };
  });
}

// Password reset after following the emailed link: the recovery
// session arrives as the usual session cookie (the /auth/callback
// exchange), so the port's server client carries it and updateUser
// verifies it server-side. No tenant context exists on this path.
export async function resetPasswordAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = resetPasswordInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = createSupabaseAuthPort();
    const result = await updatePasswordFlow(port, parsed.data.password);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

// Signed-in self-service (03-server-actions §3.6 'self'): session
// first, then parse, then the port flow. No capability is asserted —
// any authenticated user may change their own password.
export async function changePasswordAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    await resolveContext();
    const parsed = resetPasswordInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = createSupabaseAuthPort();
    const result = await updatePasswordFlow(port, parsed.data.password);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export async function updateProfileAction(
  raw: unknown,
): Promise<ActionResult<{ updated: boolean }>> {
  return runAction(async () => {
    const ctx = await resolveContext();
    if (!ctx.tenantId || !ctx.memberId) {
      throw new UnauthenticatedError();
    }
    const parsed = updateProfileInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    // Privileged self-service path (see lib/domain/tenancy/
    // updateProfile.ts): the members UPDATE policy needs team:write,
    // so staff self-updates cannot go through withTenant. Fields are
    // allow-listed by the strict schema; id + tenant are pinned.
    const result = await withPrivileged(async ({ db }) =>
      updateMemberProfile(db, {
        tenantId: ctx.tenantId as string,
        memberId: ctx.memberId as string,
        fields: parsed.data,
      }),
    );
    return { ok: true, data: { updated: result.updated } };
  });
}

// Invitation acceptance (pre-session). Order matters: the token is
// validated by a privileged read BEFORE any auth user is created, so
// a bad link leaves no orphan account. If the email is already
// registered at the provider, a password sign-in attempts to obtain
// that account's id instead (the invitee proves the password they
// just typed); acceptInvitation then enforces the (tenant, email)
// membership collision under the row lock.
export async function acceptInvitationAction(
  raw: unknown,
): Promise<
  ActionResult<{ tenantId: string; memberId: string; role: string }>
> {
  return runAction(async () => {
    const parsed = acceptInvitationInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = createSupabaseAuthPort();

    const invitation = await withPrivileged(async ({ db }) =>
      findInvitationByToken(db, parsed.data.token),
    );
    if (!invitation) {
      return {
        ok: false,
        code: 'gone',
        message: 'This invitation link is invalid or has expired.',
      };
    }

    const credentials = {
      email: invitation.email,
      password: parsed.data.password,
    };
    const signUpResult = await signUpFlow(port, {
      ...credentials,
      displayName: parsed.data.displayName,
    });
    let userId: string | null = signUpResult.ok
      ? signUpResult.data.userId
      : null;
    if (!userId) {
      const signInResult = await signInFlow(port, credentials);
      userId = signInResult.ok ? signInResult.data.userId : null;
    }
    if (!userId) {
      return {
        ok: false,
        code: 'conflict',
        message:
          'An account with this email already exists. Sign in with that account, then open the invitation link again.',
      };
    }

    const resolvedUserId: string = userId;
    const accepted = await withPrivileged(async ({ db }) =>
      acceptInvitation(db, {
        token: parsed.data.token,
        userId: resolvedUserId,
        displayName: parsed.data.displayName,
      }),
    );
    return {
      ok: true,
      data: {
        tenantId: accepted.tenantId,
        memberId: accepted.memberId,
        role: accepted.role,
      },
    };
  });
}
