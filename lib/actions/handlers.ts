import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  requireCapability,
  resolveContext as resolveContextFromGuards,
} from '@/lib/auth/guards';
import { safeNextPath } from '@/lib/auth/redirect';
import { getServerEnv } from '@/lib/config/env';
import { listMembershipsForUser } from '@/lib/auth/memberships';
import type { RateLimiter } from '@/lib/auth/rate-limit';
import type { SessionContext } from '@/lib/auth/session';
import {
  createSupabaseAuthPort,
  type AuthPortUser,
  type MfaFactor,
  type SupabaseAuthPort,
} from '@/lib/auth/supabase/auth-port';
import type { Membership } from '@/lib/auth/tenant-resolution';
import { withPrivileged } from '@/lib/db/privileged';
import { withTenant } from '@/lib/db/withTenant';
import {
  acceptInvitation,
  findInvitationByToken,
} from '@/lib/domain/tenancy/acceptInvitation';
import {
  archiveAddon,
  createAddon,
  listAddons,
  listServiceAddons,
  setServiceAddons,
  updateAddon,
} from '@/lib/domain/catalog/addons';
import {
  archiveCategory,
  createCategory,
  listCategories,
  reorderCategories,
  updateCategory,
} from '@/lib/domain/catalog/categories';
import { applyTemplate } from '@/lib/domain/catalog/applyTemplate';
import { previewServiceChange } from '@/lib/domain/catalog/preview';
import {
  archiveResource,
  createResource,
  listResourcesByLocation,
  listServiceResources,
  setServiceResources,
  updateResource,
} from '@/lib/domain/catalog/resources';
import {
  archiveService,
  createService as createServiceDomain,
  getService,
  listServices,
  reorderServices,
  restoreService,
} from '@/lib/domain/catalog/services';
import { updateService } from '@/lib/domain/catalog/updateService';
import {
  addonIdInput,
  categoryIdInput,
  createAddonInput,
  createCategoryInput,
  createResourceInput,
  createServiceCatalogInput,
  previewServiceChangeInput,
  reorderCategoriesInput,
  reorderServicesInput,
  resourceIdInput,
  serviceIdInput,
  setServiceAddonsInput,
  setServiceResourcesInput,
  setServiceStaffInput,
  updateAddonInput,
  updateBookingSettingsInput,
  updateCategoryInput,
  updateResourceInput,
  updateServiceInput,
} from '@/lib/domain/catalog/schema';
import {
  loadBookingSettings,
  updateBookingSettings,
} from '@/lib/domain/tenancy/bookingSettings';
import { loadOnboardingData } from '@/lib/domain/onboarding/loadData';
import {
  signIn as signInFlow,
  signOut as signOutFlow,
  signOutOtherDevices as signOutOtherDevicesFlow,
  signUp as signUpFlow,
  requestMagicLink as requestMagicLinkFlow,
  requestPasswordReset as requestPasswordResetFlow,
  resendConfirmation as resendConfirmationFlow,
  updatePassword as updatePasswordFlow,
  enrollTotp as enrollTotpFlow,
  verifyTotp as verifyTotpFlow,
  listTotpFactors as listTotpFactorsFlow,
  disableTotp as disableTotpFlow,
} from '@/lib/domain/tenancy/auth';
import { changeMemberRole } from '@/lib/domain/tenancy/changeMemberRole';
import { createTenant } from '@/lib/domain/tenancy/createTenant';
import {
  deactivateMember,
  reactivateMember,
} from '@/lib/domain/tenancy/deactivateMember';
import {
  createLocation,
  deleteLocation,
  listLocations,
  updateLocation,
} from '@/lib/domain/tenancy/locations';
import {
  countActiveOwners,
  listMembers,
  loadMember,
  updateMemberDetails,
} from '@/lib/domain/tenancy/members';
import {
  listReferenceData,
  listTimeZones,
  type ReferenceData,
} from '@/lib/domain/tenancy/referenceData';
import {
  listServiceStaffAssignments,
  setServiceStaff,
  setStaffServices,
} from '@/lib/domain/tenancy/setStaffServices';
import {
  loadBusinessSettings,
  updateBusinessSettings,
} from '@/lib/domain/tenancy/updateBusinessSettings';
import {
  ForbiddenError,
  NotFoundError,
  TenantExistsError,
  UnauthenticatedError,
} from '@/lib/domain/tenancy/errors';
import { can } from '@/lib/domain/tenancy/permissions';
import type { TenantContext } from '@/lib/domain/tenancy/context';
import {
  countAppointmentsOutsideHours,
  decideTimeOff,
  deleteOverride,
  requestTimeOff,
  saveWeekRules,
  upsertOverride,
} from '@/lib/domain/scheduling/editor';
import { pgSqlState } from '@/lib/domain/booking/errors';
import { inviteMember } from '@/lib/domain/tenancy/inviteMember';
import {
  acceptInvitationInput,
  applyTemplateInput,
  changeMemberRoleInput,
  createLocationInput,
  createTenantInput,
  deleteLocationInput,
  disableTwoFactorInput,
  inviteMemberInput,
  memberIdInput,
  requestResetInput,
  resetPasswordInput,
  setStaffServicesInput,
  signInInput,
  signUpInput,
  slugify,
  updateBusinessSettingsInput,
  updateLocationInput,
  updateMemberInput,
  updateProfileInput,
  verifyTwoFactorInput,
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
    const next = typeof rawNext === 'string' ? safeNextPath(rawNext) : null;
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

// ---------------------------------------------------------------------
// Phase 3 additions (T-C): team management, business/location
// settings, onboarding writes, two-factor. Same core contract as
// above: resolve → authorise (capability BEFORE parse, plus the
// exact-owner post-parse check where the requested role matters) →
// parse → domain inside withTenant (RLS backstops). The plain
// load* functions at the end are server reads for pages (not
// actions): they resolve the context and run the domain loaders.

export interface TeamActionDeps {
  resolveContext?: ResolveContextFn;
  runWithTenant?: RunWithTenantFn;
  runPrivileged?: RunPrivilegedFn;
}

function tenantInput(ctx: SessionContext) {
  if (!ctx.tenantId || !ctx.memberId) {
    throw new UnauthenticatedError();
  }
  return {
    tenantId: ctx.tenantId,
    memberId: ctx.memberId,
    role: ctx.role,
    actorType: 'member' as const,
    userId: ctx.userId,
  };
}

export async function changeMemberRoleHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof changeMemberRole>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'team:role');
    const parsed = changeMemberRoleInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (parsed.data.role === 'owner' && ctx.role !== 'owner') {
      throw new ForbiddenError('Only an owner can make someone an owner');
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      changeMemberRole(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

// Self-deactivation needs no capability (workflow §3) but the
// members UPDATE policy requires team:write, so the self leg runs
// the privileged executor with id+tenant pinned — the same
// deliberate exception as updateProfileHandler. The payload peek
// (memberId === actor) happens AFTER session resolution and only
// selects the path; the domain re-checks self/last-owner either way.
export async function deactivateMemberHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof deactivateMember>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    const input = tenantInput(ctx);
    const peeked =
      raw && typeof raw === 'object'
        ? (raw as { memberId?: unknown }).memberId
        : undefined;
    const isSelf = peeked === ctx.memberId;
    if (!isSelf) {
      requireCapability(ctx, 'team:write');
    }
    const parsed = memberIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (parsed.data.memberId === ctx.memberId) {
      const runPrivileged = deps.runPrivileged ?? withPrivileged;
      const result = await runPrivileged(async ({ db }) =>
        deactivateMember({ ...input, db }, parsed.data),
      );
      return { ok: true, data: result };
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(input, async (tenantCtx) =>
      deactivateMember(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function reactivateMemberHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof reactivateMember>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'team:write');
    const parsed = memberIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      reactivateMember(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function setStaffServicesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setStaffServices>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'team:write');
    const parsed = setStaffServicesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      setStaffServices(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateMemberHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ memberId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'team:write');
    const parsed = updateMemberInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateMemberDetails(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateBusinessSettingsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateBusinessSettings>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = updateBusinessSettingsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateBusinessSettings(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function createLocationHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ locationId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = createLocationInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      createLocation(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateLocationHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ locationId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = updateLocationInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateLocation(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function deleteLocationHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof deleteLocation>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = deleteLocationInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      deleteLocation(tenantCtx, parsed.data.locationId),
    );
    return { ok: true, data: result };
  });
}

export async function applyTemplateHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof applyTemplate>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    // Phase 4 ruling: service writes gate on service:write
    // everywhere, including the onboarding template/manual paths
    // (same effective roles as settings:write today).
    requireCapability(ctx, 'service:write');
    const parsed = applyTemplateInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      applyTemplate(tenantCtx, parsed.data.segment),
    );
    return { ok: true, data: result };
  });
}

