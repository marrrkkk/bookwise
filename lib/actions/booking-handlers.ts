import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import { withPrivileged } from '@/lib/db/privileged';
import { createHold } from '@/lib/domain/booking/createHold';
import type { BookingContext } from '@/lib/domain/booking/context';
import { asTenantContext } from '@/lib/domain/booking/context';
import {
  BookingError,
  FormValidationError,
  PolicyViolationBookingError,
  pgSqlState,
  type BookingErrorCode,
} from '@/lib/domain/booking/errors';
import type { CancellationOutcome } from '@/lib/domain/policies/evaluate';
import { getFormWithFields } from '@/lib/domain/forms/forms';
import {
  getAppointmentSubmission,
  hasOutstandingRequiredForm,
  submitFormAnswers,
  type MaskedSubmission,
} from '@/lib/domain/forms/submissions';
import {
  cancelAppointment,
  getManageBooking,
  issueManageToken,
  previewCancellation,
  rescheduleAppointment,
  slotAlternatives,
  type ManageView,
} from '@/lib/domain/booking/manageBooking';
import { submitBooking } from '@/lib/domain/booking/submitBooking';
import { EMPTY_WEEK_HOURS, type WeekHours } from '@/lib/domain/tenancy/schema';
import {
  getAvailability,
  SlotUnavailableError,
  type AvailableDay,
} from '@/lib/domain/scheduling/availability';
import {
  runAction,
  validationFailure,
  type BookingActionResult,
  type ErrorCode,
} from './result';

// Public booking handler cores (Phase 5): no member session exists on
// this path, so these cores live apart from the member-only handlers
// in ./handlers.ts. Same house contract: explicit deps, zod parse,
// domain inside ONE transaction opened by the deps runner, and an
// ActionResult out (never a throw past runAction). The default runner
// is the privileged executor narrowed to the slug-/token-derived
// tenant (sanctioned use #7 in lib/db/privileged.ts): every statement
// the booking domain runs pins tenant_id itself, and the guest actor
// is recorded by the domain writes, never by session fields.

export type RunPublicFn = <T>(
  tenantId: string,
  fn: (ctx: BookingContext) => Promise<T>,
) => Promise<T>;

export type RunPrivilegedFn = typeof withPrivileged;

export interface PublicBookingDeps {
  runPublic?: RunPublicFn;
  resolveSlug?: (slug: string) => Promise<{ tenantId: string } | null>;
  runPrivileged?: RunPrivilegedFn;
  // Ruling-14 evidence fields for the policy snapshot, supplied by the
  // 'use server' wrapper from request headers; absent in tests.
  getClientMeta?: () => { ip?: string | null; userAgent?: string | null };
}

const defaultRunPublic: RunPublicFn = (tenantId, fn) =>
  withPrivileged(async ({ db }) => fn({ tenantId, db }));

interface ResolvedDeps {
  runPublic: RunPublicFn;
  runPrivileged: RunPrivilegedFn;
  resolveSlug: (slug: string) => Promise<{ tenantId: string } | null>;
  getClientMeta?: PublicBookingDeps['getClientMeta'];
}

function resolveDeps(deps: PublicBookingDeps): ResolvedDeps {
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  return {
    runPublic: deps.runPublic ?? defaultRunPublic,
    runPrivileged,
    getClientMeta: deps.getClientMeta,
    resolveSlug:
      deps.resolveSlug ??
      (async (slug) => {
        const rows = (await runPrivileged(async ({ db }) =>
          db.execute(sql`
            select id::text as id
              from public.tenants
             where slug = ${slug} and deleted_at is null
             limit 1
          `),
        )) as unknown as Array<{ id: string }>;
        return rows[0] ? { tenantId: rows[0].id } : null;
      }),
  };
}

const BOOKING_PAGE_GONE = 'This booking page is not available.';
const SLOT_TAKEN_MESSAGE = 'That time was just taken.';

const uuidInput = z.uuid();
const staffIdInput = z.union([z.uuid(), z.literal('any')]);
const addonIdsInput = z.array(z.uuid()).max(20).optional();
const sessionKeyInput = z.string().max(128).optional();

const instantInput = z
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

const plainDateInput = z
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

// Phone: strip formatting, keep a leading +, then 6-20 digits. The
// normalised value is what the domain dedupes/stores, so formatting
// variants of one number match one client row.
const phoneInput = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .transform((value) => value.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{6,20}$/, 'Enter a valid phone number'));

