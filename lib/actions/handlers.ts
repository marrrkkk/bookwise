import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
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
import {
  BookingError,
  FormValidationError,
  PolicyViolationBookingError,
  pgSqlState,
  type BookingErrorCode,
} from '@/lib/domain/booking/errors';
import {
  issueManageToken,
  previewNoShowFee,
} from '@/lib/domain/booking/manageBooking';
import {
  addServiceToAppointment,
  cancelClassSession,
  cancelSeriesFuture,
  createAdminAppointment,
  createCalendarBlock,
  createClassSession,
  createSeries,
  createWalkIn,
  deleteCalendarBlock,
  moveAppointment,
  searchClients,
  SeriesConflictError,
  setAppointmentNotes,
  shortenAppointment,
} from '@/lib/domain/appointments/admin';
import {
  autoCompleteDue,
  getAvailableTransitions,
  transitionAppointment,
  TransitionRefusedError,
  type TransitionActor,
} from '@/lib/domain/appointments/transitions';
import type { AppointmentStatus } from '@/lib/domain/appointments/state';
import {
  getAvailability,
  SlotUnavailableError,
  type AvailableDay,
} from '@/lib/domain/scheduling/availability';
import { addClientNote, deleteClientNote } from '@/lib/domain/clients/notes';
import {
  anonymiseClient,
  createClient,
  linkClientAccount,
  setClientBlocked,
  updateClient,
} from '@/lib/domain/clients/admin';
import { getClientDetail } from '@/lib/domain/clients/detail';
import { listClients, type ClientListSort } from '@/lib/domain/clients/list';
import { mergeClients, MERGE_FIELDS } from '@/lib/domain/clients/merge';
import {
  archiveForm,
  attachIntakeForm,
  createForm,
  FORM_FIELD_TYPES,
  getFormWithFields,
  listForms,
  saveFormFields,
  type FormFieldInput,
} from '@/lib/domain/forms/forms';
import {
  getAppointmentSubmission,
  hasOutstandingRequiredForm,
  revealSubmissionAnswer,
} from '@/lib/domain/forms/submissions';
import { inviteMember } from '@/lib/domain/tenancy/inviteMember';
import {
  BounceError,
  createEmailPort,
  renderTemplate,
  type EmailPort,
} from '@/lib/comms/email';
import {
  ensureDefaultTemplates,
  getTenantNotificationSettings,
  listDeliveries,
  listTemplates,
  setTenantSmsEnabled,
  updateTemplate,
  type NotificationDeliveryLogRow,
  type NotificationTemplate,
  type TenantNotificationSettings,
} from '@/lib/domain/notifications/service';
import {
  disconnectCalendar,
  resolveSyncConflict,
  setBlockSuppressed,
} from '@/lib/domain/sync/service';
import {
  createCalendarPort,
  type CalendarProvider,
} from '@/lib/integrations/calendar';
import {
  getConnectState,
  startConnectOnboarding,
  type ConnectState,
} from '@/lib/domain/payments/connect';
import {
  ProviderUnavailableError,
  type StripePort,
} from '@/lib/domain/payments/port';
import {
  addVisitLine,
  finaliseVisit,
  getVisitTotals,
  openVisitForAppointment,
  openWalkInVisit,
  prepareVisitCardPayment,
  removeVisitLine,
  setVisitDiscount,
  setVisitTip,
  VisitTotalMismatchError,
  type VisitLineInput,
} from '@/lib/domain/payments/visits';
import {
  getShiftReport,
  listPayouts,
  refundPayment,
  type RefundResult,
} from '@/lib/domain/payments/refunds';
import {
  ensureNoShowFeeCharge,
  handleNoShowUndo,
  incrementNoShowCount,
  loadLatestFeePayment,
  recordNoShowFeePrompt,
  waiveNoShowFee,
} from '@/lib/domain/payments/fees';
import type { DiscountInput, TipInput } from '@/lib/domain/money';
import { createStripePort } from '@/lib/integrations/stripe';
import { getClientReport } from '@/lib/domain/reporting/clients';
import {
  buildReportExport,
  ExportTooLargeError,
  type ExportReportKind,
} from '@/lib/domain/reporting/exports';
import { getFunnel } from '@/lib/domain/reporting/funnel';
import { getKpiSummary } from '@/lib/domain/reporting/insights';
import { getOccupancyHeatmap } from '@/lib/domain/reporting/occupancy';
import { getPayoutReport } from '@/lib/domain/reporting/payouts';
import { getRevenueReport } from '@/lib/domain/reporting/revenue';
import {
  getRevenueSeries,
  type RevenueSplitBy,
} from '@/lib/domain/reporting/series';
import type {
  PrivilegedRunner,
  ReportRange,
} from '@/lib/domain/reporting/shared';
import { getStaffReport } from '@/lib/domain/reporting/staff';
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
import {
  runAction,
  validationFailure,
  type ActionResult,
  type ErrorCode,
} from './result';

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
      // Additive (Phase 7 F4): active intake forms for the editor's
      // Forms tab attach select (listForms excludes archived).
      forms: await listForms(tenantCtx),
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
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertOwnOrAllInTx(ctx, tenantCtx, parsed.data.staffProfileId);
          return saveWeekRules(tenantCtx, parsed.data);
        },
      );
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
        throw new NotFoundError(
          'That day off was not found in this workspace.',
        );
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
      const proposed: Record<
        number,
        Array<{ start: string; end: string }>
      > = {};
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

// ---------------------------------------------------------------------
// Phase 6 additions (C2): calendar + admin appointment cores. Same
// contract as above: resolve → capability BEFORE parse → domain inside
// withTenant (RLS backstops). Own-scoping peeks the appointment's staff
// inside the transaction (availability own/all precedent above) before
// any domain call; override/move:all gates are checked POST-parse.
// Domain errors map here (runAction stays tenancy-only): BookingError
// codes mirror booking-handlers, TransitionRefused carries
// availableFrom in details, SeriesConflict carries the conflict list.

const phase6Uuid = z.uuid();
const phase6StaffId = z.union([z.uuid(), z.literal('any')]);
const phase6InstantInput = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      Temporal.Instant.from(value);
      return true;
    } catch {
      return false;
    }
  }, 'Enter a valid date and time');
const phase6PlainDateInput = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine((value) => {
    try {
      Temporal.PlainDate.from(value);
      return true;
    } catch {
      return false;
    }
  }, 'Enter a valid date');
const phase6PhoneInput = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .transform((value) => value.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{6,20}$/, 'Enter a valid phone number'));
const phase6ClientLiteInput = z.strictObject({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).nullable().optional(),
  email: z.string().trim().max(254).email().nullable().optional(),
  phone: phase6PhoneInput.nullable().optional(),
});

const PHASE6_BOOKING_CODE_MAP: Record<BookingErrorCode, ErrorCode> = {
  SLOT_TAKEN: 'slot_taken',
  PAYMENT_REQUIRED: 'payment_required',
  CLASS_FULL: 'class_full',
  GUEST_BOOKING_DISABLED: 'guest_booking_disabled',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  VALIDATION: 'validation_failed',
  POLICY_VIOLATION: 'policy_violation',
};