export async function createServiceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    // Full-field Phase 4 schema; the legacy onboarding payload
    // (name/durationMinutes/priceMajor/categoryName/
    // showOnBookingPage) remains a valid subset by design.
    const parsed = createServiceCatalogInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      createServiceDomain(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

// ---------------------------------------------------------------------
// Phase 4 additions (C-A): catalogue cores. Same contract: resolve
// → capability BEFORE parse → domain inside withTenant (RLS
// backstops: services/categories/addons/resources/staff_services
// writes need service:write; the join tables derive the tenant
// from the parent service). Booking settings gate on
// settings:write (tenant-settings surface); preview is a read
// (service:read).

export async function updateServiceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateService>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = updateServiceInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const { serviceId, ...patch } = parsed.data;
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateService(tenantCtx, serviceId, patch),
    );
    return { ok: true, data: result };
  });
}

export async function archiveServiceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = serviceIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      archiveService(tenantCtx, parsed.data.serviceId),
    );
    return { ok: true, data: result };
  });
}

export async function restoreServiceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = serviceIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      restoreService(tenantCtx, parsed.data.serviceId),
    );
    return { ok: true, data: result };
  });
}

export async function reorderServicesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ orderedIds: string[] }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = reorderServicesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      reorderServices(tenantCtx, parsed.data.orderedIds),
    );
    return { ok: true, data: result };
  });
}