const slugInput = z.string().trim().min(1).max(80);

const getPublicAvailabilityInput = z
  .object({
    slug: slugInput,
    serviceId: uuidInput,
    locationId: uuidInput,
    staffId: staffIdInput,
    addonIds: addonIdsInput,
    dateFrom: plainDateInput,
    dateTo: plainDateInput,
    sessionKey: sessionKeyInput,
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

const createHoldInput = z.object({
  slug: slugInput,
  serviceId: uuidInput,
  locationId: uuidInput,
  staffId: staffIdInput,
  startAt: instantInput,
  addonIds: addonIdsInput,
  sessionKey: z.string().trim().min(8).max(128),
});

// STRICT: unknown keys fail, so a client cannot smuggle fields the
// booking transaction does not price or snapshot (Phase 5 Ruling 3).
const submitBookingInput = z.strictObject({
  slug: slugInput,
  serviceId: uuidInput,
  locationId: uuidInput,
  staffId: staffIdInput,
  classSessionId: uuidInput.optional(),
  startAt: instantInput,
  addonIds: addonIdsInput,
  firstName: z.string().trim().min(1).max(80),
  email: z.string().trim().max(254).email(),
  phone: phoneInput,
  note: z.string().trim().max(2000).optional(),
  idempotencyKey: uuidInput,
  sessionKey: sessionKeyInput,
});

const manageTokenInput = z.object({
  token: z.string().trim().min(1).max(256),
});

const cancelByTokenInput = z.object({
  token: z.string().trim().min(1).max(256),
  acknowledgedFee: z.boolean().optional(),
});

const rescheduleByTokenInput = z.object({
  token: z.string().trim().min(1).max(256),
  newStartAt: instantInput,
  staffId: staffIdInput.optional(),
  acknowledgedFee: z.boolean().optional(),
});

// BookingError codes are the workflow's upper-case outcome names; the
// wire codes are their lower-case forms (result.ts ERROR_CODES).
const BOOKING_CODE_MAP: Record<BookingErrorCode, ErrorCode> = {
  SLOT_TAKEN: 'slot_taken',
  PAYMENT_REQUIRED: 'payment_required',
  CLASS_FULL: 'class_full',
  GUEST_BOOKING_DISABLED: 'guest_booking_disabled',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  VALIDATION: 'validation_failed',
  POLICY_VIOLATION: 'policy_violation',
};

function bookingErrorFailure<T>(error: BookingError): BookingActionResult<T> {
  if (error instanceof PolicyViolationBookingError) {
    return policyViolationFailure(error.newOutcome, error.message);
  }
  return {
    ok: false,
    code: BOOKING_CODE_MAP[error.code],
    message: error.message,
  };
}

function policyViolationFailure<T>(
  newOutcome: CancellationOutcome,
  message: string,
): BookingActionResult<T> {
  return {
    ok: false,
    code: 'policy_violation',
    message,
    newOutcome,
    details: { newOutcome },
  };
}

// A lost slot arrives as SlotUnavailableError (assert/resolution), a
// BookingError SLOT_TAKEN, the raw exclusion backstop 23P01 from the
// insert race, or 40P01 when two racing inserts deadlock on the
// occupancy GiST checks — all four mean the same thing to the customer.
function isSlotTaken(error: unknown): boolean {
  if (error instanceof SlotUnavailableError) {
    return true;
  }
  if (error instanceof BookingError && error.code === 'SLOT_TAKEN') {
    return true;
  }
  const code = pgSqlState(error);
  return code === '23P01' || code === '40P01';
}

interface AlternativesInput {
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  startAt: string;
  addonIds?: string[];
}

// Fresh transaction for alternatives: the failed booking transaction
// has rolled back, and availability must be re-read as committed.
async function slotTakenFailure<T>(
  deps: ResolvedDeps,
  tenantId: string,
  input: AlternativesInput,
  message = 'That time was just taken. Here are the closest times.',
): Promise<BookingActionResult<T>> {
  let alternatives: { startAt: string }[] = [];
  try {
    const found = await deps.runPublic(tenantId, (ctx) =>
      slotAlternatives(ctx, input),
    );
    alternatives = found.map((slot) => ({ startAt: slot.startAt }));
  } catch {
    // Alternatives are best-effort UX; the slot_taken answer stands.
    alternatives = [];
  }
  return { ok: false, code: 'slot_taken', message, alternatives };
}

// Token -> tenant, before any tenant-scoped read can run: sha256 the
// presented token and look up its (unrevoked, unexpired) row on the
// privileged executor. getManageBooking then re-scopes by hash +
// tenant inside the tenant-pinned transaction. One answer for
// unknown/expired/revoked, so the lookup cannot oracle token state.
async function resolveManageTenant(
  deps: ResolvedDeps,
  token: string,
): Promise<string | null> {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const rows = (await deps.runPrivileged(async ({ db }) =>
    db.execute(sql`
      select tenant_id::text as tenant_id
        from public.appointment_manage_tokens
       where token_hash = ${tokenHash}
         and revoked_at is null
         and expires_at > now()
       limit 1
    `),
  )) as unknown as Array<{ tenant_id: string }>;
  return rows[0]?.tenant_id ?? null;
}

export async function getPublicAvailabilityHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<
  BookingActionResult<{ days: AvailableDay[]; timezone: string | null }>
> {
  return runAction(async () => {
    const parsed = getPublicAvailabilityInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenant = await resolved.resolveSlug(parsed.data.slug);
    if (!tenant) {
      return { ok: false, code: 'not_found', message: BOOKING_PAGE_GONE };
    }
    const { tenantId } = tenant;
    const {
      serviceId,
      locationId,
      staffId,
      addonIds,
      dateFrom,
      dateTo,
      sessionKey,
    } = parsed.data;
    const days = await resolved.runPublic(tenantId, async (ctx) =>
      getAvailability(asTenantContext(ctx), {
        tenantId,
        locationId,
        serviceId,
        staffIds: staffId === 'any' ? 'any' : [staffId],
        addonIds,
        dateFrom,
        dateTo,
        sessionKey,
      }),
    );
    // The UI labels slots in the location zone; days are already
    // computed there, this only carries the zone name across. A
    // missing/foreign location reads as null with empty days.
    const zoneRows = (await resolved.runPrivileged(async ({ db }) =>
      db.execute(sql`
        select timezone
          from public.locations
         where id = ${locationId} and tenant_id = ${tenantId}
         limit 1
      `),
    )) as unknown as Array<{ timezone: string }>;
    return {
      ok: true,
      data: { days, timezone: zoneRows[0]?.timezone ?? null },
    };
  });
}

export interface CreateHoldData {
  holdId: string;
  staffProfileId: string;
  expiresAt: string;
}

export async function createHoldHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<CreateHoldData>> {
  return runAction(async () => {
    const parsed = createHoldInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenant = await resolved.resolveSlug(parsed.data.slug);
    if (!tenant) {
      return { ok: false, code: 'not_found', message: BOOKING_PAGE_GONE };
    }
    const { tenantId } = tenant;
    const { serviceId, locationId, staffId, startAt, addonIds, sessionKey } =
      parsed.data;
    try {
      const hold = await resolved.runPublic(tenantId, (ctx) =>
        createHold(ctx, {
          serviceId,
          locationId,
          staffId,
          startAt,
          addonIds,
          sessionKey,
        }),
      );
      return {
        ok: true,
        data: {
          holdId: hold.holdId,
          staffProfileId: hold.staffProfileId,
          expiresAt: hold.expiresAt,
        },
      };
    } catch (error) {
      // No alternatives on the hold path: the customer has not typed
      // their details yet, so the slot grid refresh is the recovery.
      if (isSlotTaken(error)) {
        return { ok: false, code: 'slot_taken', message: SLOT_TAKEN_MESSAGE };
      }
      if (error instanceof BookingError) {
        return bookingErrorFailure(error);
      }
      throw error;
    }
  });
}

export interface SubmitConfirmedData {
  outcome: 'confirmed';
  appointmentId: string;
  manageToken: string;
  staffProfileId: string;
  startAt: string;
  endAt: string;
  timezone: string;
  dstAmbiguous: boolean;
}

export async function submitBookingHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<SubmitConfirmedData>> {
  return runAction(async () => {
    const parsed = submitBookingInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenant = await resolved.resolveSlug(parsed.data.slug);
    if (!tenant) {
      return { ok: false, code: 'not_found', message: BOOKING_PAGE_GONE };
    }
    const { tenantId } = tenant;
    const payload = parsed.data;
    type SubmitOutcome =
      | { outcome: 'confirmed'; data: SubmitConfirmedData }
      | {
          outcome: 'payment_required' | 'class_full' | 'guest_booking_disabled';
        };
    let outcome: SubmitOutcome;
    try {
      outcome = await resolved.runPublic(tenantId, async (ctx) => {
        const clientMeta = resolved.getClientMeta?.() ?? {};
        const result = await submitBooking(ctx, {
          serviceId: payload.serviceId,
          locationId: payload.locationId,
          staffId: payload.staffId,
          startAt: payload.startAt,
          addonIds: payload.addonIds,
          firstName: payload.firstName,
          email: payload.email,
          phone: payload.phone,
          note: payload.note ?? null,
          idempotencyKey: payload.idempotencyKey,
          sessionKey: payload.sessionKey,
          classSessionId: payload.classSessionId ?? null,
          ip: clientMeta.ip ?? null,
          userAgent: clientMeta.userAgent ?? null,
        });
        if (result.outcome !== 'confirmed') {
          return result;
        }
        // Same transaction: a booking without its manage token can
        // never commit (the customer would have no way back in).
        const issued = await issueManageToken(ctx, result.appointmentId);
        return {
          outcome: 'confirmed' as const,
          data: {
            outcome: 'confirmed' as const,
            appointmentId: result.appointmentId,
            manageToken: issued.token,
            staffProfileId: result.staffProfileId,
            startAt: result.startAt,
            endAt: result.endAt,
            timezone: result.timezone,
            dstAmbiguous: result.dstAmbiguous,
          },
        };
      });
    } catch (error) {
      if (isSlotTaken(error)) {
        return slotTakenFailure(resolved, tenantId, {
          serviceId: payload.serviceId,
          locationId: payload.locationId,
          staffId: payload.staffId,
          startAt: payload.startAt,
          addonIds: payload.addonIds,
        });
      }
      if (error instanceof BookingError) {
        return bookingErrorFailure(error);
      }
      // Unknown: runAction converts to internal_error (truncated
      // server log, generic client message — never a stack/payload).
      throw error;
    }

    if (outcome.outcome === 'confirmed') {
      return { ok: true, data: outcome.data };
    }
    if (outcome.outcome === 'payment_required') {
      // Ruling 3: honest Phase 5 refusal, no charge attempted and no
      // appointment row created (submitBooking returned pre-insert).
      return {
        ok: false,
        code: 'payment_required',
        message:
          'This business takes a deposit online — payment is coming soon. Please call to book.',
      };
    }
    if (outcome.outcome === 'class_full') {
      return {
        ok: false,
        code: 'class_full',
        message: 'That class is now full.',
      };
    }
    return {
      ok: false,
      code: 'guest_booking_disabled',
      message:
        'Online booking is not enabled for this business. Sign in at /login to book, or call to book.',
    };
  });
}

export type PreviewManageData = ManageView & {
  freeUntil: string | null;
  feeState: 'ready';
  outcome: CancellationOutcome;
  savedCardLast4: string | null;
  depositPaidMinor: number;
  priceBasisMinor: number;
};

export async function previewManageHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<PreviewManageData>> {
  return runAction(async () => {
    const parsed = manageTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenantId = await resolveManageTenant(resolved, parsed.data.token);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    const preview = await resolved.runPublic(tenantId, async (ctx) => {
      const view = await getManageBooking(ctx, parsed.data.token);
      if (!view) {
        return null;
      }
      const cancellation = await previewCancellation(ctx, view.appointmentId);
      return { view, cancellation };
    });
    if (!preview) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    return {
      ok: true,
      data: {
        ...preview.view,
        freeUntil: preview.cancellation.freeUntil,
        feeState: preview.cancellation.feeState,
        outcome: preview.cancellation.outcome,
        savedCardLast4: preview.cancellation.savedCardLast4,
        depositPaidMinor: preview.cancellation.depositPaidMinor,
        priceBasisMinor: preview.cancellation.priceBasisMinor,
      },
    };
  });
}

export async function cancelByTokenHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<
  BookingActionResult<{ appointmentId: string; status: 'cancelled' }>
> {
  return runAction(async () => {
    const parsed = cancelByTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenantId = await resolveManageTenant(resolved, parsed.data.token);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    try {
      const result = await resolved.runPublic(tenantId, async (ctx) => {
        const view = await getManageBooking(ctx, parsed.data.token);
        if (!view) {
          return null;
        }
        const cancelled = await cancelAppointment(
          ctx,
          view.appointmentId,
          'client',
          { acknowledgedFee: parsed.data.acknowledgedFee ?? false },
        );
        return { view, cancelled };
      });
      if (!result) {
        return {
          ok: false,
          code: 'not_found',
          message: 'This link is no longer valid.',
        };
      }
      if (result.cancelled.outcome === 'conflict') {
        return {
          ok: false,
          code: 'conflict',
          message: 'This appointment can no longer be cancelled online.',
        };
      }
      return {
        ok: true,
        data: {
          appointmentId: result.view.appointmentId,
          status: 'cancelled' as const,
        },
      };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingErrorFailure(error);
      }
      throw error;
    }
  });
}

export async function rescheduleByTokenHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<{ newAppointmentId: string }>> {
  return runAction(async () => {
    const parsed = rescheduleByTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenantId = await resolveManageTenant(resolved, parsed.data.token);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    const { newStartAt, staffId } = parsed.data;
    // Captured inside the reschedule transaction so the slot_taken
    // alternatives can be priced from the owned appointment without
    // a second read after the rollback.
    const owned: { view: ManageView | null } = { view: null };
    try {
      const result = await resolved.runPublic(tenantId, async (ctx) => {
        const view = await getManageBooking(ctx, parsed.data.token);
        if (!view) {
          return null;
        }
        owned.view = view;
        const moved = await rescheduleAppointment(
          ctx,
          view.appointmentId,
          {
            newStartAt,
            staffId,
          },
          { acknowledgedFee: parsed.data.acknowledgedFee ?? false },
        );
        return { view, moved };
      });
      if (!result) {
        return {
          ok: false,
          code: 'not_found',
          message: 'This link is no longer valid.',
        };
      }
      if (result.moved.outcome === 'conflict') {
        return {
          ok: false,
          code: 'conflict',
          message: 'This appointment can no longer be moved online.',
        };
      }
      return {
        ok: true,
        data: { newAppointmentId: result.moved.newAppointmentId },
      };
    } catch (error) {
      if (error instanceof PolicyViolationBookingError) {
        return policyViolationFailure(error.newOutcome, error.message);
      }
      if (isSlotTaken(error)) {
        // The new slot's neighbourhood, priced from the appointment
        // the token owns (service/location are snapshot fields there).
        const view = owned.view;
        if (!view) {
          return { ok: false, code: 'slot_taken', message: SLOT_TAKEN_MESSAGE };
        }
        return slotTakenFailure(resolved, tenantId, {
          serviceId: view.serviceId,
          locationId: view.locationId,
          staffId: staffId ?? view.staffProfileId,
          startAt: newStartAt,
        });
      }
      if (error instanceof BookingError) {
        return bookingErrorFailure(error);
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------
// Public booking page loader (Phase 5 M6, plain read, not an action):
// one privileged transaction after slug resolution returns everything
// steps 1-2 (and the layout header) need to server-render. Shape:
//   { slug, tenant {id,name,brandColor,currency,timezone,phone,
//     allowAnyStaff,showUnavailableSlots,slotGranularityMinutes,
//     policyFreeCancelHours,marketingEnabled:false},
//     locations [{id,name,timezone,countryCode,phone,address,hours}],
//     services [{id,name,slug,durationMinutes,priceMinor,kind,capacity,
//       visibility,depositMode,bufferBeforeMinutes,bufferAfterMinutes,
//       photoUrl}],
//     staffByService {serviceId: [{staffProfileId,displayName,title,
//       position,color}]} }
// marketingEnabled is false: tenants has no marketing-enabled column
// this phase, so step 4 renders no marketing checkbox (recorded in
// the M6 report). policyFreeCancelHours is the latest effective
// cancellation-policy version's free window (step-4 policy copy), or
// null when no version exists yet.
export interface PublicBookingData {
  slug: string;
  tenant: {
    id: string;
    name: string;
    brandColor: string | null;
    currency: string;
    timezone: string;
    phone: string | null;
    allowAnyStaff: boolean;
    showUnavailableSlots: boolean;
    slotGranularityMinutes: number;
    policyFreeCancelHours: number | null;
    marketingEnabled: boolean;
  };
  locations: Array<{
    id: string;
    name: string;
    timezone: string;
    countryCode: string | null;
    phone: string | null;
    address: string | null;
    hours: WeekHours;
  }>;
  services: Array<{
    id: string;
    name: string;
    slug: string;
    durationMinutes: number;
    priceMinor: number;
    kind: string;
    capacity: number;
    visibility: string;
    depositMode: string;
    bufferBeforeMinutes: number;
    bufferAfterMinutes: number;
    photoUrl: string | null;
  }>;
  staffByService: Record<
    string,
    Array<{
      staffProfileId: string;
      displayName: string;
      title: string | null;
      position: number;
      color: string | null;
    }>
  >;
}

// Legacy location rows stored hours as a double-encoded JSON string
// scalar; parse until an object (same defence as tenancy/locations).
function parseWeekHours(hoursText: string): WeekHours {
  try {
    let parsed: unknown = JSON.parse(hoursText);
    for (let round = 0; round < 2 && typeof parsed === 'string'; round += 1) {
      parsed = JSON.parse(parsed);
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ...EMPTY_WEEK_HOURS, ...(parsed as Partial<WeekHours>) };
    }
  } catch {
    // Fall through to the empty week: a location with unparseable
    // hours renders no open-now chip rather than failing the page.
  }
  return { ...EMPTY_WEEK_HOURS };
}

export async function loadPublicBookingData(
  deps: PublicBookingDeps,
  slug: string,
): Promise<PublicBookingData | null> {
  const resolved = resolveDeps(deps);
  const tenantRef = await resolved.resolveSlug(slug);
  if (!tenantRef) {
    return null;
  }
  const { tenantId } = tenantRef;
  return resolved.runPublic(tenantId, async (ctx) => {
    const tenantRows = (await ctx.db.execute(sql`
      select id::text as id, name, brand_color, currency::text as currency,
             timezone, phone, allow_any_staff, show_unavailable_slots,
             slot_granularity_minutes
        from public.tenants
       where id = ${tenantId} and deleted_at is null
       limit 1
    `)) as unknown as Array<{
      id: string;
      name: string;
      brand_color: string | null;
      currency: string;
      timezone: string;
      phone: string | null;
      allow_any_staff: boolean;
      show_unavailable_slots: boolean;
      slot_granularity_minutes: number;
    }>;
    const tenantRow = tenantRows[0];
    if (!tenantRow) {
      return null;
    }

    const policyRows = (await ctx.db.execute(sql`
      select free_cancellation_hours
        from public.cancellation_policies
       where tenant_id = ${tenantId} and effective_from <= now()
       order by version desc
       limit 1
    `)) as unknown as Array<{ free_cancellation_hours: number | null }>;

    const locationRows = (await ctx.db.execute(sql`
      select id::text as id, name, timezone,
             country_code::text as country_code,
             phone, address_line1, address_line2, city, region, postal_code,
             hours::text as hours_text
        from public.locations
       where tenant_id = ${tenantId} and is_active
       order by position asc, created_at asc
    `)) as unknown as Array<{
      id: string;
      name: string;
      timezone: string;
      country_code: string | null;
      phone: string | null;
      address_line1: string | null;
      address_line2: string | null;
      city: string | null;
      region: string | null;
      postal_code: string | null;
      hours_text: string;
    }>;
    const locations = locationRows.map((row) => ({
      id: row.id,
      name: row.name,
      timezone: row.timezone,
      countryCode: row.country_code?.trim() ?? null,
      phone: row.phone,
      address:
        [
          row.address_line1,
          row.address_line2,
          row.city,
          row.region,
          row.postal_code,
        ]
          .filter((part) => part && part.trim() !== '')
          .join(', ') || null,
      hours: parseWeekHours(row.hours_text),
    }));

    const serviceRows = (await ctx.db.execute(sql`
      select id::text as id, name, slug::text as slug, duration_minutes,
             price_minor::text as price_minor_text, kind::text as kind,
             capacity, visibility::text as visibility,
             deposit_mode::text as deposit_mode, buffer_before_minutes,
             buffer_after_minutes, image_url
        from public.services
       where tenant_id = ${tenantId}
         and visibility = 'public' and archived_at is null
       order by position asc, created_at asc
    `)) as unknown as Array<{
      id: string;
      name: string;
      slug: string;
      duration_minutes: number;
      price_minor_text: string;
      kind: string;
      capacity: number;
      visibility: string;
      deposit_mode: string;
      buffer_before_minutes: number;
      buffer_after_minutes: number;
      image_url: string | null;
    }>;
    const services = serviceRows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      durationMinutes: row.duration_minutes,
      priceMinor: Number(row.price_minor_text),
      kind: row.kind,
      capacity: row.capacity,
      visibility: row.visibility,
      depositMode: row.deposit_mode,
      bufferBeforeMinutes: row.buffer_before_minutes,
      bufferAfterMinutes: row.buffer_after_minutes,
      photoUrl: row.image_url,
    }));

    const staffRows = (await ctx.db.execute(sql`
      select ss.service_id::text as service_id,
             sp.id::text as staff_profile_id, m.display_name,
             sp.title, sp.position, sp.color
        from public.staff_services ss
        join public.staff_profiles sp
          on sp.id = ss.staff_profile_id and sp.tenant_id = ss.tenant_id
        join public.members m
          on m.id = sp.member_id and m.tenant_id = ss.tenant_id
        join public.services s
          on s.id = ss.service_id and s.tenant_id = ss.tenant_id
       where ss.tenant_id = ${tenantId} and ss.is_available
         and sp.is_bookable and m.deactivated_at is null
         and s.visibility = 'public' and s.archived_at is null
       order by sp.position asc, m.display_name asc
    `)) as unknown as Array<{
      service_id: string;
      staff_profile_id: string;
      display_name: string;
      title: string | null;
      position: number;
      color: string | null;
    }>;
    const staffByService: PublicBookingData['staffByService'] = {};
    for (const row of staffRows) {
      const list = staffByService[row.service_id] ?? [];
      list.push({
        staffProfileId: row.staff_profile_id,
        displayName: row.display_name,
        title: row.title,
        position: row.position,
        color: row.color,
      });
      staffByService[row.service_id] = list;
    }

    return {
      slug,
      tenant: {
        id: tenantRow.id,
        name: tenantRow.name,
        brandColor: tenantRow.brand_color,
        currency: tenantRow.currency,
        timezone: tenantRow.timezone,
        phone: tenantRow.phone,
        allowAnyStaff: tenantRow.allow_any_staff,
        showUnavailableSlots: tenantRow.show_unavailable_slots,
        slotGranularityMinutes: tenantRow.slot_granularity_minutes,
        policyFreeCancelHours: policyRows[0]?.free_cancellation_hours ?? null,
        marketingEnabled: false,
      },
      locations,
      services,
      staffByService,
    };
  });
}

// Staff calendar feed read for app/api/calendar/[staffId] (Ruling 14):
// the route handler owns HMAC/expiry; this privileged read returns
// the next 90 days of confirmed appointments for one staff profile.
export interface StaffCalendarEvent {
  appointmentId: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  locationName: string | null;
  locationAddress: string | null;
}

export async function loadStaffCalendarEvents(
  deps: PublicBookingDeps,
  staffProfileId: string,
): Promise<StaffCalendarEvent[]> {
  const resolved = resolveDeps(deps);
  const rows = (await resolved.runPrivileged(async ({ db }) =>
    db.execute(sql`
      select a.id::text as appointment_id, a.service_name,
             to_char(a.start_at at time zone 'UTC',
                     'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_at,
             to_char(a.end_at at time zone 'UTC',
                     'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as end_at,
             l.name as location_name,
             trim(concat_ws(', ', l.address_line1, l.city))
               as location_address
        from public.appointments a
        left join public.locations l on l.id = a.location_id
       where a.staff_profile_id = ${staffProfileId}
         and a.status = 'confirmed'
         and a.start_at >= now()
         and a.start_at < now() + interval '90 days'
       order by a.start_at asc
    `),
  )) as unknown as Array<{
    appointment_id: string;
    service_name: string;
    start_at: string;
    end_at: string;
    location_name: string | null;
    location_address: string | null;
  }>;
  return rows.map((row) => ({
    appointmentId: row.appointment_id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    locationName: row.location_name,
    locationAddress: row.location_address,
  }));
}

// ---------------------------------------------------------------------
// Intake-form token handlers (Phase 7 F3): same sanctioned privileged
// use #7 as the manage handlers above — the tenant is derived from the
// manage token, every domain statement pins tenant_id, and guest
// writes record no session identity. The form shown is the booked
// service's attached intake form (archived attaches read as no form);
// field metadata crosses, never answers.
export interface GetFormByTokenData {
  form: {
    id: string;
    name: string;
    description: string | null;
    isRequired: boolean;
    existingSubmissionId: string | null;
    fields: Awaited<ReturnType<typeof getFormWithFields>>['fields'];
  } | null;
  // Additive (F4): the latest submission for this appointment in
  // MASKED form (sensitive answers never cross — getAppointment-
  // Submission replaces them server-side), so the public page can
  // render the already-submitted summary. Null when none exists.
  existingSubmission: MaskedSubmission | null;
  appointment: {
    id: string;
    serviceName: string;
    startAt: string;
  };
  // Additive superset for the manage-page form link (F4): true iff the
  // attached form is required and no submission exists yet.
  hasOutstanding: boolean;
}

const submitFormByTokenInput = z.object({
  token: z.string().trim().min(1).max(256),
  answers: z
    .record(z.string(), z.unknown())
    .refine((value) => Object.keys(value).length <= 100, {
      message: 'Too many answers',
    }),
});

async function intakeFormIdForService(
  ctx: { tenantId: string; db: BookingContext['db'] },
  serviceId: string,
): Promise<string | null> {
  const rows = (await ctx.db.execute(sql`
    select intake_form_id::text as intake_form_id
      from public.services
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ intake_form_id: string | null }>;
  return rows[0]?.intake_form_id ?? null;
}

export async function getFormByTokenHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<GetFormByTokenData>> {
  return runAction(async () => {
    const parsed = manageTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenantId = await resolveManageTenant(resolved, parsed.data.token);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    const data = await resolved.runPublic(tenantId, async (ctx) => {
      const view = await getManageBooking(ctx, parsed.data.token);
      if (!view) {
        return null;
      }
      const appointment = {
        id: view.appointmentId,
        serviceName: view.serviceName,
        startAt: view.startAt,
      };
      const outstanding = await hasOutstandingRequiredForm(
        ctx,
        view.appointmentId,
      );
      const formId = await intakeFormIdForService(ctx, view.serviceId);
      if (!formId) {
        return {
          form: null,
          appointment,
          hasOutstanding: outstanding,
          existingSubmission: null,
        };
      }
      let form: Awaited<ReturnType<typeof getFormWithFields>> | null = null;
      try {
        form = await getFormWithFields(ctx, formId);
      } catch (error) {
        if (error instanceof BookingError && error.code === 'NOT_FOUND') {
          return {
            form: null,
            appointment,
            hasOutstanding: outstanding,
            existingSubmission: null,
          };
        }
        throw error;
      }
      if (!form || form.archivedAt !== null) {
        return {
          form: null,
          appointment,
          hasOutstanding: outstanding,
          existingSubmission: null,
        };
      }
      const existingRows = (await ctx.db.execute(sql`
        select id::text as id
          from public.form_submissions
         where appointment_id = ${view.appointmentId}
           and form_id = ${formId} and tenant_id = ${tenantId}
         order by submitted_at desc, id desc
         limit 1
      `)) as unknown as Array<{ id: string }>;
      const masked = existingRows[0]
        ? await getAppointmentSubmission(ctx, view.appointmentId)
        : null;
      return {
        form: {
          id: form.id,
          name: form.name,
          description: form.description,
          isRequired: form.isRequired,
          existingSubmissionId: existingRows[0]?.id ?? null,
          fields: form.fields,
        },
        appointment,
        hasOutstanding: outstanding,
        existingSubmission: masked && masked.formId === formId ? masked : null,
      };
    });
    if (!data) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    return { ok: true, data };
  });
}

export async function submitFormByTokenHandler(
  deps: PublicBookingDeps,
  raw: unknown,
): Promise<BookingActionResult<{ submissionId: string }>> {
  return runAction(async () => {
    const parsed = submitFormByTokenInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const resolved = resolveDeps(deps);
    const tenantId = await resolveManageTenant(resolved, parsed.data.token);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This link is no longer valid.',
      };
    }
    try {
      const result = await resolved.runPublic(tenantId, async (ctx) => {
        const view = await getManageBooking(ctx, parsed.data.token);
        if (!view) {
          return null;
        }
        const formId = await intakeFormIdForService(ctx, view.serviceId);
        if (!formId) {
          throw new BookingError(
            'CONFLICT',
            'This appointment has no intake form.',
          );
        }
        const submitted = await submitFormAnswers(ctx, {
          appointmentId: view.appointmentId,
          formId,
          clientId: view.clientId,
          answers: parsed.data.answers,
        });
        return submitted;
      });
      if (!result) {
        return {
          ok: false,
          code: 'not_found',
          message: 'This link is no longer valid.',
        };
      }
      return { ok: true, data: result };
    } catch (error) {
      if (error instanceof FormValidationError) {
        return {
          ok: false,
          code: 'validation_failed',
          message: error.message,
          fieldErrors: error.fieldErrors,
        };
      }
      if (error instanceof BookingError) {
        return bookingErrorFailure(error);
      }
      throw error;
    }
  });
}