function phase6Failure(error: unknown): ActionResult<never> | null {
  if (error instanceof TransitionRefusedError) {
    return {
      ok: false,
      code: 'conflict',
      message: error.message,
      details: { availableFrom: error.availableFrom },
    };
  }
  if (error instanceof SeriesConflictError) {
    return {
      ok: false,
      code: 'conflict',
      message: error.message,
      details: { conflicts: error.conflicts },
    };
  }
  if (error instanceof SlotUnavailableError) {
    return { ok: false, code: 'slot_taken', message: error.message };
  }
  if (error instanceof BookingError) {
    return {
      ok: false,
      code: PHASE6_BOOKING_CODE_MAP[error.code],
      message: error.message,
      ...(error instanceof PolicyViolationBookingError
        ? {
            newOutcome: error.newOutcome,
            details: { newOutcome: error.newOutcome },
          }
        : {}),
      ...(error.alternatives && error.alternatives.length > 0
        ? {
            alternatives: error.alternatives.map((alt) => ({
              startAt: alt.startAt,
            })),
          }
        : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  }
  if (pgSqlState(error) === '23P01') {
    return {
      ok: false,
      code: 'slot_taken',
      message: 'That time was just taken.',
    };
  }
  return null;
}

function hasPhase6Cap(ctx: SessionContext, capability: string): boolean {
  return ctx.role ? can(ctx.role, capability) : false;
}

function memberActor(tenantCtx: TenantContext): TransitionActor {
  return {
    kind: 'member',
    memberId: tenantCtx.memberId ?? null,
    role: tenantCtx.role ?? null,
  };
}

// Status peek FOR UPDATE (Phase 9 M6): the transition handler reads
// the from-status under the same row lock transitionAppointment
// takes, so the no-show undo hook fires on the true source status.
async function peekAppointmentStatusForUpdate(
  tenantCtx: TenantContext,
  appointmentId: string,
): Promise<string | null> {
  const rows = (await tenantCtx.db.execute(sql`
    select status::text as status
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${tenantCtx.tenantId}
     limit 1 for update
  `)) as unknown as Array<{ status: string }>;
  return rows[0]?.status ?? null;
}

async function peekAppointmentStaffId(
  tenantCtx: TenantContext,
  appointmentId: string,
): Promise<string | null> {
  const rows = (await tenantCtx.db.execute(sql`
    select staff_profile_id::text as staff_profile_id
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${tenantCtx.tenantId}
     limit 1
  `)) as unknown as Array<{ staff_profile_id: string }>;
  return rows[0]?.staff_profile_id ?? null;
}

// Own-or-all for an existing appointment: peek first (missing row is
// indistinguishable from foreign), then caller profile on the own path.
// The RLS select narrowing (0025 §4.1) hides other staff's rows from an
// :own caller, so a missed peek on the own path is re-checked on the
// privileged executor (tenant pinned in WHERE) purely to answer
// forbidden-vs-not-found honestly; authorisation itself is the
// capability + equality check here, never the peeked value alone.
async function assertAppointmentOwnOrAll(
  deps: TeamActionDeps,
  ctx: SessionContext,
  tenantCtx: TenantContext,
  appointmentId: string,
  allCapability: string,
  ownCapability: string,
): Promise<void> {
  let ownerStaffId = await peekAppointmentStaffId(tenantCtx, appointmentId);
  if (!ownerStaffId && !hasPhase6Cap(ctx, allCapability)) {
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const rows = (await runPrivileged(async ({ db }) =>
      db.execute(sql`
        select staff_profile_id::text as staff_profile_id
          from public.appointments
         where id = ${appointmentId} and tenant_id = ${tenantCtx.tenantId}
         limit 1
      `),
    )) as unknown as Array<{ staff_profile_id: string }>;
    ownerStaffId = rows[0]?.staff_profile_id ?? null;
    if (ownerStaffId) {
      throw new ForbiddenError('You can only change your own appointments');
    }
  }
  if (!ownerStaffId) {
    throw new NotFoundError('Appointment not found in this workspace.');
  }
  if (hasPhase6Cap(ctx, allCapability)) {
    return;
  }
  const callerProfileId = await callerStaffProfileId(tenantCtx);
  if (callerProfileId === ownerStaffId && hasPhase6Cap(ctx, ownCapability)) {
    return;
  }
  throw new ForbiddenError('You can only change your own appointments');
}

async function assertCreateStaffOwnOrAll(
  ctx: SessionContext,
  tenantCtx: TenantContext,
  staffId: string | 'any',
): Promise<void> {
  if (hasPhase6Cap(ctx, 'appointment:write:all')) {
    return;
  }
  const callerProfileId = await callerStaffProfileId(tenantCtx);
  if (
    callerProfileId !== null &&
    staffId === callerProfileId &&
    hasPhase6Cap(ctx, 'appointment:write:own')
  ) {
    return;
  }
  throw new ForbiddenError('You can only book appointments for yourself');
}

function assertHoursOverrideAllowed(
  ctx: SessionContext,
  isOverride: boolean,
): void {
  if (isOverride && !hasPhase6Cap(ctx, 'appointment:move:all')) {
    throw new ForbiddenError('Only a manager can book outside working hours');
  }
}

// STRICT create payload (task C2): unknown keys fail so the composer
// cannot smuggle fields the domain does not price or snapshot.
const createAppointmentInput = z
  .strictObject({
    clientId: phase6Uuid.nullable().optional(),
    client: phase6ClientLiteInput.nullable().optional(),
    serviceId: phase6Uuid,
    locationId: phase6Uuid,
    staffId: phase6StaffId,
    classSessionId: phase6Uuid.nullable().optional(),
    startAt: phase6InstantInput,
    addonIds: z.array(phase6Uuid).max(20).optional(),
    clientNote: z.string().max(2000).nullable().optional(),
    internalNote: z.string().max(4000).nullable().optional(),
    isOverride: z.boolean().optional(),
    overrideReason: z.string().trim().max(500).optional(),
    idempotencyKey: phase6Uuid,
  })
  .superRefine((value, ctx) => {
    if (!value.clientId && !value.client) {
      ctx.addIssue({
        code: 'custom',
        path: ['client'],
        message: 'A client is required',
      });
    }
  });

export async function createAppointmentHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createAdminAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = createAppointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    assertHoursOverrideAllowed(ctx, parsed.data.isOverride ?? false);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertCreateStaffOwnOrAll(ctx, tenantCtx, parsed.data.staffId);
          return createAdminAppointment(tenantCtx, {
            clientId: parsed.data.clientId ?? null,
            client: parsed.data.client ?? null,
            serviceId: parsed.data.serviceId,
            locationId: parsed.data.locationId,
            staffId: parsed.data.staffId,
            classSessionId: parsed.data.classSessionId ?? null,
            startAt: parsed.data.startAt,
            addonIds: parsed.data.addonIds,
            clientNote: parsed.data.clientNote ?? null,
            internalNote: parsed.data.internalNote ?? null,
            isOverride: parsed.data.isOverride ?? false,
            overrideReason: parsed.data.overrideReason ?? null,
            idempotencyKey: parsed.data.idempotencyKey,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createWalkInInput = z
  .strictObject({
    clientId: phase6Uuid.nullable().optional(),
    client: phase6ClientLiteInput.nullable().optional(),
    serviceId: phase6Uuid,
    locationId: phase6Uuid,
    staffId: phase6StaffId,
    addonIds: z.array(phase6Uuid).max(20).optional(),
    clientNote: z.string().max(2000).nullable().optional(),
    internalNote: z.string().max(4000).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.clientId && !value.client) {
      ctx.addIssue({
        code: 'custom',
        path: ['client'],
        message: 'A client is required',
      });
    }
  });

export async function createWalkInHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createWalkIn>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = createWalkInInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertCreateStaffOwnOrAll(ctx, tenantCtx, parsed.data.staffId);
          return createWalkIn(tenantCtx, {
            clientId: parsed.data.clientId ?? null,
            client: parsed.data.client ?? null,
            serviceId: parsed.data.serviceId,
            locationId: parsed.data.locationId,
            staffId: parsed.data.staffId,
            addonIds: parsed.data.addonIds,
            clientNote: parsed.data.clientNote ?? null,
            internalNote: parsed.data.internalNote ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const moveAppointmentInput = z.object({
  appointmentId: phase6Uuid,
  newStartAt: phase6InstantInput,
  staffId: phase6StaffId.optional(),
  overrideReason: z.string().trim().max(500).optional(),
});

export async function moveAppointmentHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof moveAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:move:all', 'appointment:move:own');
    const parsed = moveAppointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (
      parsed.data.overrideReason?.trim() &&
      !hasPhase6Cap(ctx, 'appointment:move:all')
    ) {
      throw new ForbiddenError(
        'Only a manager can move an appointment outside working hours',
      );
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:move:all',
            'appointment:move:own',
          );
          if (
            !hasPhase6Cap(ctx, 'appointment:move:all') &&
            parsed.data.staffId &&
            parsed.data.staffId !== 'any'
          ) {
            const callerProfileId = await callerStaffProfileId(tenantCtx);
            if (parsed.data.staffId !== callerProfileId) {
              throw new ForbiddenError(
                'You can only move your own appointments to yourself',
              );
            }
          }
          return moveAppointment(tenantCtx, parsed.data.appointmentId, {
            newStartAt: parsed.data.newStartAt,
            staffId: parsed.data.staffId,
            overrideReason: parsed.data.overrideReason ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const addServiceInput = z.object({
  appointmentId: phase6Uuid,
  serviceId: phase6Uuid,
  addonIds: z.array(phase6Uuid).max(20).optional(),
});

export async function addServiceToAppointmentHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof addServiceToAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = addServiceInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:write:all',
            'appointment:write:own',
          );
          return addServiceToAppointment(tenantCtx, parsed.data.appointmentId, {
            serviceId: parsed.data.serviceId,
            addonIds: parsed.data.addonIds,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const shortenAppointmentInput = z.object({
  appointmentId: phase6Uuid,
  newEndAt: phase6InstantInput,
  reason: z.string().trim().max(500).optional(),
});

export async function shortenAppointmentHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof shortenAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = shortenAppointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:write:all',
            'appointment:write:own',
          );
          return shortenAppointment(tenantCtx, parsed.data.appointmentId, {
            newEndAt: parsed.data.newEndAt,
            reason: parsed.data.reason ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const setAppointmentNotesInput = z
  .object({
    appointmentId: phase6Uuid,
    clientNote: z.string().max(2000).nullable().optional(),
    internalNote: z.string().max(4000).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.clientNote === undefined && value.internalNote === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Nothing to update',
      });
    }
  });

export async function setAppointmentNotesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setAppointmentNotes>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = setAppointmentNotesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:write:all',
            'appointment:write:own',
          );
          return setAppointmentNotes(tenantCtx, parsed.data.appointmentId, {
            clientNote: parsed.data.clientNote,
            internalNote: parsed.data.internalNote,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const appointmentTransitionInput = z.object({
  appointmentId: phase6Uuid,
  reason: z.string().trim().max(500).optional(),
});

async function runAppointmentTransition(
  deps: PaymentsActionDeps,
  raw: unknown,
  to: AppointmentStatus,
  capPrefix: 'status' | 'cancel',
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    const allCapability = `appointment:${capPrefix}:all`;
    const ownCapability = `appointment:${capPrefix}:own`;
    requireCapability(ctx, allCapability, ownCapability);
    const parsed = appointmentTransitionInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            allCapability,
            ownCapability,
          );
          // Capture the no-show fee outcome BEFORE marking, so the
          // audit row below records what the policy said at marking
          // time (Phase 9 M6 post-steps charge/waive from it).
          const noShowPreview =
            to === 'no_show'
              ? await previewNoShowFee(tenantCtx, parsed.data.appointmentId)
              : null;
          // Phase 9 M6 undo hook source status, peeked FOR UPDATE in
          // this transaction (see peekAppointmentStatusForUpdate).
          const fromStatus =
            to === 'completed'
              ? await peekAppointmentStatusForUpdate(
                  tenantCtx,
                  parsed.data.appointmentId,
                )
              : null;
          const transitioned = await transitionAppointment(tenantCtx, {
            appointmentId: parsed.data.appointmentId,
            to,
            actor: memberActor(tenantCtx),
            reason: parsed.data.reason || undefined,
          });
          if (noShowPreview) {
            // Phase 9 M6 post-steps, same transaction as the marking
            // (atomic: no crash window between the no-show and its
            // count/fee rows; the drawer prompt state is derived
            // from payments/audit absence either way). Count first
            // so the audit carries it; auto-charge opens the fee
            // payment + job here, otherwise the drawer prompt
            // (recordNoShowFeePrompt) offers Charge/Waive for 24h.
            const count = await incrementNoShowCount(
              tenantCtx,
              parsed.data.appointmentId,
            );
            await tenantCtx.db.execute(sql`
              insert into public.audit_log (
                tenant_id, actor_member_id, actor_user_id,
                action, entity_type, entity_id, metadata
              )
              values (
                ${tenantCtx.tenantId}, ${tenantCtx.memberId ?? null},
                ${tenantCtx.userId ?? null}, 'appointment.no_show',
                'appointment', ${parsed.data.appointmentId},
                ${JSON.stringify({
                  outcome: noShowPreview.outcome,
                  noShowCount: count.noShowCount,
                  requiresDeposit: count.requiresDeposit,
                })}::jsonb
              )
            `);
            if (noShowPreview.outcome.kind === 'fee') {
              const tenantRows = (await tenantCtx.db.execute(sql`
                select auto_charge_no_show_fee
                  from public.tenants
                 where id = ${tenantCtx.tenantId}
                 limit 1
              `)) as unknown as Array<{ auto_charge_no_show_fee: boolean }>;
              if (tenantRows[0]?.auto_charge_no_show_fee) {
                await ensureNoShowFeeCharge(
                  tenantCtx,
                  parsed.data.appointmentId,
                );
              }
            }
          }
          if (to === 'completed' && fromStatus === 'no_show') {
            // Manager undo of a no-show (workflow 03 §3): refund a
            // succeeded fee + decrement the count, in this same
            // transaction (see handleNoShowUndo for the rationale).
            const stripe = deps.stripePort ?? createStripePort();
            await handleNoShowUndo(
              tenantCtx,
              parsed.data.appointmentId,
              stripe,
            );
          }
          if (to === 'cancelled') {
            // Seat-freeing mirror of manageBooking.cancelAppointment:
            // harmless when the state machine already synced the row.
            await tenantCtx.db.execute(sql`
              update public.class_attendees
                 set status = 'cancelled'
               where appointment_id = ${parsed.data.appointmentId}
                 and tenant_id = ${tenantCtx.tenantId}
                 and status <> 'cancelled'
            `);
          }
          return transitioned;
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

export async function confirmAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAppointmentTransition(deps, raw, 'confirmed', 'status');
}

export async function checkInAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAppointmentTransition(deps, raw, 'in_progress', 'status');
}

export async function completeAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAppointmentTransition(deps, raw, 'completed', 'status');
}

export async function markNoShowAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAppointmentTransition(deps, raw, 'no_show', 'status');
}

export async function cancelAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof transitionAppointment>>>> {
  return runAppointmentTransition(deps, raw, 'cancelled', 'cancel');
}

// Phase 9 M6 no-show fee prompt actions (Ruling 8): Charge/Waive
// need appointment:status (same as the marker), own-scoping peeks
// like every Phase 6 transition handler. Send-link is the
// requires_action/declined task action: issues a fresh manage token
// (the payment-link surrogate — no Stripe payment-link creation in
// the port, M7 deviation) and audits the send.
const chargeNoShowFeeInput = z.object({
  appointmentId: phase6Uuid,
});

export async function chargeNoShowFeeHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof ensureNoShowFeeCharge>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:status:all', 'appointment:status:own');
    const parsed = chargeNoShowFeeInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:status:all',
            'appointment:status:own',
          );
          return ensureNoShowFeeCharge(tenantCtx, parsed.data.appointmentId);
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

export async function waiveNoShowFeeHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof waiveNoShowFee>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:status:all', 'appointment:status:own');
    const parsed = chargeNoShowFeeInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:status:all',
            'appointment:status:own',
          );
          return waiveNoShowFee(tenantCtx, parsed.data.appointmentId);
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

export async function sendFeePaymentLinkHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<{ token: string; expiresAt: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:status:all', 'appointment:status:own');
    const parsed = chargeNoShowFeeInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      // Own/all peek under member RLS first; token issuance + audit run
      // privileged (0028 grants authenticated nothing on tokens — the
      // F3 issueManageTokenHandler precedent).
      const input = tenantInput(ctx);
      await runWithTenant(input, async (tenantCtx) => {
        await assertAppointmentOwnOrAll(
          deps,
          ctx,
          tenantCtx,
          parsed.data.appointmentId,
          'appointment:status:all',
          'appointment:status:own',
        );
      });
      const runPrivileged = deps.runPrivileged ?? withPrivileged;
      const result = await runPrivileged(async ({ db }) => {
        const privilegedCtx = { tenantId: input.tenantId, db };
        const issued = await issueManageToken(
          privilegedCtx,
          parsed.data.appointmentId,
        );
        const latest = await loadLatestFeePayment(
          privilegedCtx,
          parsed.data.appointmentId,
        );
        await db.execute(sql`
            insert into public.audit_log (
              tenant_id, actor_member_id, actor_user_id,
              action, entity_type, entity_id, metadata
            )
            values (
              ${input.tenantId}, ${ctx.memberId ?? null},
              ${ctx.userId ?? null},
              'appointment.fee_payment_link_sent', 'appointment',
              ${parsed.data.appointmentId},
              ${JSON.stringify({ paymentId: latest?.paymentId ?? null })}::jsonb
            )
          `);
        return issued;
      });
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const getAppointmentTransitionsInput = z.object({
  appointmentId: phase6Uuid,
});

export async function getAppointmentTransitionsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<
  ActionResult<{
    transitions: Awaited<ReturnType<typeof getAvailableTransitions>>;
  }>
> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:read:all', 'appointment:read:own');
    const parsed = getAppointmentTransitionsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const transitions = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'appointment:read:all',
            'appointment:read:own',
          );
          return getAvailableTransitions(
            tenantCtx,
            parsed.data.appointmentId,
            memberActor(tenantCtx),
          );
        },
      );
      return { ok: true, data: { transitions } };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createSeriesInput = z
  .object({
    clientId: phase6Uuid.nullable().optional(),
    client: phase6ClientLiteInput.nullable().optional(),
    serviceId: phase6Uuid,
    locationId: phase6Uuid,
    staffId: phase6StaffId,
    firstStartAt: phase6InstantInput,
    everyWeeks: z.number().int().min(1).max(52),
    count: z.number().int().min(2).max(52),
    addonIds: z.array(phase6Uuid).max(20).optional(),
    clientNote: z.string().max(2000).nullable().optional(),
    internalNote: z.string().max(4000).nullable().optional(),
    bookAvailableOnly: z.boolean().optional(),
    overrideReason: z.string().trim().max(500).optional(),
    idempotencyKey: phase6Uuid.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.clientId && !value.client) {
      ctx.addIssue({
        code: 'custom',
        path: ['client'],
        message: 'A client is required',
      });
    }
  });

