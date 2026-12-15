import { requireCapability, resolveContext as resolveContextFromGuards } from '@/lib/auth/guards';
import { safeNextPath } from '@/lib/auth/redirect';
import { getServerEnv } from '@/lib/config/env';
import { listMembershipsForUser } from '@/lib/auth/memberships';
import type { RateLimiter } from '@/lib/auth/rate-limit';
import type { SessionContext } from '@/lib/auth/session';
import type {
  AuthPortUser,
  SupabaseAuthPort,
} from '@/lib/auth/supabase/auth-port';
import type { Membership } from '@/lib/auth/tenant-resolution';
import { withPrivileged } from '@/lib/db/privileged';
import { withTenant } from '@/lib/db/withTenant';
import {
  acceptInvitation,
  findInvitationByToken,
} from '@/lib/domain/tenancy/acceptInvitation';
import {
  signIn as signInFlow,
  signOut as signOutFlow,
  signOutOtherDevices as signOutOtherDevicesFlow,
  signUp as signUpFlow,
  requestMagicLink as requestMagicLinkFlow,
  requestPasswordReset as requestPasswordResetFlow,
  resendConfirmation as resendConfirmationFlow,
  updatePassword as updatePasswordFlow,
} from '@/lib/domain/tenancy/auth';
import { createTenant } from '@/lib/domain/tenancy/createTenant';
import {
  ForbiddenError,
  TenantExistsError,
  UnauthenticatedError,
} from '@/lib/domain/tenancy/errors';
import { inviteMember } from '@/lib/domain/tenancy/inviteMember';
import {
  acceptInvitationInput,
  createTenantInput,
  inviteMemberInput,
  requestResetInput,
  resetPasswordInput,
  signInInput,
  signUpInput,
  slugify,
  updateProfileInput,
} from '@/lib/domain/tenancy/schema';
import { updateMemberProfile } from '@/lib/domain/tenancy/updateProfile';
import { runAction, validationFailure, type ActionResult } from './result';

// Handler cores for the 'use server' wrappers (auth/tenancy/team.ts).
// This module is deliberately NOT a 'use server' file: cores take
// explicit deps (session resolver, auth port, limiter, DB runners) so
// integration tests can drive them with fakes + the real DB. Wrappers
// build real deps, call a core, and do revalidatePath themselves AFTER
// the core returns — never inside runAction's conversion boundary, so
// a revalidation throw cannot misreport a committed write as
// internal_error. Defaults below are the production implementations;
// tests override only the seam they exercise.

export type ResolveContextFn = () => Promise<SessionContext>;
export type RunPrivilegedFn = typeof withPrivileged;
export type RunWithTenantFn = typeof withTenant;
export type ListMembershipsFn = (
  userId: string,
) => Promise<readonly Membership[]>;

const defaultResolveContext: ResolveContextFn = () =>
  resolveContextFromGuards();

export interface PortDeps {
  port: SupabaseAuthPort;
}

export async function signInHandler(
  deps: PortDeps,
  raw: unknown,
): Promise<ActionResult<{ userId: string }>> {
  return runAction(async () => {
    const parsed = signInInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await signInFlow(deps.port, parsed.data);
    if (!result.ok) {
      return { ok: false, code: 'unauthenticated', message: result.message };
    }
    return { ok: true, data: { userId: result.data.userId } };
  });
}

export async function signUpHandler(
  deps: PortDeps,
  raw: unknown,
): Promise<ActionResult<{ userId: string | null; hasSession: boolean }>> {
  return runAction(async () => {
    const parsed = signUpInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await signUpFlow(deps.port, parsed.data);
    if (!result.ok) {
      return { ok: false, code: 'conflict', message: result.message };
    }
    return {
      ok: true,
      data: {
        userId: result.data.userId,
        hasSession: result.data.hasSession,
      },
    };
  });
}

export interface SessionPortDeps extends PortDeps {
  resolveContext?: ResolveContextFn;
}

