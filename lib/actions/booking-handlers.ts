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
  pgSqlState,
  type BookingErrorCode,
} from '@/lib/domain/booking/errors';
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
}

const defaultRunPublic: RunPublicFn = (tenantId, fn) =>
  withPrivileged(async ({ db }) => fn({ tenantId, db }));

interface ResolvedDeps {
  runPublic: RunPublicFn;
  runPrivileged: RunPrivilegedFn;
  resolveSlug: (slug: string) => Promise<{ tenantId: string } | null>;
}

function resolveDeps(deps: PublicBookingDeps): ResolvedDeps {
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  return {
    runPublic: deps.runPublic ?? defaultRunPublic,
    runPrivileged,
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
  .refine(
    (value) => {
      try {
        Temporal.Instant.from(value);
        return true;
      } catch {
        return false;
      }
    },
    'Enter a valid date and time',
  );

const plainDateInput = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD')
  .refine(
    (value) => {
      try {
        Temporal.PlainDate.from(value);
        return true;
      } catch {
        return false;
      }
    },
    'Enter a valid date',
  );

// Phone: strip formatting, keep a leading +, then 6-20 digits. The
// normalised value is what the domain dedupes/stores, so formatting
// variants of one number match one client row.
const phoneInput = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .transform((value) => value.replace(/[\s().-]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^\+?\d{6,20}$/, 'Enter a valid phone number'),
  );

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

const rescheduleByTokenInput = z.object({
  token: z.string().trim().min(1).max(256),
  newStartAt: instantInput,
  staffId: staffIdInput.optional(),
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
};

function bookingErrorFailure<T>(error: BookingError): BookingActionResult<T> {
  return {
    ok: false,
    code: BOOKING_CODE_MAP[error.code],
    message: error.message,
  };
}

// A lost slot arrives as SlotUnavailableError (assert/resolution), a
// BookingError SLOT_TAKEN, or the raw exclusion backstop 23P01 from
// the insert race — all three mean the same thing to the customer.
function isSlotTaken(error: unknown): boolean {
  if (error instanceof SlotUnavailableError) {
    return true;
  }
  if (error instanceof BookingError && error.code === 'SLOT_TAKEN') {
    return true;
  }
  return pgSqlState(error) === '23P01';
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
      | { outcome: 'payment_required' | 'class_full' | 'guest_booking_disabled' };
    let outcome: SubmitOutcome;
    try {
      outcome = await resolved.runPublic(tenantId, async (ctx) => {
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
  feeState: 'none-this-phase';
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
    let ownedView: ManageView | null = null;
    try {
      const result = await resolved.runPublic(tenantId, async (ctx) => {
        const view = await getManageBooking(ctx, parsed.data.token);
        if (!view) {
          return null;
        }
        ownedView = view;
        const moved = await rescheduleAppointment(ctx, view.appointmentId, {
          newStartAt,
          staffId,
        });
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
      return { ok: true, data: { newAppointmentId: result.moved.newAppointmentId } };
    } catch (error) {
      if (isSlotTaken(error)) {
        // The new slot's neighbourhood, priced from the appointment
        // the token owns (service/location are snapshot fields there).
        // Widen: TS narrows closure-assigned lets to their initializer.
        const view: ManageView | null = ownedView;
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