export async function createSeriesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createSeries>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = createSeriesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (
      parsed.data.overrideReason?.trim() &&
      !hasPhase6Cap(ctx, 'appointment:move:all')
    ) {
      throw new ForbiddenError(
        'Only a manager can book a series outside working hours',
      );
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertCreateStaffOwnOrAll(ctx, tenantCtx, parsed.data.staffId);
          return createSeries(tenantCtx, {
            clientId: parsed.data.clientId ?? null,
            client: parsed.data.client ?? null,
            serviceId: parsed.data.serviceId,
            locationId: parsed.data.locationId,
            staffId: parsed.data.staffId,
            firstStartAt: parsed.data.firstStartAt,
            everyWeeks: parsed.data.everyWeeks,
            count: parsed.data.count,
            addonIds: parsed.data.addonIds,
            clientNote: parsed.data.clientNote ?? null,
            internalNote: parsed.data.internalNote ?? null,
            bookAvailableOnly: parsed.data.bookAvailableOnly ?? false,
            overrideReason: parsed.data.overrideReason ?? null,
            idempotencyKey: parsed.data.idempotencyKey ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const cancelSeriesInput = z.object({
  seriesId: phase6Uuid,
  reason: z.string().trim().max(500).optional(),
});

export async function cancelSeriesHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof cancelSeriesFuture>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:cancel:all', 'appointment:cancel:own');
    const parsed = cancelSeriesInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          if (!hasPhase6Cap(ctx, 'appointment:cancel:all')) {
            const staffRows = (await tenantCtx.db.execute(sql`
              select distinct staff_profile_id::text as staff_profile_id
                from public.appointments
               where tenant_id = ${tenantCtx.tenantId}
                 and series_id = ${parsed.data.seriesId}
                 and status in ('pending', 'confirmed')
                 and start_at > now()
            `)) as unknown as Array<{ staff_profile_id: string }>;
            const callerProfileId = await callerStaffProfileId(tenantCtx);
            if (
              staffRows.some((row) => row.staff_profile_id !== callerProfileId)
            ) {
              throw new ForbiddenError('You can only cancel your own series');
            }
          }
          return cancelSeriesFuture(tenantCtx, parsed.data.seriesId);
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createClassSessionInput = z.object({
  serviceId: phase6Uuid,
  staffProfileId: phase6Uuid,
  locationId: phase6Uuid,
  startAt: phase6InstantInput,
  endAt: phase6InstantInput,
  capacity: z.number().int().min(1).max(200),
});

export async function createClassSessionHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createClassSession>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all');
    const parsed = createClassSessionInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        createClassSession(tenantCtx, parsed.data),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const cancelClassSessionInput = z.object({
  classSessionId: phase6Uuid,
  reason: z.string().trim().min(1).max(500),
});

export async function cancelClassSessionHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof cancelClassSession>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all');
    const parsed = cancelClassSessionInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        cancelClassSession(tenantCtx, parsed.data),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createCalendarBlockInput = z.object({
  staffProfileId: phase6Uuid,
  locationId: phase6Uuid.nullable().optional(),
  startAt: phase6InstantInput,
  endAt: phase6InstantInput,
  title: z.string().trim().max(120).optional(),
  note: z.string().max(4000).nullable().optional(),
});

export async function createCalendarBlockHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createCalendarBlock>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = createCalendarBlockInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertOwnOrAllInTx(ctx, tenantCtx, parsed.data.staffProfileId);
          return createCalendarBlock(tenantCtx, {
            staffProfileId: parsed.data.staffProfileId,
            locationId: parsed.data.locationId ?? null,
            startAt: parsed.data.startAt,
            endAt: parsed.data.endAt,
            title: parsed.data.title ?? null,
            note: parsed.data.note ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const deleteCalendarBlockInput = z.object({
  blockId: phase6Uuid,
});

export async function deleteCalendarBlockHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof deleteCalendarBlock>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = deleteCalendarBlockInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          const rows = (await tenantCtx.db.execute(sql`
            select staff_profile_id::text as staff_profile_id
              from public.calendar_blocks
             where id = ${parsed.data.blockId}
               and tenant_id = ${tenantCtx.tenantId}
             limit 1
          `)) as unknown as Array<{ staff_profile_id: string }>;
          if (!rows[0]) {
            throw new NotFoundError(
              'That block was not found in this workspace.',
            );
          }
          await assertOwnOrAllInTx(ctx, tenantCtx, rows[0].staff_profile_id);
          return deleteCalendarBlock(tenantCtx, parsed.data.blockId);
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const searchClientsInput = z.object({
  query: z.string().trim().max(120),
});

export async function searchClientsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<
  ActionResult<{ clients: Awaited<ReturnType<typeof searchClients>> }>
> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:read:all', 'client:read:own');
    const parsed = searchClientsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const clients = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        searchClients(tenantCtx, parsed.data.query),
      );
      return { ok: true, data: { clients } };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const getMemberAvailabilityInput = z
  .object({
    serviceId: phase6Uuid,
    locationId: phase6Uuid,
    staffId: phase6StaffId,
    addonIds: z.array(phase6Uuid).max(20).optional(),
    dateFrom: phase6PlainDateInput,
    dateTo: phase6PlainDateInput,
  })
  .superRefine((value, ctx) => {
    const from = Temporal.PlainDate.from(value.dateFrom);
    const to = Temporal.PlainDate.from(value.dateTo);
    if (Temporal.PlainDate.compare(from, to) > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['dateTo'],
        message: 'End date must be on or after the start date',
      });
      return;
    }
    if (to.since(from, { largestUnit: 'days' }).days > 60) {
      ctx.addIssue({
        code: 'custom',
        path: ['dateTo'],
        message: 'Choose a range of 60 days or fewer',
      });
    }
  });

export async function getMemberAvailabilityHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<{ days: AvailableDay[]; timezone: string | null }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:read:all', 'appointment:read:own');
    const parsed = getMemberAvailabilityInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const data = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
        const days = await getAvailability(tenantCtx, {
          tenantId: tenantCtx.tenantId,
          locationId: parsed.data.locationId,
          serviceId: parsed.data.serviceId,
          staffIds:
            parsed.data.staffId === 'any' ? 'any' : [parsed.data.staffId],
          addonIds: parsed.data.addonIds,
          dateFrom: parsed.data.dateFrom,
          dateTo: parsed.data.dateTo,
        });
        const zoneRows = (await tenantCtx.db.execute(sql`
          select timezone
            from public.locations
           where id = ${parsed.data.locationId}
             and tenant_id = ${tenantCtx.tenantId}
           limit 1
        `)) as unknown as Array<{ timezone: string }>;
        return { days, timezone: zoneRows[0]?.timezone ?? null };
      });
      return { ok: true, data };
    } catch (error) {
      const failure = phase6Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

// --- Phase 6 calendar loaders (plain server reads, not actions) ---
// loadCalendarData: ONE withTenant tx — autoCompleteDue first, then the
// windowed reads. Cancelled/rescheduled rows never draw (history lives
// in the drawer chain). Own-scoping: a caller without
// appointment:read:all sees only their own staff column.
export interface CalendarAppointmentRow {
  id: string;
  staffProfileId: string;
  clientId: string;
  serviceId: string;
  locationId: string;
  classSessionId: string | null;
  seriesId: string | null;
  serviceName: string;
  clientFirstName: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  isOverride: boolean;
  priceMinor: number;
  hasInternalNote: boolean;
}

export interface CalendarHoldRow {
  id: string;
  staffProfileId: string;
  serviceId: string;
  startAt: string;
  endAt: string;
  expiresAt: string;
}

export interface CalendarBlockRow {
  id: string;
  staffProfileId: string;
  locationId: string | null;
  title: string;
  startAt: string;
  endAt: string;
}

export interface CalendarClassSessionRow {
  id: string;
  serviceId: string;
  staffProfileId: string;
  locationId: string;
  startAt: string;
  endAt: string;
  capacity: number;
  bookedCount: number;
  status: string;
}

export interface CalendarAttentionRow {
  appointmentId: string;
  staffProfileId: string;
  clientFirstName: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: string;
}

// Phase 8 additive: unresolved personal-calendar conflicts in the
// window + staff whose sync is degraded (paused chip). `summary` is
// the external event's own title — shown only when the conflict is
// on the caller's own appointment (08 §1.1 privacy rule).
export interface CalendarSyncConflictRow {
  id: string;
  appointmentId: string;
  summary: string | null;
  provider: string;
}

export interface CalendarData {
  appointments: CalendarAppointmentRow[];
  holds: CalendarHoldRow[];
  blocks: CalendarBlockRow[];
  classSessions: CalendarClassSessionRow[];
  attention: CalendarAttentionRow[];
  serverNowISO: string;
  syncConflicts: CalendarSyncConflictRow[];
  syncPausedStaffIds: string[];
}

export interface LoadCalendarParams {
  fromISO: string;
  toISO: string;
  staffIds?: string[];
  locationId?: string;
}

function phase6Iso(expr: string, alias: string) {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

export async function loadCalendarData(
  deps: LoaderDeps = {},
  params: LoadCalendarParams,
): Promise<CalendarData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    await autoCompleteDue(tenantCtx);

    const nowRows = (await tenantCtx.db.execute(sql`
      select ${phase6Iso('now()', 'db_now')}
    `)) as unknown as Array<{ db_now: string }>;
    const serverNowISO = nowRows[0]!.db_now;

    const ownOnly = !hasPhase6Cap(ctx, 'appointment:read:all');
    let effectiveStaffIds: string[] | null =
      params.staffIds && params.staffIds.length > 0
        ? [...params.staffIds]
        : null;
    if (ownOnly) {
      const callerProfileId = await callerStaffProfileId(tenantCtx);
      effectiveStaffIds = callerProfileId ? [callerProfileId] : [];
    }

    const staffClause = (column: string) => {
      if (effectiveStaffIds === null) {
        return sql``;
      }
      if (effectiveStaffIds.length === 0) {
        return sql`and false`;
      }
      return sql`and ${sql.raw(column)} in (${sql.join(
        effectiveStaffIds.map((id) => sql`${id}`),
        sql.raw(', '),
      )})`;
    };
    const locationClause = (column: string) =>
      params.locationId
        ? sql`and ${sql.raw(column)} = ${params.locationId}`
        : sql``;

    const appointmentRows = (await tenantCtx.db.execute(sql`
      select a.id::text as id,
             a.staff_profile_id::text as staff_profile_id,
             a.client_id::text as client_id,
             a.service_id::text as service_id,
             a.location_id::text as location_id,
             a.class_session_id::text as class_session_id,
             a.series_id::text as series_id,
             a.service_name, c.first_name as client_first_name,
             ${phase6Iso('a.start_at', 'start_at')},
             ${phase6Iso('a.end_at', 'end_at')},
             a.timezone, a.status::text as status, a.is_override,
             a.service_price_minor::text as price_minor_text,
             (a.internal_note is not null
               and length(btrim(a.internal_note)) > 0) as has_internal_note
        from public.appointments a
        join public.clients c on c.id = a.client_id
       where a.tenant_id = ${tenantCtx.tenantId}
         and a.start_at < ${params.toISO}::timestamptz
         and a.end_at > ${params.fromISO}::timestamptz
         and a.status not in ('cancelled', 'rescheduled')
         ${staffClause('a.staff_profile_id')}
         ${locationClause('a.location_id')}
       order by a.start_at asc, a.id asc
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      client_id: string;
      service_id: string;
      location_id: string;
      class_session_id: string | null;
      series_id: string | null;
      service_name: string;
      client_first_name: string;
      start_at: string;
      end_at: string;
      timezone: string;
      status: string;
      is_override: boolean;
      price_minor_text: string;
      has_internal_note: boolean;
    }>;
    const appointments: CalendarAppointmentRow[] = appointmentRows.map(
      (row) => ({
        id: row.id,
        staffProfileId: row.staff_profile_id,
        clientId: row.client_id,
        serviceId: row.service_id,
        locationId: row.location_id,
        classSessionId: row.class_session_id,
        seriesId: row.series_id,
        serviceName: row.service_name,
        clientFirstName: row.client_first_name,
        startAt: row.start_at,
        endAt: row.end_at,
        timezone: row.timezone,
        status: row.status,
        isOverride: row.is_override,
        priceMinor: Number(row.price_minor_text),
        hasInternalNote: row.has_internal_note,
      }),
    );

    const holdRows = (await tenantCtx.db.execute(sql`
      select h.id::text as id,
             h.staff_profile_id::text as staff_profile_id,
             h.service_id::text as service_id,
             ${phase6Iso('lower(h.occupancy)', 'start_at')},
             ${phase6Iso('upper(h.occupancy)', 'end_at')},
             ${phase6Iso('h.expires_at', 'expires_at')}
        from public.slot_holds h
       where h.tenant_id = ${tenantCtx.tenantId}
         and h.expires_at > now()
         and h.occupancy && tstzrange(${params.fromISO}::timestamptz,
                                        ${params.toISO}::timestamptz, '[)')
         ${staffClause('h.staff_profile_id')}
       order by lower(h.occupancy) asc
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      service_id: string;
      start_at: string;
      end_at: string;
      expires_at: string;
    }>;
    const holds: CalendarHoldRow[] = holdRows.map((row) => ({
      id: row.id,
      staffProfileId: row.staff_profile_id,
      serviceId: row.service_id,
      startAt: row.start_at,
      endAt: row.end_at,
      expiresAt: row.expires_at,
    }));

    const blockRows = (await tenantCtx.db.execute(sql`
      select b.id::text as id,
             b.staff_profile_id::text as staff_profile_id,
             b.location_id::text as location_id, b.title,
             ${phase6Iso('b.start_at', 'start_at')},
             ${phase6Iso('b.end_at', 'end_at')}
        from public.calendar_blocks b
       where b.tenant_id = ${tenantCtx.tenantId}
         and b.start_at < ${params.toISO}::timestamptz
         and b.end_at > ${params.fromISO}::timestamptz
         ${staffClause('b.staff_profile_id')}
       order by b.start_at asc
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      location_id: string | null;
      title: string;
      start_at: string;
      end_at: string;
    }>;
    const blocks: CalendarBlockRow[] = blockRows.map((row) => ({
      id: row.id,
      staffProfileId: row.staff_profile_id,
      locationId: row.location_id,
      title: row.title,
      startAt: row.start_at,
      endAt: row.end_at,
    }));

    const sessionRows = (await tenantCtx.db.execute(sql`
      select cs.id::text as id, cs.service_id::text as service_id,
             cs.staff_profile_id::text as staff_profile_id,
             cs.location_id::text as location_id,
             ${phase6Iso('cs.start_at', 'start_at')},
             ${phase6Iso('cs.end_at', 'end_at')},
             cs.capacity, cs.status::text as status,
             (select count(*)::int from public.class_attendees ca
               where ca.class_session_id = cs.id
                 and ca.status <> 'cancelled') as booked_count
        from public.class_sessions cs
       where cs.tenant_id = ${tenantCtx.tenantId}
         and cs.status in ('pending', 'confirmed', 'in_progress')
         and cs.start_at < ${params.toISO}::timestamptz
         and cs.end_at > ${params.fromISO}::timestamptz
         ${staffClause('cs.staff_profile_id')}
         ${locationClause('cs.location_id')}
       order by cs.start_at asc
    `)) as unknown as Array<{
      id: string;
      service_id: string;
      staff_profile_id: string;
      location_id: string;
      start_at: string;
      end_at: string;
      capacity: number;
      status: string;
      booked_count: number;
    }>;
    const classSessions: CalendarClassSessionRow[] = sessionRows.map((row) => ({
      id: row.id,
      serviceId: row.service_id,
      staffProfileId: row.staff_profile_id,
      locationId: row.location_id,
      startAt: row.start_at,
      endAt: row.end_at,
      capacity: row.capacity,
      bookedCount: row.booked_count,
      status: row.status,
    }));

    // Ruling 12 (C2 scope): forgotten check-outs only — in_progress
    // rows past end+2h, computed from the appointments just read.
    const attentionThreshold = Temporal.Instant.from(serverNowISO).subtract({
      hours: 2,
    }).epochNanoseconds;
    const attention: CalendarAttentionRow[] = appointments
      .filter(
        (row) =>
          row.status === 'in_progress' &&
          Temporal.Instant.from(row.endAt).epochNanoseconds <
            attentionThreshold,
      )
      .map((row) => ({
        appointmentId: row.id,
        staffProfileId: row.staffProfileId,
        clientFirstName: row.clientFirstName,
        serviceName: row.serviceName,
        startAt: row.startAt,
        endAt: row.endAt,
        status: row.status,
      }));

    // Phase 8 additive (P5): unresolved sync conflicts overlapping
    // the window + degraded staff ids for the paused chip.
    const syncCallerProfileId = await callerStaffProfileId(tenantCtx);
    const conflictRows = (await tenantCtx.db.execute(sql`
      select sc.id::text as id,
             sc.appointment_id::text as appointment_id,
             c.provider::text as provider,
             a.staff_profile_id::text as appointment_staff_id,
             eb.summary as block_summary
        from public.sync_conflicts sc
        join public.appointments a
          on a.id = sc.appointment_id and a.tenant_id = sc.tenant_id
        join public.calendar_connections c
          on c.id = sc.connection_id and c.tenant_id = sc.tenant_id
        left join public.external_busy_blocks eb
          on eb.connection_id = sc.connection_id
         and eb.provider_event_id = sc.external_event_id
         and eb.tenant_id = sc.tenant_id
       where sc.tenant_id = ${tenantCtx.tenantId}
         and sc.resolved_at is null
         and a.start_at < ${params.toISO}::timestamptz
         and a.end_at > ${params.fromISO}::timestamptz
         and a.status not in ('cancelled', 'rescheduled')
         ${staffClause('a.staff_profile_id')}
       order by a.start_at asc, sc.id asc
    `)) as unknown as Array<{
      id: string;
      appointment_id: string;
      provider: string;
      appointment_staff_id: string;
      block_summary: string | null;
    }>;
    const syncConflicts: CalendarSyncConflictRow[] = conflictRows.map(
      (row) => ({
        id: row.id,
        appointmentId: row.appointment_id,
        summary:
          syncCallerProfileId !== null &&
          row.appointment_staff_id === syncCallerProfileId
            ? row.block_summary
            : null,
        provider: row.provider,
      }),
    );
    const pausedRows = (await tenantCtx.db.execute(sql`
      select distinct staff_profile_id::text as staff_profile_id
        from public.calendar_connections
       where tenant_id = ${tenantCtx.tenantId}
         and revoked_at is null and is_degraded
         ${staffClause('staff_profile_id')}
    `)) as unknown as Array<{ staff_profile_id: string }>;
    const syncPausedStaffIds = pausedRows.map((row) => row.staff_profile_id);

    return {
      appointments,
      holds,
      blocks,
      classSessions,
      attention,
      serverNowISO,
      syncConflicts,
      syncPausedStaffIds,
    };
  });
}

export interface AppointmentDrawerData {
  appointment: {
    id: string;
    staffProfileId: string;
    staffName: string | null;
    clientId: string;
    serviceId: string;
    locationId: string;
    locationName: string | null;
    classSessionId: string | null;
    serviceName: string;
    startAt: string;
    endAt: string;
    timezone: string;
    status: string;
    source: string;
    isOverride: boolean;
    overrideReason: string | null;
    priceMinor: number;
    addonsTotalMinor: number;
    durationMinutes: number;
    clientNote: string | null;
    internalNote: string | null;
    seriesId: string | null;
    createdAt: string;
  };
  client: {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    isBlocked: boolean;
  };
  attendees: Array<{
    appointmentId: string;
    clientId: string;
    status: string;
    firstName: string;
    lastName: string | null;
  }>;
  // Ancestor chain via rescheduled_from_id, oldest first, current row
  // excluded (the drawer renders `appointment` itself separately).
  chain: Array<{
    appointmentId: string;
    status: string;
    startAt: string;
  }>;
  // Additive (Phase 7 F4): the tenant's public slug, for building the
  // /b/{slug}/manage/{token}/form resend link in the drawer.
  slug: string;
  // Additive (Phase 9 M6): derived no-show fee prompt (Charge/Waive
  // banner) and the latest fee payment state (failed / payment-link
  // banners), both read-only derivations in fees.ts.
  feePrompt: { amountMinor: number | null; outcomeKind: string } | null;
  feePaymentState: {
    paymentId: string;
    kind: string;
    status: string;
    amountMinor: number;
    requiresPaymentLink: boolean;
  } | null;
}

export async function loadAppointmentDrawerData(
  deps: LoaderDeps = {},
  appointmentId: string,
): Promise<AppointmentDrawerData | null> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const ownOnly = !hasPhase6Cap(ctx, 'appointment:read:all');
    let callerProfileId: string | null = null;
    if (ownOnly) {
      callerProfileId = await callerStaffProfileId(tenantCtx);
      if (!callerProfileId) {
        return null;
      }
    }
    const rows = (await tenantCtx.db.execute(sql`
      select a.id::text as id,
             a.staff_profile_id::text as staff_profile_id,
             m.display_name as staff_name,
             a.client_id::text as client_id,
             a.service_id::text as service_id,
             a.location_id::text as location_id,
             l.name as location_name,
             a.class_session_id::text as class_session_id,
             a.service_name,
             ${phase6Iso('a.start_at', 'start_at')},
             ${phase6Iso('a.end_at', 'end_at')},
             a.timezone, a.status::text as status,
             a.source::text as source, a.is_override, a.override_reason,
             a.service_price_minor::text as price_minor_text,
             a.addons_total_minor::text as addons_total_minor_text,
             a.duration_minutes,
             a.client_note, a.internal_note,
             a.series_id::text as series_id,
             ${phase6Iso('a.created_at', 'created_at')},
             a.rescheduled_from_id::text as rescheduled_from_id,
             t.slug as tenant_slug,
             c.first_name as client_first_name,
             c.last_name as client_last_name,
             c.email::text as client_email, c.phone as client_phone,
             c.is_blocked as client_is_blocked
        from public.appointments a
        join public.clients c on c.id = a.client_id
        join public.tenants t on t.id = a.tenant_id
        left join public.staff_profiles sp on sp.id = a.staff_profile_id
        left join public.members m on m.id = sp.member_id
        left join public.locations l on l.id = a.location_id
       where a.id = ${appointmentId} and a.tenant_id = ${tenantCtx.tenantId}
         ${ownOnly ? sql`and a.staff_profile_id = ${callerProfileId}` : sql``}
       limit 1
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      staff_name: string | null;
      client_id: string;
      service_id: string;
      location_id: string;
      location_name: string | null;
      class_session_id: string | null;
      service_name: string;
      start_at: string;
      end_at: string;
      timezone: string;
      status: string;
      source: string;
      is_override: boolean;
      override_reason: string | null;
      price_minor_text: string;
      addons_total_minor_text: string;
      duration_minutes: number;
      client_note: string | null;
      internal_note: string | null;
      series_id: string | null;
      created_at: string;
      rescheduled_from_id: string | null;
      client_first_name: string;
      client_last_name: string | null;
      client_email: string | null;
      client_phone: string | null;
      tenant_slug: string;
      client_is_blocked: boolean;
    }>;
    const row = rows[0];
    if (!row) {
      return null;
    }

    let attendees: AppointmentDrawerData['attendees'] = [];
    if (row.class_session_id) {
      const attendeeRows = (await tenantCtx.db.execute(sql`
        select ca.appointment_id::text as appointment_id,
               ca.client_id::text as client_id, ca.status,
               c.first_name, c.last_name
          from public.class_attendees ca
          join public.clients c on c.id = ca.client_id
         where ca.class_session_id = ${row.class_session_id}
           and ca.tenant_id = ${tenantCtx.tenantId}
         order by ca.created_at asc, ca.id asc
      `)) as unknown as Array<{
        appointment_id: string;
        client_id: string;
        status: string;
        first_name: string;
        last_name: string | null;
      }>;
      attendees = attendeeRows.map((attendee) => ({
        appointmentId: attendee.appointment_id,
        clientId: attendee.client_id,
        status: attendee.status,
        firstName: attendee.first_name,
        lastName: attendee.last_name,
      }));
    }

    const chainReversed: AppointmentDrawerData['chain'] = [];
    const seen = new Set<string>([row.id]);
    let cursor: string | null = row.rescheduled_from_id;
    for (let hop = 0; hop < 50 && cursor && !seen.has(cursor); hop += 1) {
      seen.add(cursor);
      const hopRows = (await tenantCtx.db.execute(sql`
        select id::text as id, status::text as status,
               ${phase6Iso('start_at', 'start_at')},
               rescheduled_from_id::text as rescheduled_from_id
          from public.appointments
         where id = ${cursor} and tenant_id = ${tenantCtx.tenantId}
         limit 1
      `)) as unknown as Array<{
        id: string;
        status: string;
        start_at: string;
        rescheduled_from_id: string | null;
      }>;
      const hopRow = hopRows[0];
      if (!hopRow) break;
      chainReversed.push({
        appointmentId: hopRow.id,
        status: hopRow.status,
        startAt: hopRow.start_at,
      });
      cursor = hopRow.rescheduled_from_id;
    }

    const feePromptResult = await recordNoShowFeePrompt(
      tenantCtx,
      appointmentId,
    );
    const latestFee = await loadLatestFeePayment(tenantCtx, appointmentId);

    return {
      appointment: {
        id: row.id,
        staffProfileId: row.staff_profile_id,
        staffName: row.staff_name,
        clientId: row.client_id,
        serviceId: row.service_id,
        locationId: row.location_id,
        locationName: row.location_name,
        classSessionId: row.class_session_id,
        serviceName: row.service_name,
        startAt: row.start_at,
        endAt: row.end_at,
        timezone: row.timezone,
        status: row.status,
        source: row.source,
        isOverride: row.is_override,
        overrideReason: row.override_reason,
        priceMinor: Number(row.price_minor_text),
        addonsTotalMinor: Number(row.addons_total_minor_text),
        durationMinutes: row.duration_minutes,
        clientNote: row.client_note,
        internalNote: row.internal_note,
        seriesId: row.series_id,
        createdAt: row.created_at,
      },
      client: {
        id: row.client_id,
        firstName: row.client_first_name,
        lastName: row.client_last_name,
        email: row.client_email,
        phone: row.client_phone,
        isBlocked: row.client_is_blocked,
      },
      attendees,
      chain: chainReversed.reverse(),
      slug: row.tenant_slug,
      feePrompt: feePromptResult.prompt
        ? {
            amountMinor: feePromptResult.amountMinor,
            outcomeKind: feePromptResult.outcomeKind,
          }
        : null,
      feePaymentState: latestFee
        ? {
            paymentId: latestFee.paymentId,
            kind: latestFee.kind,
            status: latestFee.status,
            amountMinor: latestFee.amountMinor,
            requiresPaymentLink: latestFee.requiresPaymentLink,
          }
        : null,
    };
  });
}

// ---------------------------------------------------------------------
// Phase 7 additions (F2): client list/detail/CRUD/merge/notes cores.
// Same member contract as Phase 6 above: resolve → capability BEFORE
// parse → domain inside withTenant (RLS backstops, incl. the §4.2
// clients_select narrowing that scopes client:read:own callers).
// Domain BookingErrors map through phase7Failure; unknown errors
// rethrow into runAction's internal_error conversion. The composer
// search above keeps its searchClientsHandler name; the S10 list
// core is listClientsHandler (no clash).
// ---------------------------------------------------------------------

function phase7Failure(error: unknown): ActionResult<never> | null {
  if (error instanceof FormValidationError) {
    return {
      ok: false,
      code: 'validation_failed',
      message: error.message,
      fieldErrors: error.fieldErrors,
    };
  }
  if (error instanceof BookingError) {
    return {
      ok: false,
      code: PHASE6_BOOKING_CODE_MAP[error.code],
      message: error.message,
      ...(error instanceof PolicyViolationBookingError
        ? {
            newOutcome: error.newOutcome,
            details: { newOutcome: error.newOutcome },
          }
        : {}),
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  }
  if (pgSqlState(error) === '23505') {
    return {
      ok: false,
      code: 'conflict',
      message: 'This conflicts with an existing client record.',
    };
  }
  return null;
}

const phase7NullableText = (max: number) =>
  z.union([z.string().trim().max(max), z.null()]).optional();

const phase7CountryCodeInput = z
  .union([
    z
      .string()
      .trim()
      .length(2)
      .regex(/^[A-Za-z]{2}$/, 'Use a 2-letter country code')
      .transform((value) => value.toUpperCase()),
    z.null(),
  ])
  .optional();

const listClientsInput = z.object({
  query: z.string().trim().max(120).optional(),
  sort: z
    .enum(['name', '-last_visit', '-lifetime', 'created', '-created'])
    .optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export async function listClientsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof listClients>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:read:all', 'client:read:own');
    const parsed = listClientsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        listClients(tenantCtx, {
          query: parsed.data.query,
          sort: parsed.data.sort,
          cursor: parsed.data.cursor,
          limit: parsed.data.limit,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const getClientDetailInput = z.object({
  clientId: phase6Uuid,
});

export async function getClientDetailHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof getClientDetail>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:read:all', 'client:read:own');
    const parsed = getClientDetailInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        getClientDetail(tenantCtx, parsed.data.clientId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createClientInput = z.strictObject({
  firstName: z.string().trim().min(1).max(80),
  lastName: phase7NullableText(80),
  email: z.union([z.string().trim().max(254).email(), z.null()]).optional(),
  phone: phase6PhoneInput.nullable().optional(),
  countryCode: phase7CountryCodeInput,
  birthDate: phase6PlainDateInput.nullable().optional(),
  addressLine1: phase7NullableText(200),
  addressLine2: phase7NullableText(200),
  city: phase7NullableText(120),
  region: phase7NullableText(120),
  postalCode: phase7NullableText(20),
});

export async function createClientHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createClient>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = createClientInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        createClient(tenantCtx, {
          firstName: parsed.data.firstName,
          lastName: parsed.data.lastName ?? null,
          email: parsed.data.email ?? null,
          phone: parsed.data.phone ?? null,
          countryCode: parsed.data.countryCode ?? null,
          birthDate: parsed.data.birthDate ?? null,
          addressLine1: parsed.data.addressLine1 ?? null,
          addressLine2: parsed.data.addressLine2 ?? null,
          city: parsed.data.city ?? null,
          region: parsed.data.region ?? null,
          postalCode: parsed.data.postalCode ?? null,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const updateClientInput = z
  .strictObject({
    clientId: phase6Uuid,
    firstName: z.string().trim().min(1).max(80).optional(),
    lastName: phase7NullableText(80),
    email: z.union([z.string().trim().max(254).email(), z.null()]).optional(),
    phone: phase6PhoneInput.nullable().optional(),
    countryCode: phase7CountryCodeInput,
    birthDate: phase6PlainDateInput.nullable().optional(),
    addressLine1: phase7NullableText(200),
    addressLine2: phase7NullableText(200),
    city: phase7NullableText(120),
    region: phase7NullableText(120),
    postalCode: phase7NullableText(20),
  })
  .superRefine((value, zctx) => {
    const patchKeys = Object.keys(value).filter((key) => key !== 'clientId');
    if (patchKeys.length === 0) {
      zctx.addIssue({
        code: 'custom',
        message: 'Nothing to update',
      });
    }
  });

export async function updateClientHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof updateClient>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = updateClientInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        updateClient(tenantCtx, parsed.data.clientId, {
          firstName: parsed.data.firstName,
          lastName: parsed.data.lastName,
          email: parsed.data.email,
          phone: parsed.data.phone,
          countryCode: parsed.data.countryCode,
          birthDate: parsed.data.birthDate,
          addressLine1: parsed.data.addressLine1,
          addressLine2: parsed.data.addressLine2,
          city: parsed.data.city,
          region: parsed.data.region,
          postalCode: parsed.data.postalCode,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const setClientBlockedInput = z.object({
  clientId: phase6Uuid,
  blocked: z.boolean(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export async function setClientBlockedHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setClientBlocked>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = setClientBlockedInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        setClientBlocked(
          tenantCtx,
          parsed.data.clientId,
          parsed.data.blocked,
          parsed.data.reason ?? null,
        ),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const anonymiseClientInput = z.object({
  clientId: phase6Uuid,
});

export async function anonymiseClientHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof anonymiseClient>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:delete');
    const parsed = anonymiseClientInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        anonymiseClient(tenantCtx, parsed.data.clientId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const mergeClientsInput = z.object({
  keeperId: phase6Uuid,
  loserId: phase6Uuid,
  fieldChoices: z
    .partialRecord(z.enum(MERGE_FIELDS), z.string().trim().max(254))
    .optional(),
});

export async function mergeClientsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof mergeClients>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:delete');
    const parsed = mergeClientsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        mergeClients(tenantCtx, {
          keeperId: parsed.data.keeperId,
          loserId: parsed.data.loserId,
          fieldChoices: parsed.data.fieldChoices,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const addClientNoteInput = z.object({
  clientId: phase6Uuid,
  visibility: z.enum(['internal', 'client_visible']),
  body: z.string().trim().min(1).max(4000),
});

export async function addClientNoteHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof addClientNote>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = addClientNoteInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        addClientNote(tenantCtx, {
          clientId: parsed.data.clientId,
          visibility: parsed.data.visibility,
          body: parsed.data.body,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const deleteClientNoteInput = z.object({
  noteId: phase6Uuid,
});

export async function deleteClientNoteHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof deleteClientNote>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = deleteClientNoteInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        deleteClientNote(tenantCtx, parsed.data.noteId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const linkClientAccountInput = z.object({
  clientId: phase6Uuid,
  userEmail: z.string().trim().max(254).email(),
});

export async function linkClientAccountHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof linkClientAccount>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:write');
    const parsed = linkClientAccountInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    // Privileged-adjacent lookup (sanctioned executor): auth.users
    // is outside tenant RLS, so the email → userId resolution runs
    // there with the email lower-cased on both sides; the client
    // row check and the insert stay in withTenant below.
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const userRows = (await runPrivileged(async ({ db }) =>
      db.execute(sql`
        select id::text as id
          from auth.users
         where lower(email::text) = lower(${parsed.data.userEmail})
         limit 1
      `),
    )) as unknown as Array<{ id: string }>;
    const userId = userRows[0]?.id;
    if (!userId) {
      throw new NotFoundError('No user with that email');
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        linkClientAccount(tenantCtx, {
          clientId: parsed.data.clientId,
          userId,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

// --- Phase 7 client loaders (plain server reads, not actions) ---
// Mirrors the Phase 6 calendar loaders: resolve, open ONE withTenant
// tx, return the domain result (BookingError propagates to the page
// boundary). Capability gating lives on the action cores above and
// in RLS (clients_select §4.2 scoping for read:own callers).

export interface LoadClientsPageParams {
  query?: string;
  sort?: ClientListSort;
  cursor?: string;
  limit?: number;
}

export async function loadClientsPageData(
  deps: LoaderDeps = {},
  params: LoadClientsPageParams = {},
): Promise<Awaited<ReturnType<typeof listClients>>> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) =>
    listClients(tenantCtx, {
      query: params.query,
      sort: params.sort,
      cursor: params.cursor,
      limit: params.limit,
    }),
  );
}

export async function loadClientDetailData(
  deps: LoaderDeps = {},
  clientId: string,
): Promise<Awaited<ReturnType<typeof getClientDetail>>> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) =>
    getClientDetail(tenantCtx, clientId),
  );
}

// ---------------------------------------------------------------------
// Phase 7 additions (F3): intake forms cores. Same member contract —
// resolve → capability BEFORE parse → domain inside withTenant (RLS
// backstops: forms/fields are service:read/write, submissions select
// is client:read:all). Reads never return sensitive plaintext;
// revealAnswerHandler (client:read:all ONLY) is the sole decrypt path
// and writes its audit row in the same transaction (domain).
// ---------------------------------------------------------------------

const listFormsInput = z.object({}).optional();

export async function listFormsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof listForms>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:read');
    const parsed = listFormsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        listForms(tenantCtx),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const createFormInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullable().optional(),
  isRequired: z.boolean().optional(),
});

export async function createFormHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createForm>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = createFormInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        createForm(tenantCtx, {
          name: parsed.data.name,
          description: parsed.data.description ?? null,
          isRequired: parsed.data.isRequired,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const archiveFormInput = z.object({
  formId: phase6Uuid,
});

export async function archiveFormHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof archiveForm>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = archiveFormInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        archiveForm(tenantCtx, parsed.data.formId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const formFieldOptionInput = z.object({
  value: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(200),
});

const formFieldValidationInput = z
  .object({
    min: z
      .union([z.number(), z.string().trim().max(32)])
      .nullable()
      .optional(),
    max: z
      .union([z.number(), z.string().trim().max(32)])
      .nullable()
      .optional(),
    pattern: z.string().trim().max(500).nullable().optional(),
    maxLength: z.number().int().min(1).max(10000).nullable().optional(),
  })
  .nullable()
  .optional();

const formFieldInput = z.object({
  id: phase6Uuid.optional(),
  type: z.enum(FORM_FIELD_TYPES),
  label: z.string().trim().min(1).max(200),
  helpText: z.string().trim().max(500).nullable().optional(),
  placeholder: z.string().trim().max(200).nullable().optional(),
  isRequired: z.boolean().optional(),
  isSensitive: z.boolean().optional(),
  options: z.array(formFieldOptionInput).max(100).nullable().optional(),
  validation: formFieldValidationInput,
  position: z.number().int().min(0).max(10000).optional(),
});

const saveFormFieldsInput = z.object({
  formId: phase6Uuid,
  fields: z.array(formFieldInput).max(100),
});

export async function saveFormFieldsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof saveFormFields>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = saveFormFieldsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const fields: FormFieldInput[] = parsed.data.fields.map((field) => ({
      id: field.id,
      type: field.type,
      label: field.label,
      helpText: field.helpText ?? null,
      placeholder: field.placeholder ?? null,
      isRequired: field.isRequired ?? false,
      isSensitive: field.isSensitive ?? false,
      options: field.options ?? null,
      validation: field.validation
        ? {
            min: field.validation.min ?? null,
            max: field.validation.max ?? null,
            pattern: field.validation.pattern ?? null,
            maxLength: field.validation.maxLength ?? null,
          }
        : null,
      position: field.position,
    }));
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        saveFormFields(tenantCtx, parsed.data.formId, fields),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const attachIntakeFormInput = z.object({
  serviceId: phase6Uuid,
  formId: phase6Uuid.nullable(),
});

export async function attachIntakeFormHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof attachIntakeForm>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:write');
    const parsed = attachIntakeFormInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        attachIntakeForm(tenantCtx, {
          serviceId: parsed.data.serviceId,
          formId: parsed.data.formId,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const getFormWithFieldsInput = z.object({
  formId: phase6Uuid,
});

export async function getFormWithFieldsHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof getFormWithFields>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'service:read');
    const parsed = getFormWithFieldsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
        getFormWithFields(tenantCtx, parsed.data.formId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const getAppointmentSubmissionInput = z.object({
  appointmentId: phase6Uuid,
});

export async function getAppointmentSubmissionHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof getAppointmentSubmission>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:read:all', 'client:read:own');
    const parsed = getAppointmentSubmissionInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          await assertAppointmentOwnOrAll(
            deps,
            ctx,
            tenantCtx,
            parsed.data.appointmentId,
            'client:read:all',
            'client:read:own',
          );
          return getAppointmentSubmission(tenantCtx, parsed.data.appointmentId);
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const revealAnswerInput = z.object({
  submissionId: phase6Uuid,
  fieldId: phase6Uuid,
});

export async function revealAnswerHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof revealSubmissionAnswer>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'client:read:all');
    const parsed = revealAnswerInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          const actorMemberId = tenantCtx.memberId;
          if (!actorMemberId) {
            throw new UnauthenticatedError();
          }
          return revealSubmissionAnswer(tenantCtx, {
            submissionId: parsed.data.submissionId,
            fieldId: parsed.data.fieldId,
            actorMemberId,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const issueManageTokenInput = z.object({
  appointmentId: phase6Uuid,
});

// Drawer resend (F4): a fresh manage token for the public form link.
// The own/all authorisation peek runs under withTenant, but the token
// INSERT cannot: 0028 grants authenticated nothing on
// appointment_manage_tokens (privileged-only table). Issuance therefore
// runs on the privileged executor with the tenant pinned in SQL by
// issueManageToken itself (deviation from a pure withTenant issuance,
// recorded in the F3 report) — the same sanctioned-executor pattern as
// linkClientAccountHandler's user lookup above, in reverse.
export async function issueManageTokenHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof issueManageToken>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = issueManageTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const input = tenantInput(ctx);
    await (deps.runWithTenant ?? withTenant)(input, async (tenantCtx) => {
      await assertAppointmentOwnOrAll(
        deps,
        ctx,
        tenantCtx,
        parsed.data.appointmentId,
        'appointment:write:all',
        'appointment:write:own',
      );
    });
    try {
      const runPrivileged = deps.runPrivileged ?? withPrivileged;
      const issued = await runPrivileged(async ({ db }) =>
        issueManageToken(
          { tenantId: input.tenantId, db },
          parsed.data.appointmentId,
        ),
      );
      return { ok: true, data: issued };
    } catch (error) {
      const failure = phase7Failure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

// --- Phase 7 forms loader (plain server read, not an action) ---

export async function loadFormsPageData(
  deps: LoaderDeps = {},
): Promise<Awaited<ReturnType<typeof listForms>>> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) =>
    listForms(tenantCtx),
  );
}

// ---------------------------------------------------------------------
// Phase 8 additions: notifications settings cores (07 §5). Same member
// contract — resolve → capability BEFORE parse → domain inside
// withTenant (templates RLS: settings:read/write; deliveries are
// append-only for members per 0035 A1, so the test-send writes its row
// through the privileged executor). Default-template seeding on the
// read paths runs privileged: a settings:read-only caller (readonly
// role) must be able to list templates before any settings:write
// holder has visited the page, and the rows it inserts are inert
// defaults pinned to the caller's tenant.
// ---------------------------------------------------------------------

export interface NotificationActionDeps {
  resolveContext?: ResolveContextFn;
  runWithTenant?: RunWithTenantFn;
  runPrivileged?: RunPrivilegedFn;
  emailPort?: EmailPort;
}

const notificationsEmptyInput = z.object({}).optional();

async function ensureDefaultsPrivileged(
  deps: NotificationActionDeps,
  tenantId: string,
): Promise<void> {
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  await runPrivileged(async ({ db }) =>
    ensureDefaultTemplates({ tenantId, db }),
  );
}

export async function listTemplatesHandler(
  deps: NotificationActionDeps,
  raw: unknown,
): Promise<ActionResult<NotificationTemplate[]>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:read');
    const parsed = notificationsEmptyInput.safeParse(raw ?? {});
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const input = tenantInput(ctx);
    await ensureDefaultsPrivileged(deps, input.tenantId);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const templates = await runWithTenant(input, async (tenantCtx) =>
      listTemplates(tenantCtx),
    );
    return { ok: true, data: templates };
  });
}

const updateTemplateInput = z
  .strictObject({
    templateId: phase6Uuid,
    patch: z.strictObject({
      subject: z.string().trim().min(1).max(200).nullable().optional(),
      bodyHtml: z.string().max(20000).nullable().optional(),
      bodyText: z.string().max(5000).nullable().optional(),
      sendOffsetMinutes: z
        .number()
        .int()
        .min(-43200)
        .max(43200)
        .nullable()
        .optional(),
      respectQuietHours: z.boolean().optional(),
      minLeadMinutes: z.number().int().min(0).max(10080).optional(),
      isEnabled: z.boolean().optional(),
    }),
  })
  .refine((value) => Object.keys(value.patch).length > 0, {
    message: 'No changes to save',
    path: ['patch'],
  });

export async function updateTemplateHandler(
  deps: NotificationActionDeps,
  raw: unknown,
): Promise<ActionResult<NotificationTemplate>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = updateTemplateInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      updateTemplate(tenantCtx, {
        templateId: parsed.data.templateId,
        patch: parsed.data.patch,
      }),
    );
    return { ok: true, data: result };
  });
}

const setSmsEnabledInput = z.strictObject({
  enabled: z.boolean(),
});

export async function setSmsEnabledHandler(
  deps: NotificationActionDeps,
  raw: unknown,
): Promise<ActionResult<{ smsEnabled: boolean }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = setSmsEnabledInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), async (tenantCtx) =>
      setTenantSmsEnabled(tenantCtx, parsed.data.enabled),
    );
    return { ok: true, data: result };
  });
}

export interface SendTestNotificationResult {
  deliveryId: string;
  providerId: string | null;
  status: 'sent' | 'bounced';
}

// Test send: the booking-confirmed email template rendered with the
// actor's own name, delivered to the actor's auth email (privileged
// lookup, the linkClientAccount precedent — auth.users sits outside
// tenant RLS). The delivery row is inserted privileged with its final
// status in one write: member grants on notification_deliveries are
// select+insert only (0035 A1), so a queued→sent update cannot run
// under withTenant.
export async function sendTestNotificationHandler(
  deps: NotificationActionDeps,
  raw: unknown,
): Promise<ActionResult<SendTestNotificationResult>> {
  return runAction<SendTestNotificationResult>(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = notificationsEmptyInput.safeParse(raw ?? {});
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (!ctx.userId) {
      throw new UnauthenticatedError();
    }
    const input = tenantInput(ctx);
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const userRows = (await runPrivileged(async ({ db }) =>
      db.execute(sql`
        select email::text as email
          from auth.users
         where id = ${ctx.userId}
         limit 1
      `),
    )) as unknown as Array<{ email: string | null }>;
    const toAddress = userRows[0]?.email;
    if (!toAddress) {
      throw new NotFoundError('No email address on your account');
    }

    const runWithTenant = deps.runWithTenant ?? withTenant;
    const page = await runWithTenant(input, async (tenantCtx) => {
      const templates = await listTemplates(tenantCtx);
      const tenant = await getTenantNotificationSettings(tenantCtx);
      const memberRows = (await tenantCtx.db.execute(sql`
        select display_name
          from public.members
         where id = ${ctx.memberId} and tenant_id = ${input.tenantId}
         limit 1
      `)) as unknown as Array<{ display_name: string }>;
      return {
        template: templates.find(
          (template) =>
            template.event === 'booking_confirmed' &&
            template.channel === 'email',
        ),
        tenant,
        displayName: memberRows[0]?.display_name ?? '',
      };
    });
    if (!page.template) {
      throw new Error('sendTestNotification: confirmation template missing');
    }
    const template = page.template;
    const firstName = page.displayName.trim().split(/\s+/)[0] || 'there';
    const rendered = renderTemplate(template, {
      'client.first_name': firstName,
      'business.name': page.tenant.name,
    });
    const port = deps.emailPort ?? createEmailPort();
    const dedupeKey = `test:${ctx.userId}:${randomUUID()}`;
    const insertDelivery = async (
      status: 'sent' | 'bounced',
      providerMessageId: string | null,
    ): Promise<string> => {
      const rows = (await runPrivileged(async ({ db }) =>
        db.execute(sql`
          insert into public.notification_deliveries (
            tenant_id, template_id, template_version, channel, to_address,
            status, provider, provider_message_id, dedupe_key,
            error, attempts, sent_at
          )
          values (
            ${input.tenantId}, ${template.id}, ${template.version},
            'email', ${toAddress}, ${status}, ${port.provider},
            ${providerMessageId}, ${dedupeKey},
            ${status === 'bounced' ? 'Hard bounce reported by provider' : null},
            1, ${status === 'sent' ? sql`now()` : null}
          )
          returning id::text as id
        `),
      )) as unknown as Array<{ id: string }>;
      const id = rows[0]?.id;
      if (!id) {
        throw new Error(
          'sendTestNotification: delivery insert returned no row',
        );
      }
      return id;
    };

    try {
      const sent = await port.send({
        to: toAddress,
        fromName: page.tenant.name,
        fromAddress: `bookings@${page.tenant.slug}.bookwise.app`,
        subject: rendered.subject,
        html: rendered.bodyHtml,
        text: rendered.bodyText,
      });
      const deliveryId = await insertDelivery('sent', sent.providerId);
      return {
        ok: true,
        data: { deliveryId, providerId: sent.providerId, status: 'sent' },
      };
    } catch (error) {
      if (error instanceof BounceError) {
        const deliveryId = await insertDelivery('bounced', null);
        return {
          ok: true,
          data: { deliveryId, providerId: null, status: 'bounced' },
        };
      }
      return {
        ok: false,
        code: 'provider_unavailable',
        message: 'Test email could not be sent',
      };
    }
  });
}

// --- Phase 8 notifications loader (plain server read, not an action) ---

export interface NotificationsPageData {
  templates: NotificationTemplate[];
  tenant: TenantNotificationSettings;
  deliveries: NotificationDeliveryLogRow[];
}

export async function loadNotificationsData(
  deps: LoaderDeps = {},
): Promise<NotificationsPageData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  requireCapability(ctx, 'settings:read');
  const input = tenantInput(ctx);
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  await runPrivileged(async ({ db }) =>
    ensureDefaultTemplates({ tenantId: input.tenantId, db }),
  );
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(input, async (tenantCtx) => {
    const templates = await listTemplates(tenantCtx);
    const tenant = await getTenantNotificationSettings(tenantCtx);
    const deliveries = await listDeliveries(tenantCtx, 50);
    return { templates, tenant, deliveries };
  });
}

// ---------------------------------------------------------------------
// Phase 8 calendar-sync member cores (P5). Connect itself is the
// OAuth route pair under /api/integrations/calendar; these cores
// cover disconnect + conflict resolution + suppression. They run on
// the tenant-pinned privileged executor (calendar_connections RLS is
// availability:write:all, so staff-own paths cannot ride withTenant
// — same pinned exception as updateProfileHandler): capability and
// own-or-all are asserted in the handler before any domain call.

const disconnectCalendarInput = z.strictObject({
  connectionId: phase6Uuid,
});
const resolveSyncConflictInput = z.strictObject({
  conflictId: phase6Uuid,
  resolution: z.enum(['keep_both', 'ignored']),
});
const setBlockSuppressedInput = z.strictObject({
  blockId: phase6Uuid,
  suppressed: z.boolean(),
});

function privilegedTenantCtx(
  ctx: SessionContext,
  db: TenantContext['db'],
): TenantContext {
  return {
    tenantId: ctx.tenantId as string,
    memberId: ctx.memberId,
    role: ctx.role,
    actorType: 'member',
    userId: ctx.userId,
    db,
  };
}

export async function disconnectCalendarHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof disconnectCalendar>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = disconnectCalendarInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    tenantInput(ctx);
    const tenantId = ctx.tenantId as string;
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const result = await runPrivileged(async ({ db }) => {
      const tenantCtx = privilegedTenantCtx(ctx, db);
      const rows = (await db.execute(sql`
        select staff_profile_id::text as staff_profile_id,
               provider::text as provider
          from public.calendar_connections
         where id = ${parsed.data.connectionId} and tenant_id = ${tenantId}
         limit 1
      `)) as unknown as Array<{ staff_profile_id: string; provider: string }>;
      if (!rows[0]) {
        throw new NotFoundError(
          'Calendar connection not found in this workspace.',
        );
      }
      await assertOwnOrAllInTx(ctx, tenantCtx, rows[0].staff_profile_id);
      let port;
      try {
        port = createCalendarPort(rows[0].provider as CalendarProvider);
      } catch {
        port = undefined;
      }
      return disconnectCalendar(
        { tenantId, db },
        parsed.data.connectionId,
        port,
      );
    });
    return { ok: true, data: result };
  });
}

export async function resolveSyncConflictHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof resolveSyncConflict>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = resolveSyncConflictInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    tenantInput(ctx);
    const tenantId = ctx.tenantId as string;
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const result = await runPrivileged(async ({ db }) => {
      const tenantCtx = privilegedTenantCtx(ctx, db);
      const rows = (await db.execute(sql`
        select a.id::text as appointment_id
          from public.sync_conflicts sc
          join public.appointments a
            on a.id = sc.appointment_id and a.tenant_id = sc.tenant_id
         where sc.id = ${parsed.data.conflictId} and sc.tenant_id = ${tenantId}
         limit 1
      `)) as unknown as Array<{ appointment_id: string }>;
      if (!rows[0]) {
        throw new NotFoundError('Sync conflict not found in this workspace.');
      }
      await assertAppointmentOwnOrAll(
        deps,
        ctx,
        tenantCtx,
        rows[0].appointment_id,
        'appointment:write:all',
        'appointment:write:own',
      );
      return resolveSyncConflict({ tenantId, db }, parsed.data);
    });
    return { ok: true, data: result };
  });
}