// Service-editor staff assignment: service:write (the team-page
// setStaffServicesHandler above keeps team:write — capability
// follows the surface, same domain replace-set mechanics).
export async function setServiceStaffHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setServiceStaff>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = setServiceStaffInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      setServiceStaff(
        tenantCtx,
        parsed.data.serviceId,
        parsed.data.assignments,
      ),
    );
    return { ok: true, data: result };
  });
}

export async function setServiceResourcesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setServiceResources>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = setServiceResourcesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      setServiceResources(tenantCtx, parsed.data.serviceId, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function setServiceAddonsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setServiceAddons>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = setServiceAddonsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      setServiceAddons(tenantCtx, parsed.data.serviceId, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function createCategoryHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ categoryId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = createCategoryInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      createCategory(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateCategoryHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateCategory>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = updateCategoryInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const { categoryId, ...input } = parsed.data;
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateCategory(tenantCtx, categoryId, { categoryId, ...input }),
    );
    return { ok: true, data: result };
  });
}

export async function archiveCategoryHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ categoryId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = categoryIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      archiveCategory(tenantCtx, parsed.data.categoryId),
    );
    return { ok: true, data: result };
  });
}

export async function reorderCategoriesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ orderedIds: string[] }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = reorderCategoriesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      reorderCategories(tenantCtx, parsed.data.orderedIds),
    );
    return { ok: true, data: result };
  });
}

export async function createAddonHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ addonId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = createAddonInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      createAddon(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateAddonHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateAddon>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = updateAddonInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const { addonId, ...input } = parsed.data;
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateAddon(tenantCtx, addonId, { addonId, ...input }),
    );
    return { ok: true, data: result };
  });
}

export async function archiveAddonHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ addonId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = addonIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      archiveAddon(tenantCtx, parsed.data.addonId),
    );
    return { ok: true, data: result };
  });
}

export async function createResourceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ resourceId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = createResourceInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      createResource(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function updateResourceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateResource>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = updateResourceInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const { resourceId, ...input } = parsed.data;
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateResource(tenantCtx, resourceId, { resourceId, ...input }),
    );
    return { ok: true, data: result };
  });
}

export async function archiveResourceHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ resourceId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = resourceIdInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      archiveResource(tenantCtx, parsed.data.resourceId),
    );
    return { ok: true, data: result };
  });
}