export async function signOutHandler(
  deps: SessionPortDeps,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    // Session first (fix round 1): no verified user => unauthenticated,
    // consistent with signOutOtherDevices.
    await (deps.resolveContext ?? defaultResolveContext)();
    const result = await signOutFlow(deps.port, 'global');
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export async function signOutOtherDevicesHandler(
  deps: SessionPortDeps,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    await (deps.resolveContext ?? defaultResolveContext)();
    const result = await signOutOtherDevicesFlow(deps.port);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export interface RequestPasswordResetDeps extends PortDeps {
  limiter: RateLimiter;
  nowMs?: number;
}

export async function requestPasswordResetHandler(
  deps: RequestPasswordResetDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = requestResetInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    // Domain flow always resolves ok (rate-limit and provider outcomes
    // are indistinguishable to the caller — no enumeration). Env is read
    // inside runAction so a misconfiguration is converted, never thrown
    // past the ActionResult contract.
    const redirectTo = `${getServerEnv().APP_URL.replace(/\/$/, '')}/reset-password`;
    await requestPasswordResetFlow(
      deps.port,
      deps.limiter,
      parsed.data.email,
      deps.nowMs ?? Date.now(),
      redirectTo,
    );
    return { ok: true, data: null };
  });
}

// Magic-link request (P8 login screen): email-only input reuses the
// requestResetInput schema (same email rule). The domain flow always
// resolves ok (rate-limit and provider outcomes are indistinguishable
// — no enumeration), so the handler always returns ok like reset.
// The optional client-supplied `next` is validated AGAIN here via
// safeNextPath (never trust the client) and rides the callback URL
// so the post-login destination survives the email round trip.
export async function requestMagicLinkHandler(
  deps: RequestPasswordResetDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = requestResetInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const rawNext = (raw as { next?: unknown } | null)?.next;
    const next =
      typeof rawNext === 'string' ? safeNextPath(rawNext) : null;
    const redirectTo = `${getServerEnv().APP_URL.replace(/\/$/, '')}/auth/callback`;
    await requestMagicLinkFlow(
      deps.port,
      deps.limiter,
      parsed.data.email,
      deps.nowMs ?? Date.now(),
      redirectTo,
      next,
    );
    return { ok: true, data: null };
  });
}

// Resend signup confirmation (P8 verify-email screen): same always-ok
// contract; the confirmation link lands on /auth/callback, then /app.
export async function resendConfirmationHandler(
  deps: RequestPasswordResetDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = requestResetInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const redirectTo = `${getServerEnv().APP_URL.replace(/\/$/, '')}/auth/callback`;
    await resendConfirmationFlow(
      deps.port,
      deps.limiter,
      parsed.data.email,
      deps.nowMs ?? Date.now(),
      redirectTo,
    );
    return { ok: true, data: null };
  });
}

// Password reset after following the emailed link: the recovery
// session arrives as the usual session cookie (the /auth/callback
// exchange), so the port's server client carries it and updateUser
// verifies it server-side. No tenant context exists on this path.
export async function resetPasswordHandler(
  deps: PortDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const parsed = resetPasswordInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await updatePasswordFlow(deps.port, parsed.data.password);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

// Signed-in self-service (03-server-actions §3.6 'self'): session
// first, then parse, then the port flow. No capability is asserted —
// any authenticated user may change their own password.
export async function changePasswordHandler(
  deps: SessionPortDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    await (deps.resolveContext ?? defaultResolveContext)();
    const parsed = resetPasswordInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await updatePasswordFlow(deps.port, parsed.data.password);
    if (!result.ok) {
      return { ok: false, code: 'internal_error', message: result.message };
    }
    return { ok: true, data: null };
  });
}

export interface UpdateProfileDeps {
  resolveContext?: ResolveContextFn;
  runPrivileged?: RunPrivilegedFn;
}

export async function updateProfileHandler(
  deps: UpdateProfileDeps,
  raw: unknown,
): Promise<ActionResult<{ updated: boolean }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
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
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const tenantId = ctx.tenantId;
    const memberId = ctx.memberId;
    const result = await runPrivileged(async ({ db }) =>
      updateMemberProfile(db, {
        tenantId,
        memberId,
        fields: parsed.data,
      }),
    );
    return { ok: true, data: { updated: result.updated } };
  });
}

export interface AcceptInvitationDeps extends PortDeps {
  runPrivileged?: RunPrivilegedFn;
}