export async function setBlockSuppressedHandler(
  deps: TeamActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setBlockSuppressed>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'availability:write:all', 'availability:write:own');
    const parsed = setBlockSuppressedInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    tenantInput(ctx);
    const tenantId = ctx.tenantId as string;
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const result = await runPrivileged(async ({ db }) => {
      const tenantCtx = privilegedTenantCtx(ctx, db);
      const rows = (await db.execute(sql`
        select staff_profile_id::text as staff_profile_id
          from public.external_busy_blocks
         where id = ${parsed.data.blockId} and tenant_id = ${tenantId}
         limit 1
      `)) as unknown as Array<{ staff_profile_id: string }>;
      if (!rows[0]) {
        throw new NotFoundError(
          'External busy block not found in this workspace.',
        );
      }
      await assertOwnOrAllInTx(ctx, tenantCtx, rows[0].staff_profile_id);
      return setBlockSuppressed({ tenantId, db }, parsed.data);
    });
    return { ok: true, data: result };
  });
}

// --- Phase 8 integrations loader (plain server read, not an action) ---

export interface IntegrationStaffRow {
  id: string;
  name: string;
  isOwn: boolean;
}

export interface IntegrationConnectionRow {
  id: string;
  staffProfileId: string;
  provider: string;
  externalCalendarId: string;
  accountEmail: string | null;
  direction: string;
  lastSyncedAt: string | null;
  isDegraded: boolean;
  connectedAt: string;
}