export async function updateBookingSettingsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateBookingSettings>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = updateBookingSettingsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateBookingSettings(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function previewServiceChangeHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof previewServiceChange>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:read');
    const parsed = previewServiceChangeInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      previewServiceChange(tenantCtx, parsed.data.serviceId, parsed.data.patch),
    );
    return { ok: true, data: result };
  });
}

// Two-factor cores: session-required, self-only (the port acts on
// the caller's own session). Provider failures surface as
// provider_unavailable with the domain's generic sentence.
export async function enableTwoFactorHandler(
  deps: SessionPortDeps,
): Promise<ActionResult<{ factorId: string; secret: string; uri: string }>> {
  return runAction(async () => {
    await (deps.resolveContext ?? defaultResolveContext)();
    const result = await enrollTotpFlow(deps.port);
    if (!result.ok) {
      return {
        ok: false,
        code: 'provider_unavailable',
        message: result.message,
      };
    }
    return { ok: true, data: result.data };
  });
}

export async function verifyTwoFactorHandler(
  deps: SessionPortDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    await (deps.resolveContext ?? defaultResolveContext)();
    const parsed = verifyTwoFactorInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await verifyTotpFlow(deps.port, parsed.data);
    if (!result.ok) {
      return {
        ok: false,
        code: 'provider_unavailable',
        message: result.message,
      };
    }
    return { ok: true, data: null };
  });
}

export async function disableTwoFactorHandler(
  deps: SessionPortDeps,
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    await (deps.resolveContext ?? defaultResolveContext)();
    const parsed = disableTwoFactorInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const result = await disableTotpFlow(deps.port, parsed.data.factorId);
    if (!result.ok) {
      return {
        ok: false,
        code: 'provider_unavailable',
        message: result.message,
      };
    }
    return { ok: true, data: null };
  });
}

// --- Page loaders (plain server reads, not actions) ---

export interface LoaderDeps {
  resolveContext?: ResolveContextFn;
  runWithTenant?: RunWithTenantFn;
  runPrivileged?: RunPrivilegedFn;
  port?: SupabaseAuthPort;
}

export interface ShellData {
  userId: string;
  tenantId: string | null;
  memberId: string | null;
  role: SessionContext['role'];
  displayName: string;
  email: string;
  tenantName: string | null;
}

export async function loadShellData(deps: LoaderDeps = {}): Promise<ShellData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  if (!ctx.userId) {
    throw new UnauthenticatedError();
  }
  if (ctx.tenantId && ctx.memberId) {
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const member = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
      const members = (await tenantCtx.db.execute(sql`
        select display_name, email::text as email
          from public.members
         where id = ${ctx.memberId} and tenant_id = ${ctx.tenantId}
         limit 1
      `)) as unknown as Array<{ display_name: string; email: string }>;
      const tenants = (await tenantCtx.db.execute(sql`
        select name from public.tenants where id = ${ctx.tenantId} limit 1
      `)) as unknown as Array<{ name: string }>;
      return {
        displayName: members[0]?.display_name ?? '',
        email: members[0]?.email ?? '',
        tenantName: tenants[0]?.name ?? null,
      };
    });
    return { ...ctx, userId: ctx.userId, ...member } as ShellData;
  }
  const port = deps.port ?? createSupabaseAuthPort();
  const user = await port.getUser();
  return {
    userId: ctx.userId,
    tenantId: null,
    memberId: null,
    role: null,
    displayName: user?.displayName?.trim() || 'Your account',
    email: user?.email ?? '',
    tenantName: null,
  };
}

export type OnboardingLoadResult =
  | { tenantless: true; referenceData: ReferenceData }
  | {
      tenantless: false;
      data: Awaited<ReturnType<typeof loadOnboardingData>>;
      referenceData: ReferenceData;
    };

export async function loadOnboardingPageData(
  deps: LoaderDeps = {},
): Promise<OnboardingLoadResult> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  if (!ctx.tenantId || !ctx.memberId) {
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const referenceData = await runPrivileged(({ db }) =>
      listReferenceData(db),
    );
    return { tenantless: true, referenceData };
  }
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const data = await loadOnboardingData(tenantCtx);
    const referenceData = await listReferenceData(tenantCtx.db);
    return { tenantless: false as const, data, referenceData };
  });
}