// Invitation acceptance (pre-session). Order matters: the token is
// validated by a privileged read BEFORE any auth user is created, so
// a bad link leaves no orphan account. If the email is already
// registered at the provider, a password sign-in attempts to obtain
// that account's id instead (the invitee proves the password they
// just typed); acceptInvitation then enforces the (tenant, email)
// membership collision under the row lock. Hosted obfuscation: a
// success-shaped signUp with identitiesCount === 0 is NOT a new
// account — it is treated as already-registered and falls through to
// the same sign-in attempt; if that fails the error stays generic.
export async function acceptInvitationHandler(
  deps: AcceptInvitationDeps,
  raw: unknown,
): Promise<ActionResult<{ tenantId: string; memberId: string; role: string }>> {
  return runAction(async () => {
    const parsed = acceptInvitationInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runPrivileged = deps.runPrivileged ?? withPrivileged;

    const invitation = await runPrivileged(async ({ db }) =>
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
    const signUpResult = await signUpFlow(deps.port, {
      ...credentials,
      displayName: parsed.data.displayName,
    });
    let userId: string | null =
      signUpResult.ok &&
      signUpResult.data.userId &&
      signUpResult.data.identitiesCount > 0
        ? signUpResult.data.userId
        : null;
    if (!userId) {
      const signInResult = await signInFlow(deps.port, credentials);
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
    const accepted = await runPrivileged(async ({ db }) =>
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

export interface CreateTenantDeps extends PortDeps {
  listMemberships?: ListMembershipsFn;
  runPrivileged?: RunPrivilegedFn;
}

// Display name for the owner member row, from the verified auth user
// (sign-up metadata), never from the create-tenant payload: the form
// has no display-name field, the account does.
function displayNameForUser(user: AuthPortUser): string {
  const fromMetadata = user.displayName?.trim();
  if (fromMetadata) {
    return fromMetadata.slice(0, 80);
  }
  const fromEmail = user.email?.split('@')[0]?.trim();
  if (fromEmail) {
    return fromEmail.slice(0, 80);
  }
  return 'Owner';
}

// Tenant creation (Ruling 6): the verified user comes from the auth
// port (supabase getUser), an existing membership short-circuits with
// TenantExistsError BEFORE parsing (authorise-before-parse, §2.2 —
// the domain re-checks under an advisory lock for the race), and the
// whole bootstrap runs in one privileged transaction. SlugTakenError
// and InvalidReferenceError from the domain propagate to runAction's
// conversions.
export async function createTenantHandler(
  deps: CreateTenantDeps,
  raw: unknown,
): Promise<ActionResult<{ tenantId: string; slug: string }>> {
  return runAction(async () => {
    const user = await deps.port.getUser();
    if (!user || !user.email) {
      throw new UnauthenticatedError();
    }
    const userEmail: string = user.email;

    const listMemberships = deps.listMemberships ?? listMembershipsForUser;
    const memberships = await listMemberships(user.id);
    if (memberships.length > 0) {
      throw new TenantExistsError();
    }

    const parsed = createTenantInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }

    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const result = await runPrivileged(async ({ db }) =>
      createTenant(db, {
        userId: user.id,
        email: userEmail,
        displayName: displayNameForUser(user),
        name: parsed.data.name,
        slug: parsed.data.slug ?? slugify(parsed.data.name),
        timezone: parsed.data.timezone,
        currency: parsed.data.currency,
        locale: parsed.data.locale,
      }),
    );
    return {
      ok: true,
      data: { tenantId: result.tenantId, slug: result.slug },
    };
  });
}

export interface InviteMemberDeps {
  resolveContext?: ResolveContextFn;
  runWithTenant?: RunWithTenantFn;
}

// Invite a team member (03-server-actions §3.6): session resolves ->
// team:write asserted BEFORE parse so an unauthorized caller learns
// nothing about the schema -> domain inside withTenant (RLS
// backstops). Inviting AS owner needs more than a capability: §3 of
// 07-workflows/05-owner-setup requires promote-to-owner conditions,
// and manager also holds team:role, so a capability check alone would
// let managers mint owners. Role 'owner' invitations therefore
// additionally require ctx.role === 'owner' exactly (checked after
// parse, because the requested role is only known then; everything
// before the parse is capability-gated). Non-owner roles keep the
// team:write-only gate. Returns the raw token once — the acceptance
// link path is built client-side (P8); email delivery is Phase 8
// (Ruling 9).
export async function inviteMemberHandler(
  deps: InviteMemberDeps,
  raw: unknown,
): Promise<ActionResult<{ token: string; invitationId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'team:write');

    const parsed = inviteMemberInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (parsed.data.role === 'owner' && ctx.role !== 'owner') {
      throw new ForbiddenError('Only an owner can invite another owner');
    }

    const tenantId = ctx.tenantId;
    const memberId = ctx.memberId;
    if (!tenantId || !memberId) {
      throw new UnauthenticatedError();
    }

    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(
      {
        tenantId,
        memberId,
        role: ctx.role,
        actorType: 'member',
        userId: ctx.userId,
      },
      async (tenantCtx) => inviteMember(tenantCtx, parsed.data),
    );
    return {
      ok: true,
      data: { token: result.token, invitationId: result.invitationId },
    };
  });
}