export interface IntegrationsPageData {
  staff: IntegrationStaffRow[];
  connections: IntegrationConnectionRow[];
}

export async function loadIntegrationsData(
  deps: LoaderDeps = {},
): Promise<IntegrationsPageData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  requireCapability(ctx, 'availability:write:all', 'availability:write:own');
  tenantInput(ctx);
  const tenantId = ctx.tenantId as string;
  const writeAll = hasPhase6Cap(ctx, 'availability:write:all');
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  return runPrivileged(async ({ db }) => {
    const profileRows = (await db.execute(sql`
      select id::text as id
        from public.staff_profiles
       where tenant_id = ${tenantId} and member_id = ${ctx.memberId}
       limit 1
    `)) as unknown as Array<{ id: string }>;
    const callerProfileId = profileRows[0]?.id ?? null;

    const staffRows = (await db.execute(sql`
      select sp.id::text as id, m.display_name as name
        from public.staff_profiles sp
        join public.members m on m.id = sp.member_id and m.tenant_id = sp.tenant_id
       where sp.tenant_id = ${tenantId}
       order by sp.position asc, sp.id asc
    `)) as unknown as Array<{ id: string; name: string }>;
    const staff: IntegrationStaffRow[] = staffRows
      .filter((row) => writeAll || row.id === callerProfileId)
      .map((row) => ({
        id: row.id,
        name: row.name,
        isOwn: row.id === callerProfileId,
      }));

    const connectionRows = (await db.execute(sql`
      select c.id::text as id,
             c.staff_profile_id::text as staff_profile_id,
             c.provider::text as provider,
             c.external_calendar_id,
             c.external_account_email::text as account_email,
             c.direction::text as direction,
             ${phase6Iso('c.last_synced_at', 'last_synced_at')},
             c.is_degraded,
             ${phase6Iso('c.connected_at', 'connected_at')}
        from public.calendar_connections c
       where c.tenant_id = ${tenantId} and c.revoked_at is null
         ${writeAll ? sql`` : sql`and c.staff_profile_id = ${callerProfileId}`}
       order by c.connected_at asc, c.id asc
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      provider: string;
      external_calendar_id: string;
      account_email: string | null;
      direction: string;
      last_synced_at: string | null;
      is_degraded: boolean;
      connected_at: string;
    }>;
    const connections: IntegrationConnectionRow[] = connectionRows.map(
      (row) => ({
        id: row.id,
        staffProfileId: row.staff_profile_id,
        provider: row.provider,
        externalCalendarId: row.external_calendar_id,
        accountEmail: row.account_email,
        direction: row.direction,
        lastSyncedAt: row.last_synced_at,
        isDegraded: row.is_degraded,
        connectedAt: row.connected_at,
      }),
    );
    return { staff, connections };
  });
}

// ---------------------------------------------------------------------
// Phase 9 payments (M3): Stripe Connect onboarding + state. Both
// cores gate on settings:payments (owner-only in the capability
// matrix — the single payments cap covers read and write; managers
// hold settings:read/write but NOT settings:payments, so the whole
// Connect surface is owner-only, matching the settings nav item).
// The Stripe port is deps-injectable (default: env factory — real
// client, or the fake only under STRIPE_FAKE=1); account creation is
// an external API call from the core, the tenant-row writes ride the
// caller's withTenant transaction (tenants UPDATE needs
// settings:write, which every settings:payments holder also has).
// Return/refresh URLs are server-derived from APP_URL, never taken
// from the client.

export interface PaymentsActionDeps extends TeamActionDeps {
  stripePort?: StripePort;
}

const startConnectInput = z.strictObject({});

export async function startConnectOnboardingHandler(
  deps: PaymentsActionDeps = {},
  raw?: unknown,
): Promise<ActionResult<{ url: string; accountId: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:payments');
    const parsed = startConnectInput.safeParse(raw ?? {});
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const stripe = deps.stripePort ?? createStripePort();
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        startConnectOnboarding(
          tenantCtx,
          {
            returnUrl: `${appUrl}/app/settings/payments?return=1`,
            refreshUrl: `${appUrl}/app/settings/payments?refresh=1`,
          },
          stripe,
        ),
      );
      return { ok: true, data: result };
    } catch (error) {
      if (error instanceof ProviderUnavailableError) {
        return {
          ok: false,
          code: 'provider_unavailable',
          message: 'Payments are not available right now',
        };
      }
      throw error;
    }
  });
}

export async function getConnectStateHandler(
  deps: PaymentsActionDeps = {},
  raw?: unknown,
): Promise<ActionResult<ConnectState>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:payments');
    const parsed = startConnectInput.safeParse(raw ?? {});
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const stripe = deps.stripePort ?? createStripePort();
    const runWithTenant = deps.runWithTenant ?? withTenant;
    const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
      getConnectState(tenantCtx, stripe),
    );
    return { ok: true, data: result };
  });
}

// ---------------------------------------------------------------------
// Phase 9 additions (M5): checkout (visits/lines/finalise/refunds).
// Same core contract: resolve → capability BEFORE parse → domain
// inside withTenant (RLS backstops: visits/lines/payments/invoices
// sale:read:all/sale:write:all, refunds sale:refund). Domain errors
// map through salesFailure: BookingError codes mirror the Phase 6
// table, VisitTotalMismatch is the 409-shaped conflict carrying
// serverTotals in details (money-10/P11), provider failures are
// provider_unavailable with nothing written by the domain call.
// ---------------------------------------------------------------------

const salesUuid = z.uuid();
const salesMinorInput = z.number().int().min(0).max(1_000_000_000_000);

function salesFailure(error: unknown): ActionResult<never> | null {
  if (error instanceof VisitTotalMismatchError) {
    return {
      ok: false,
      code: 'conflict',
      message: error.message,
      details: { serverTotals: error.serverTotals },
    };
  }
  if (error instanceof ProviderUnavailableError) {
    return {
      ok: false,
      code: 'provider_unavailable',
      message: 'Payments are not available right now',
    };
  }
  if (error instanceof BookingError) {
    return {
      ok: false,
      code: PHASE6_BOOKING_CODE_MAP[error.code],
      message: error.message,
    };
  }
  return null;
}

const openVisitInput = z.object({ appointmentId: salesUuid });

export async function openVisitForAppointmentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof openVisitForAppointment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = openVisitInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        openVisitForAppointment(tenantCtx, parsed.data.appointmentId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const visitIdInput = z.object({ visitId: salesUuid });

export async function getVisitHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof getVisitTotals>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:read:all', 'sale:read:own');
    const parsed = visitIdInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        getVisitTotals(tenantCtx, parsed.data.visitId),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const visitLineInput = z.strictObject({
  kind: z.string().trim().min(1).max(32),
  label: z.string().trim().min(1).max(200),
  amountMinor: salesMinorInput,
  taxRateBps: z.number().int().min(0).max(10000).nullable().optional(),
});

const addVisitLineInput = z.object({
  visitId: salesUuid,
  line: visitLineInput,
});

export async function addVisitLineHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof addVisitLine>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = addVisitLineInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const line: VisitLineInput = {
      kind: parsed.data.line.kind,
      label: parsed.data.line.label,
      amountMinor: parsed.data.line.amountMinor,
      taxRateBps: parsed.data.line.taxRateBps ?? null,
    };
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        addVisitLine(tenantCtx, parsed.data.visitId, line),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const removeVisitLineInput = z.object({
  visitId: salesUuid,
  lineId: salesUuid,
});

export async function removeVisitLineHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = removeVisitLineInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        removeVisitLine(tenantCtx, parsed.data.visitId, parsed.data.lineId),
      );
      return { ok: true, data: null };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const percentDiscountInput = z.strictObject({
  kind: z.literal('percent'),
  bps: z.number().int().min(0).max(10000),
});
const fixedDiscountInput = z.strictObject({
  kind: z.literal('fixed'),
  amountMinor: salesMinorInput,
});
const moneyDiscountInput = z.discriminatedUnion('kind', [
  percentDiscountInput,
  fixedDiscountInput,
]);

const setVisitDiscountInput = z.object({
  visitId: salesUuid,
  discount: z
    .discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('code'),
        code: z.string().trim().min(1).max(64),
      }),
      z.strictObject({
        kind: z.literal('manual'),
        discount: moneyDiscountInput,
      }),
    ])
    .nullable(),
});

export async function setVisitDiscountHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof setVisitDiscount>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = setVisitDiscountInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    // Manual discounts are a manager move (UI hides the control from
    // other roles; the cap is enforced here, before the domain call).
    if (parsed.data.discount?.kind === 'manual') {
      requireCapability(ctx, 'sale:write:all');
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        setVisitDiscount(tenantCtx, parsed.data.visitId, parsed.data.discount),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const setVisitTipInput = z.object({
  visitId: salesUuid,
  tip: moneyDiscountInput.nullable(),
});

export async function setVisitTipHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<null>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = setVisitTipInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        setVisitTip(tenantCtx, parsed.data.visitId, parsed.data.tip),
      );
      return { ok: true, data: null };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const prepareVisitCardPaymentInput = z.object({
  visitId: salesUuid,
  amountMinor: z.number().int().positive().max(1_000_000_000_000),
  paymentMethodId: z.string().trim().max(512).nullable().optional(),
  customerId: z.string().trim().max(512).nullable().optional(),
});

export async function prepareVisitCardPaymentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof prepareVisitCardPayment>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = prepareVisitCardPaymentInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const stripe = deps.stripePort ?? createStripePort();
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        prepareVisitCardPayment(tenantCtx, {
          visitId: parsed.data.visitId,
          amountMinor: parsed.data.amountMinor,
          stripe,
          paymentMethodId: parsed.data.paymentMethodId ?? null,
          customerId: parsed.data.customerId ?? null,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const finalisePaymentInput = z.strictObject({
  method: z.enum(['card', 'cash', 'other']),
  amountMinor: z.number().int().positive().max(1_000_000_000_000),
  providerPaymentIntentId: z.string().trim().max(512).nullable().optional(),
  reference: z.string().trim().max(500).nullable().optional(),
});

const finaliseVisitInput = z.object({
  visitId: salesUuid,
  clientTotalMinor: z.number().int().min(0).max(1_000_000_000_000),
  payments: z.array(finalisePaymentInput).max(20),
});

export async function finaliseVisitHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof finaliseVisit>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = finaliseVisitInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const stripe = deps.stripePort ?? createStripePort();
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        finaliseVisit(tenantCtx, {
          visitId: parsed.data.visitId,
          clientTotalMinor: parsed.data.clientTotalMinor,
          payments: parsed.data.payments.map((payment) => ({
            method: payment.method,
            amountMinor: payment.amountMinor,
            providerPaymentIntentId: payment.providerPaymentIntentId ?? null,
            reference: payment.reference ?? null,
          })),
          stripe,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const refundPaymentInput = z.object({
  paymentId: salesUuid,
  amountMinor: z.number().int().positive().max(1_000_000_000_000),
  reason: z.string().trim().max(500).nullable().optional(),
});

export async function refundPaymentHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<RefundResult>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:refund');
    const parsed = refundPaymentInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const stripe = deps.stripePort ?? createStripePort();
    const runWithTenant = deps.runWithTenant ?? withTenant;
    let refundResult: RefundResult | null = null;
    let providerFailed = false;
    try {
      await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
        try {
          refundResult = await refundPayment(tenantCtx, {
            paymentId: parsed.data.paymentId,
            amountMinor: parsed.data.amountMinor,
            reason: parsed.data.reason ?? null,
            stripe,
          });
        } catch (error) {
          // Caught INSIDE the transaction: the domain's 'failed' refund
          // row commits with it (the expiry-mark pattern in M4).
          if (error instanceof ProviderUnavailableError) {
            providerFailed = true;
            return;
          }
          throw error;
        }
      });
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
    if (providerFailed) {
      return {
        ok: false,
        code: 'provider_unavailable',
        message: 'Payments are not available right now',
      };
    }
    if (!refundResult) throw new Error('refundPaymentHandler: no result');
    return { ok: true, data: refundResult };
  });
}

const openWalkInVisitInput = z.object({
  clientId: salesUuid,
  locationId: salesUuid.nullable().optional(),
  lines: z.array(visitLineInput).max(50),
});

export async function openWalkInVisitHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof openWalkInVisit>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:write:all', 'sale:write:own');
    const parsed = openWalkInVisitInput.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);
    const lines: VisitLineInput[] = parsed.data.lines.map((line) => ({
      kind: line.kind,
      label: line.label,
      amountMinor: line.amountMinor,
      taxRateBps: line.taxRateBps ?? null,
    }));
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        openWalkInVisit(tenantCtx, {
          clientId: parsed.data.clientId,
          locationId: parsed.data.locationId ?? null,
          lines,
        }),
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

export interface SalesVisitListRow {
  visitId: string;
  clientName: string;
  status: string;
  totalMinor: number;
  currency: string;
  invoiceNumber: string | null;
  atISO: string;
}

async function listSalesVisitsInTx(
  tenantCtx: TenantContext,
): Promise<SalesVisitListRow[]> {
  const rows = (await tenantCtx.db.execute(sql`
    select v.id::text as id, c.first_name as first_name, c.last_name as last_name,
           v.status::text as status, v.total_minor::text as total_text,
           v.currency::text as currency, i.invoice_number as invoice_number,
           ${phase6Iso('coalesce(v.finalised_at, v.created_at)', 'at_iso')}
      from public.visits v
      join public.clients c on c.id = v.client_id and c.tenant_id = v.tenant_id
      left join public.invoices i on i.visit_id = v.id and i.tenant_id = v.tenant_id
     where v.tenant_id = ${tenantCtx.tenantId}
     order by v.created_at desc, v.id desc
     limit 50
  `)) as unknown as Array<{
    id: string;
    first_name: string;
    last_name: string | null;
    status: string;
    total_text: string;
    currency: string;
    invoice_number: string | null;
    at_iso: string;
  }>;
  return rows.map((row) => ({
    visitId: row.id,
    clientName: `${row.first_name}${row.last_name ? ` ${row.last_name}` : ''}`,
    status: row.status,
    totalMinor: Number(row.total_text),
    currency: row.currency.trim(),
    invoiceNumber: row.invoice_number,
    atISO: row.at_iso,
  }));
}

export async function listSalesVisitsHandler(
  deps: PaymentsActionDeps = {},
  raw?: unknown,
): Promise<ActionResult<{ visits: SalesVisitListRow[] }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:read:all', 'sale:read:own');
    const parsed = z.strictObject({}).safeParse(raw ?? {});
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const visits = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        listSalesVisitsInTx(tenantCtx),
      );
      return { ok: true, data: { visits } };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

const shiftReportInput = z.object({
  dateISO: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
    .optional(),
  locationId: salesUuid.nullable().optional(),
});

export async function shiftReportHandler(
  deps: PaymentsActionDeps = {},
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof getShiftReport>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'sale:read:all', 'sale:read:own');
    const parsed = shiftReportInput.safeParse(raw ?? {});
    if (!parsed.success) return validationFailure(parsed.error);
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const result = await runWithTenant(
        tenantInput(ctx),
        async (tenantCtx) => {
          let dateISO = parsed.data.dateISO;
          if (!dateISO) {
            const rows = (await tenantCtx.db.execute(sql`
            select to_char(now() at time zone t.timezone, 'YYYY-MM-DD') as today
              from public.tenants t where t.id = ${tenantCtx.tenantId} limit 1
          `)) as unknown as Array<{ today: string }>;
            dateISO = rows[0]?.today ?? '';
          }
          return getShiftReport(tenantCtx, {
            dateISO,
            locationId: parsed.data.locationId ?? null,
          });
        },
      );
      return { ok: true, data: result };
    } catch (error) {
      const failure = salesFailure(error);
      if (failure) return failure;
      throw error;
    }
  });
}

// --- Phase 9 sales page loaders (plain server reads, not actions) ---

export interface CheckoutPageData {
  visit: {
    id: string;
    status: string;
    clientId: string;
    clientName: string;
    appointmentId: string | null;
    currency: string;
  };
  totals: Awaited<ReturnType<typeof getVisitTotals>>;
  taxRates: Array<{
    id: string;
    name: string;
    rateBps: number;
    isInclusive: boolean;
    isDefault: boolean;
  }>;
  discountCodes: Array<{ id: string; code: string; kind: string }>;
  savedMethods: Array<{
    id: string;
    providerPaymentMethodId: string;
    providerCustomerId: string;
    brand: string | null;
    last4: string | null;
    expMonth: number | null;
    expYear: number | null;
    isDefault: boolean;
  }>;
  hasOutstandingForm: boolean;
  canManualDiscount: boolean;
  // Additive (M5 preview parity): the visit's stored discount/tip
  // snapshot terms, so the client preview recomputes exactly what
  // the server will (percent codes stay percent, services-only stays
  // services-only) until the next mutation.
  discountSnapshot: {
    kind: 'code' | 'manual';
    appliesTo?: string;
    discount: DiscountInput;
  } | null;
  tipSnapshot: TipInput | null;
}

// visits.note hosts the M5 discount/tip snapshot JSON (see
// lib/domain/payments/visits.ts). Loader-side parse for preview
// parity; the domain parser stays authoritative for writes.
function parseVisitSnapshotForLoader(note: string | null): {
  discount: CheckoutPageData['discountSnapshot'];
  tip: TipInput | null;
} {
  if (!note) return { discount: null, tip: null };
  try {
    const parsed = JSON.parse(note) as {
      v?: number;
      discount?: {
        kind?: string;
        appliesTo?: string;
        discount?: DiscountInput;
      } | null;
      tip?: TipInput | null;
    };
    if (parsed.v !== 1 || !parsed.discount?.discount) {
      return { discount: null, tip: parsed.tip ?? null };
    }
    return {
      discount: {
        kind: parsed.discount.kind === 'code' ? 'code' : 'manual',
        appliesTo: parsed.discount.appliesTo,
        discount: parsed.discount.discount,
      },
      tip: parsed.tip ?? null,
    };
  } catch {
    return { discount: null, tip: null };
  }
}

export async function loadCheckoutData(
  deps: LoaderDeps = {},
  visitId: string,
): Promise<CheckoutPageData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    const visitRows = (await tenantCtx.db.execute(sql`
      select v.id::text as id, v.status::text as status,
             v.client_id::text as client_id,
             v.appointment_id::text as appointment_id,
             v.currency::text as currency, v.note as note,
             c.first_name as first_name, c.last_name as last_name
        from public.visits v
        join public.clients c on c.id = v.client_id and c.tenant_id = v.tenant_id
       where v.id = ${visitId} and v.tenant_id = ${tenantCtx.tenantId}
       limit 1
    `)) as unknown as Array<{
      id: string;
      status: string;
      client_id: string;
      appointment_id: string | null;
      currency: string;
      note: string | null;
      first_name: string;
      last_name: string | null;
    }>;
    const visitRow = visitRows[0];
    if (!visitRow)
      throw new NotFoundError('Visit not found in this workspace.');

    const totals = await getVisitTotals(tenantCtx, visitId);

    const taxRawRows = (await tenantCtx.db.execute(sql`
      select id::text as id, name, rate_bps, is_inclusive, is_default
        from public.tax_rates
       where tenant_id = ${tenantCtx.tenantId} and archived_at is null
       order by is_default desc, name asc
    `)) as unknown as Array<{
      id: string;
      name: string;
      rate_bps: number;
      is_inclusive: boolean;
      is_default: boolean;
    }>;
    const taxRows: CheckoutPageData['taxRates'] = taxRawRows.map((row) => ({
      id: row.id,
      name: row.name,
      rateBps: row.rate_bps,
      isInclusive: row.is_inclusive,
      isDefault: row.is_default,
    }));
    const codeRows = (await tenantCtx.db.execute(sql`
      select id::text as id, code::text as code, kind::text as kind
        from public.discount_codes
       where tenant_id = ${tenantCtx.tenantId} and is_active
         and (valid_from is null or valid_from <= now())
         and (valid_until is null or valid_until > now())
       order by code asc
       limit 100
    `)) as unknown as CheckoutPageData['discountCodes'];
    const savedRawRows = (await tenantCtx.db.execute(sql`
      select id::text as id, provider_payment_method_id, provider_customer_id,
             brand, last4, exp_month, exp_year, is_default
        from public.saved_payment_methods
       where tenant_id = ${tenantCtx.tenantId} and client_id = ${visitRow.client_id}
         and deleted_at is null
       order by is_default desc, created_at asc
    `)) as unknown as Array<{
      id: string;
      provider_payment_method_id: string;
      provider_customer_id: string;
      brand: string | null;
      last4: string | null;
      exp_month: number | null;
      exp_year: number | null;
      is_default: boolean;
    }>;
    const savedRows: CheckoutPageData['savedMethods'] = savedRawRows.map(
      (row) => ({
        id: row.id,
        providerPaymentMethodId: row.provider_payment_method_id,
        providerCustomerId: row.provider_customer_id,
        brand: row.brand,
        last4: row.last4,
        expMonth: row.exp_month,
        expYear: row.exp_year,
        isDefault: row.is_default,
      }),
    );

    return {
      visit: {
        id: visitRow.id,
        status: visitRow.status,
        clientId: visitRow.client_id,
        clientName: `${visitRow.first_name}${visitRow.last_name ? ` ${visitRow.last_name}` : ''}`,
        appointmentId: visitRow.appointment_id,
        currency: visitRow.currency.trim(),
      },
      totals,
      taxRates: taxRows,
      discountCodes: codeRows,
      savedMethods: savedRows,
      hasOutstandingForm: visitRow.appointment_id
        ? await hasOutstandingRequiredForm(tenantCtx, visitRow.appointment_id)
        : false,
      canManualDiscount: hasPhase6Cap(ctx, 'sale:write:all'),
      discountSnapshot: parseVisitSnapshotForLoader(visitRow.note).discount,
      tipSnapshot: parseVisitSnapshotForLoader(visitRow.note).tip,
    };
  });
}

export interface SalesPageData {
  visits: SalesVisitListRow[];
  shift: Awaited<ReturnType<typeof getShiftReport>>;
  payouts: Awaited<ReturnType<typeof listPayouts>>;
  todayISO: string;
  currency: string;
}

export async function loadSalesPageData(
  deps: LoaderDeps = {},
  dateISO?: string,
): Promise<SalesPageData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    let todayISO = dateISO;
    if (!todayISO) {
      const rows = (await tenantCtx.db.execute(sql`
        select to_char(now() at time zone t.timezone, 'YYYY-MM-DD') as today,
               t.currency::text as currency
          from public.tenants t where t.id = ${tenantCtx.tenantId} limit 1
      `)) as unknown as Array<{ today: string; currency: string }>;
      todayISO = rows[0]?.today ?? '';
    }
    const visits = await listSalesVisitsInTx(tenantCtx);
    const shift = await getShiftReport(tenantCtx, { dateISO: todayISO });
    const payouts = await listPayouts(tenantCtx);
    return { visits, shift, payouts, todayISO, currency: shift.currency };
  });
}

// ---------------------------------------------------------------------
// Phase 10 reporting (R2): insights page loaders + CSV export. Same
// core contract as above: plain load* server reads for pages (resolve
// → insights:read BEFORE parse → domain inside withTenant, RLS
// backstops), and exportReportHandler as an action core returning
// {csv, filename} for a client blob download. R12: readonly sees all
// reports but the clients (contact-data) export is refused for the
// readonly role explicitly, after the capability check and before
// parse so the refusal teaches nothing about the schema.

const reportPlainDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine((value) => {
    try {
      Temporal.PlainDate.from(value);
      return true;
    } catch {
      return false;
    }
  }, 'Enter a valid date');

const reportRangeInput = z
  .strictObject({
    fromISO: reportPlainDate,
    toISO: reportPlainDate,
    locationId: z.uuid().nullable().optional(),
    granularity: z.enum(['day', 'week', 'month']).optional(),
  })
  .superRefine((value, ctx) => {
    if (
      Temporal.PlainDate.compare(
        Temporal.PlainDate.from(value.fromISO),
        Temporal.PlainDate.from(value.toISO),
      ) > 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['toISO'],
        message: 'End date must be on or after the start date',
      });
    }
  });

const insightsReportKind = z.enum([
  'summary',
  'revenue',
  'occupancy',
  'funnel',
  'clients',
  'staff',
  'payouts',
]);

const loadInsightsInput = z.strictObject({
  report: insightsReportKind,
  range: reportRangeInput,
  granularity: z.enum(['day', 'week', 'month']).optional(),
  splitBy: z.enum(['none', 'service', 'staff', 'location']).optional(),
});

const exportReportInput = z.strictObject({
  report: insightsReportKind,
  range: reportRangeInput,
  granularity: z.enum(['day', 'week', 'month']).optional(),
  splitBy: z.enum(['none', 'service', 'staff', 'location']).optional(),
});

export type InsightsReportKind = z.infer<typeof insightsReportKind>;

export interface InsightsDataInput {
  report: InsightsReportKind;
  range: ReportRange;
  granularity?: 'day' | 'week' | 'month';
  splitBy?: RevenueSplitBy;
}

export interface InsightsPageData {
  report: InsightsReportKind;
  data: unknown;
}

// Plain server read for the insights pages (not an action): the page
// passes a typed report + range; the schema re-validates at this
// boundary so a hand-built URL range cannot reach the loaders raw.
export async function loadInsightsData(
  deps: LoaderDeps = {},
  input: InsightsDataInput,
): Promise<InsightsPageData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  requireCapability(ctx, 'insights:read');
  const parsed = loadInsightsInput.parse(input);
  const range: ReportRange = {
    fromISO: parsed.range.fromISO,
    toISO: parsed.range.toISO,
    locationId: parsed.range.locationId ?? null,
    granularity: parsed.granularity ?? parsed.range.granularity,
  };
  const runWithTenant = deps.runWithTenant ?? withTenant;
  // 0043: mv_visits_daily + booking_funnel_events are privileged-only
  // (revoked from the app role). Capability is already asserted above
  // and every loader pins tenant_id, so those two reads ride the
  // privileged executor through this runner; everything else stays
  // on withTenant (RLS backstops).
  const sessionTenantId = tenantInput(ctx).tenantId;
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  const privileged: PrivilegedRunner = (fn) =>
    runPrivileged(async ({ db }) => fn({ tenantId: sessionTenantId, db }));
  const data = await runWithTenant(tenantInput(ctx), async (tenantCtx) => {
    switch (parsed.report) {
      case 'summary':
        return getKpiSummary(tenantCtx, range);
      case 'revenue': {
        const report = await getRevenueReport(tenantCtx, range);
        const series = await getRevenueSeries(tenantCtx, range, {
          granularity: parsed.granularity ?? parsed.range.granularity,
          splitBy: parsed.splitBy,
          runPrivileged: privileged,
        });
        return { report, series };
      }
      case 'occupancy':
        return getOccupancyHeatmap(tenantCtx, range);
      case 'funnel':
        return privileged((privilegedCtx) => getFunnel(privilegedCtx, range));
      case 'clients':
        return getClientReport(tenantCtx, range);
      case 'staff':
        return getStaffReport(tenantCtx, range);
      case 'payouts':
        return getPayoutReport(tenantCtx, range);
    }
  });
  return { report: parsed.report, data };
}

export async function loadInsightsHandler(
  deps: LoaderDeps = {},
  raw: unknown,
): Promise<ActionResult<InsightsPageData>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'insights:read');
    const parsed = loadInsightsInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const data = await loadInsightsData(deps, parsed.data);
    return { ok: true, data };
  });
}

export async function exportReportHandler(
  deps: LoaderDeps = {},
  raw: unknown,
): Promise<
  ActionResult<{ csv: string; filename: string; rowCount: number }>
> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'insights:read');
    // R12 before parse (see section note): readonly may export every
    // aggregate report, never client contact data.
    const peeked =
      raw && typeof raw === 'object'
        ? (raw as { report?: unknown }).report
        : undefined;
    if (peeked === 'clients' && ctx.role === 'readonly') {
      throw new ForbiddenError(
        'Client contact exports are not available for the readonly role',
      );
    }
    const parsed = exportReportInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const range: ReportRange = {
      fromISO: parsed.data.range.fromISO,
      toISO: parsed.data.range.toISO,
      locationId: parsed.data.range.locationId ?? null,
      granularity: parsed.data.granularity ?? parsed.data.range.granularity,
    };
    const runWithTenant = deps.runWithTenant ?? withTenant;
    // Same privileged split as loadInsightsData (0043): funnel reads
    // the privileged-only events table, long revenue ranges read the
    // privileged-only MV. See exports.ts ReportExportInput.
    const sessionTenantId = tenantInput(ctx).tenantId;
    const runPrivileged = deps.runPrivileged ?? withPrivileged;
    const privileged: PrivilegedRunner = (fn) =>
      runPrivileged(async ({ db }) => fn({ tenantId: sessionTenantId, db }));
    try {
      const exportInput = {
        report: parsed.data.report as ExportReportKind,
        range,
        granularity: parsed.data.granularity,
        splitBy: parsed.data.splitBy,
        includeContact: ctx.role !== 'readonly',
        runPrivileged: privileged,
      };
      const result =
        parsed.data.report === 'funnel'
          ? await runPrivileged(async ({ db }) =>
              buildReportExport(
                {
                  tenantId: sessionTenantId,
                  db,
                  actorType: 'operator',
                  memberId: ctx.memberId,
                  role: ctx.role,
                  userId: ctx.userId,
                },
                exportInput,
              ),
            )
          : await runWithTenant(tenantInput(ctx), (tenantCtx) =>
              buildReportExport(tenantCtx, exportInput),
            );
      return { ok: true, data: result };
    } catch (error) {
      if (error instanceof ExportTooLargeError) {
        return {
          ok: false,
          code: 'invalid_request',
          message: error.message,
        };
      }
      throw error;
    }
  });
}