export interface ServiceOption {
  id: string;
  name: string;
  durationMinutes: number;
  priceMinorUnits: number;
}

async function listServiceOptions(
  db: import('@/lib/domain/tenancy/context').Tx,
  tenantId: string,
): Promise<ServiceOption[]> {
  const rows = (await db.execute(sql`
    select id::text as id, name, duration_minutes, price_minor
      from public.services
     where tenant_id = ${tenantId} and archived_at is null
     order by position asc, created_at asc
  `)) as unknown as Array<{
    id: string;
    name: string;
    duration_minutes: number;
    price_minor: number;
  }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    durationMinutes: row.duration_minutes,
    priceMinorUnits: row.price_minor,
  }));
}

export async function loadTeamData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    members: await listMembers(tenantCtx),
    services: await listServiceOptions(tenantCtx.db, tenantCtx.tenantId),
  }));
}

export async function loadMemberData(deps: LoaderDeps, memberId: string) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    member: await loadMember(tenantCtx, memberId),
    services: await listServiceOptions(tenantCtx.db, tenantCtx.tenantId),
    ownerCount: await countActiveOwners(tenantCtx),
    actorMemberId: tenantCtx.memberId ?? '',
  }));
}

export async function loadBusinessSettingsPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    settings: await loadBusinessSettings(tenantCtx),
    referenceData: await listReferenceData(tenantCtx.db),
  }));
}

export async function loadLocationsPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    locations: await listLocations(tenantCtx),
    timeZones: await listTimeZones(tenantCtx.db),
  }));
}

export interface AccountMember {
  displayName: string;
  email: string;
  timezone: string | null;
  locale: string | null;
  theme: string;
  density: string;
  timeFormat: string;
  role: string | null;
}

export async function loadAccountPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  // Factors load over the port; a throwing (unconfigured) port is an
  // honest card state, not a page failure.
  let factors: MfaFactor[] = [];
  let twoFactorUnconfigured = false;
  try {
    const port = deps.port ?? createSupabaseAuthPort();
    const result = await listTotpFactorsFlow(port);
    if (result.ok) {
      factors = result.data;
    } else {
      twoFactorUnconfigured = true;
    }
  } catch {
    twoFactorUnconfigured = true;
  }

  if (!ctx.tenantId || !ctx.memberId) {
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const timeZones = await runPrivileged(({ db }) => listTimeZones(db));
    return {
      member: null as AccountMember | null,
      timeZones,
      factors,
      twoFactorUnconfigured,
    };
  }
  const runWithTenant = deps.runWithTenant ?? withTenant;
  const loaded = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const rows = (await tenantCtx.db.execute(sql`
      select display_name, email::text as email, timezone, locale,
             theme, density, time_format, role::text as role
        from public.members
       where id = ${ctx.memberId} and tenant_id = ${ctx.tenantId}
       limit 1
    `)) as unknown as Array<{
      display_name: string;
      email: string;
      timezone: string | null;
      locale: string | null;
      theme: string;
      density: string;
      time_format: string;
      role: string | null;
    }>;
    const row = rows[0];
    return {
      member: row
        ? ({
            displayName: row.display_name,
            email: row.email,
            timezone: row.timezone,
            locale: row.locale,
            theme: row.theme,
            density: row.density,
            timeFormat: row.time_format,
            role: row.role,
          } satisfies AccountMember)
        : null,
      timeZones: await listTimeZones(tenantCtx.db),
    };
  });
  return { ...loaded, factors, twoFactorUnconfigured };
}

// --- Phase 4 catalogue page loaders (plain server reads) ---

export async function loadServicesPageData(
  deps: LoaderDeps = {},
  includeArchived = false,
) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    services: await listServices(tenantCtx, includeArchived),
    categories: await listCategories(tenantCtx),
  }));
}

export async function loadServiceEditorData(
  deps: LoaderDeps = {},
  serviceId: string,
) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const service = await getService(tenantCtx, serviceId);
    const locations = await listLocations(tenantCtx);
    const resourcesByLocation: Record<
      string,
      Awaited<ReturnType<typeof listResourcesByLocation>>
    > = {};
    for (const location of locations) {
      resourcesByLocation[location.id] = await listResourcesByLocation(
        tenantCtx,
        location.id,
      );
    }
    return {
      service,
      categories: await listCategories(tenantCtx),
      addons: await listAddons(tenantCtx),
      addonLinks: await listServiceAddons(tenantCtx, serviceId),
      resourceLinks: await listServiceResources(tenantCtx, serviceId),
      staffAssignments: await listServiceStaffAssignments(tenantCtx, serviceId),
      locations,
      resourcesByLocation,
    };
  });
}

export async function loadCategoriesPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    categories: await listCategories(tenantCtx, true),
  }));
}

export async function loadAddonsPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    addons: await listAddons(tenantCtx, true),
  }));
}

export async function loadBookingSettingsPageData(deps: LoaderDeps = {}) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => ({
    settings: await loadBookingSettings(tenantCtx),
  }));
}

// ---------------------------------------------------------------------
// Phase 5 additions (M5): availability editor cores. Same contract as
// above: resolve → capability BEFORE parse → domain inside withTenant
// (RLS backstops). The own-or-all rule (04 §4.3: staff edit their OWN
// rules with availability:write:own; managers/owners anyone's with
// availability:write:all) is decided after parse inside the
// transaction, because the target staff member is only known then —
// the caller's staff profile is looked up there too, and a caller
// with no profile is forbidden on the own path. Range/date/instant
// SHAPE is re-validated in the domain (InvalidReferenceError renders
// as validation_failed); schemas here only bound the payload.

const AVAILABILITY_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const availabilityTimeRangeInput = z.object({
  start: z.string().trim().regex(AVAILABILITY_TIME_RE, 'Enter times as HH:mm'),
  end: z.string().trim().regex(AVAILABILITY_TIME_RE, 'Enter times as HH:mm'),
});
const availabilityIdInput = z.string().trim().min(1);

const saveWeekRulesInput = z.object({
  staffProfileId: availabilityIdInput,
  locationId: availabilityIdInput,
  weekday: z.number().int().min(0).max(6),
  ranges: z.array(availabilityTimeRangeInput).max(48),
});

const upsertOverrideInput = z
  .object({
    staffProfileId: availabilityIdInput,
    locationId: availabilityIdInput.nullable(),
    onDate: z.string().trim().min(1),
    kind: z.enum(['closed', 'custom']),
    blocks: z.array(availabilityTimeRangeInput).max(48),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'closed' && value.blocks.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['blocks'],
        message: 'A closed day has no time blocks',
      });
    }
    if (value.kind === 'custom' && value.blocks.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['blocks'],
        message: 'A custom day needs at least one time block',
      });
    }
  });

const deleteOverrideInput = z.object({
  overrideId: availabilityIdInput,
});

const requestTimeOffInput = z.object({
  staffProfileId: availabilityIdInput,
  startAt: z.string().trim().min(1),
  endAt: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

const decideTimeOffInput = z.object({
  timeOffId: availabilityIdInput,
  decision: z.enum(['approved', 'declined']),
});

const previewAvailabilityChangeInput = z.object({
  staffProfileId: availabilityIdInput,
  locationId: availabilityIdInput,
  proposedByWeekday: z.record(
    z.string(),
    z.array(availabilityTimeRangeInput).max(48),
  ),
});

// Caller's own staff profile (null when the member has none — the
// own path then forbids, the write:all path never asks).
async function callerStaffProfileId(
  tenantCtx: TenantContext,
): Promise<string | null> {
  const rows = (await tenantCtx.db.execute(sql`
    select id::text as id
      from public.staff_profiles
     where tenant_id = ${tenantCtx.tenantId}
       and member_id = ${tenantCtx.memberId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  return rows[0]?.id ?? null;
}

function hasAvailabilityWriteAll(ctx: SessionContext): boolean {
  return ctx.role ? can(ctx.role, 'availability:write:all') : false;
}

function assertAvailabilityOwnOrAll(
  ctx: SessionContext,
  targetStaffProfileId: string,
  callerProfileId: string | null,
): void {
  if (hasAvailabilityWriteAll(ctx)) {
    return;
  }
  if (
    callerProfileId === targetStaffProfileId &&
    ctx.role &&
    can(ctx.role, 'availability:write:own')
  ) {
    return;
  }
  throw new ForbiddenError('You can only change your own availability');
}

// Own-or-all gate inside the transaction: managers skip the profile
// lookup (they may edit anyone); everyone else must BE the target.
async function assertOwnOrAllInTx(
  ctx: SessionContext,
  tenantCtx: TenantContext,
  targetStaffProfileId: string,
): Promise<void> {
  if (hasAvailabilityWriteAll(ctx)) {
    return;
  }
  const callerProfileId = await callerStaffProfileId(tenantCtx);
  assertAvailabilityOwnOrAll(ctx, targetStaffProfileId, callerProfileId);
}

export async function saveAvailabilityRulesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof saveWeekRules>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = saveWeekRulesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
        await assertOwnOrAllInTx(ctx, tenantCtx, parsed.data.staffProfileId);
        return saveWeekRules(tenantCtx, parsed.data);
      });
      return { ok: true, data: result };
    } catch (error) {
      // Exclusion backstop: overlapping rules for one staff member +
      // weekday (across locations) surface as a plain conflict.
      if (pgSqlState(error) === '23P01') {
        return {
          ok: false,
          code: 'conflict',
          message:
            'Those hours overlap existing hours for this staff member on that weekday.',
        };
      }
      throw error;
    }
  });
}

export async function upsertOverrideHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof upsertOverride>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = upsertOverrideInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
      await assertOwnOrAllInTx(ctx, tenantCtx, parsed.data.staffProfileId);
      return upsertOverride(tenantCtx, parsed.data);
    });
    return { ok: true, data: result };
  });
}

export async function deleteOverrideHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof deleteOverride>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = deleteOverrideInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
      // Peek first: ownership is decided by the row's staff member,
      // which the payload (override id only) does not carry.
      const rows = (await tenantCtx.db.execute(sql`
        select staff_profile_id::text as staff_profile_id
          from public.availability_overrides
         where id = ${parsed.data.overrideId}
           and tenant_id = ${tenantCtx.tenantId}
         limit 1
      `)) as unknown as Array<{ staff_profile_id: string }>;
      const ownerId = rows[0]?.staff_profile_id;
      if (!ownerId) {
        throw new NotFoundError('That day off was not found in this workspace.');
      }
      await assertOwnOrAllInTx(ctx, tenantCtx, ownerId);
      return deleteOverride(tenantCtx, parsed.data);
    });
    return { ok: true, data: result };
  });
}

// Self-service leave request: any authenticated member, own staff
// profile only — no write capability is asserted, the profile
// equality check IS the authorisation (re-checked under RLS write
// policies when the insert runs).
export async function requestTimeOffHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof requestTimeOff>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    const input = tenantInput(ctx);
    const parsed = requestTimeOffInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(input, async (tenantCtx) => {
      const callerProfileId = await callerStaffProfileId(tenantCtx);
      if (!callerProfileId || callerProfileId !== parsed.data.staffProfileId) {
        throw new ForbiddenError('You can only request time off for yourself');
      }
      return requestTimeOff(tenantCtx, parsed.data);
    });
    return { ok: true, data: result };
  });
}

export async function decideTimeOffHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof decideTimeOff>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all');
    const parsed = decideTimeOffInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      decideTimeOff(tenantCtx, parsed.data),
    );
    return { ok: true, data: result };
  });
}

export async function previewAvailabilityChangeHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<
  ActionResult<Awaited<ReturnType<typeof countAppointmentsOutsideHours>>>
> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = previewAvailabilityChangeInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
      await assertOwnOrAllInTx(ctx, tenantCtx, parsed.data.staffProfileId);
      const proposed: Record<number, Array<{ start: string; end: string }>> =
        {};
      for (const [weekday, ranges] of Object.entries(
        parsed.data.proposedByWeekday,
      )) {
        proposed[Number(weekday)] = ranges;
      }
      return countAppointmentsOutsideHours(tenantCtx, {
        staffProfileId: parsed.data.staffProfileId,
        locationId: parsed.data.locationId,
        proposed,
      });
    });
    return { ok: true, data: result };
  });
}

// --- Phase 5 availability page loader (plain server read) ---
// Returns: staff [{id, memberId, name, title, position, isBookable}],
// rulesByWeekday {weekday: [{locationId, start, end} 'HH:mm']},
// overrides upcoming [{id, locationId|null, onDate, kind, blocks}]
// (on_date >= current_date, limit 30), timeOff [{id, startAt, endAt,
// reason, status, requestedBy}] (requested + approved-future rows).
// With no staffProfileId the per-staff collections are empty.
export async function loadAvailabilityEditorData(
  deps: LoaderDeps = {},
  staffProfileId?: string,
) {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const staffRows = (await tenantCtx.db.execute(sql`
      select sp.id::text as id, sp.member_id::text as member_id,
             m.display_name as name, sp.title as title,
             sp.position as position, sp.is_bookable as is_bookable
        from public.staff_profiles sp
        join public.members m on m.id = sp.member_id
       where sp.tenant_id = ${tenantCtx.tenantId}
         and m.deactivated_at is null
       order by sp.position asc, m.display_name asc
    `)) as unknown as Array<{
      id: string;
      member_id: string;
      name: string;
      title: string | null;
      position: number;
      is_bookable: boolean;
    }>;
    const staff = staffRows.map((row) => ({
      id: row.id,
      memberId: row.member_id,
      name: row.name,
      title: row.title,
      position: row.position,
      isBookable: row.is_bookable,
    }));

    const rulesByWeekday: Record<
      number,
      Array<{ locationId: string; start: string; end: string }>
    > = {};
    let overrides: Array<{
      id: string;
      locationId: string | null;
      onDate: string;
      kind: string;
      blocks: unknown;
    }> = [];
    let timeOff: Array<{
      id: string;
      startAt: string;
      endAt: string;
      reason: string | null;
      status: string;
      requestedBy: string | null;
    }> = [];

    if (staffProfileId) {
      const ruleRows = (await tenantCtx.db.execute(sql`
        select weekday, location_id::text as location_id,
               start_time::text as start_time, end_time::text as end_time
          from public.availability_rules
         where tenant_id = ${tenantCtx.tenantId}
           and staff_profile_id = ${staffProfileId}
         order by weekday asc, start_time asc
      `)) as unknown as Array<{
        weekday: number;
        location_id: string;
        start_time: string;
        end_time: string;
      }>;
      for (const row of ruleRows) {
        const list = rulesByWeekday[row.weekday] ?? [];
        list.push({
          locationId: row.location_id,
          start: row.start_time.slice(0, 5),
          end: row.end_time.slice(0, 5),
        });
        rulesByWeekday[row.weekday] = list;
      }

      const overrideRows = (await tenantCtx.db.execute(sql`
        select id::text as id, location_id::text as location_id,
               on_date::text as on_date, kind::text as kind, blocks
          from public.availability_overrides
         where tenant_id = ${tenantCtx.tenantId}
           and staff_profile_id = ${staffProfileId}
           and on_date >= current_date
         order by on_date asc
         limit 30
      `)) as unknown as Array<{
        id: string;
        location_id: string | null;
        on_date: string;
        kind: string;
        blocks: unknown;
      }>;
      overrides = overrideRows.map((row) => ({
        id: row.id,
        locationId: row.location_id,
        onDate: row.on_date,
        kind: row.kind,
        blocks: row.blocks,
      }));

      const timeOffRows = (await tenantCtx.db.execute(sql`
        select id::text as id,
               to_char(start_at at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_at,
               to_char(end_at at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as end_at,
               reason, status::text as status,
               requested_by::text as requested_by
          from public.time_off
         where tenant_id = ${tenantCtx.tenantId}
           and staff_profile_id = ${staffProfileId}
           and (status = 'requested'
                or (status = 'approved' and end_at >= now()))
         order by start_at asc
      `)) as unknown as Array<{
        id: string;
        start_at: string;
        end_at: string;
        reason: string | null;
        status: string;
        requested_by: string | null;
      }>;
      timeOff = timeOffRows.map((row) => ({
        id: row.id,
        startAt: row.start_at,
        endAt: row.end_at,
        reason: row.reason,
        status: row.status,
        requestedBy: row.requested_by,
      }));
    }

    return {
      staff,
      staffProfileId: staffProfileId ?? null,
      rulesByWeekday,
      overrides,
      timeOff,
    };
  });
}
