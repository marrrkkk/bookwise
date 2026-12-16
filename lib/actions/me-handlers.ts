import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { z } from 'zod';
import {
  resolveContext as resolveContextFromGuards,
} from '@/lib/auth/guards';
import type { SessionContext } from '@/lib/auth/session';
import { withTenant } from '@/lib/db/withTenant';
import {
  withPrivileged,
  type PrivilegedContext,
} from '@/lib/db/privileged';
import {
  createSupabaseAuthPort,
  type SupabaseAuthPort,
} from '@/lib/auth/supabase/auth-port';
import {
  BookingError,
  PolicyViolationBookingError,
  pgSqlState,
} from '@/lib/domain/booking/errors';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import type { TenantContext } from '@/lib/domain/tenancy/context';
import {
  cancelAppointment,
  previewCancellation,
  rescheduleAppointment,
  slotAlternatives,
} from '@/lib/domain/booking/manageBooking';
import { SlotUnavailableError } from '@/lib/domain/scheduling/availability';
import {
  claimClientAccount,
  deleteMyData,
  exportMyData,
  getMyPortal,
  updateMyContact,
  type MyAppointment,
  type MyPortalData,
} from '@/lib/domain/me/portal';
import { runAction, validationFailure, type ActionResult } from './result';

// /me portal handler cores (Phase 8 P6): session-bound, never
// capability-bound and never token-bound. Identity comes from the
// verified session header (proxy sets x-user-id on /me/ paths too —
// N1, see P6 proxy change); reads ride withTenant({actorType:'client'})
// so RLS authz_client_ids scopes them, and the appointment writes run
// privileged ONLY after an in-transaction ownership check
// (appointment.client_id ∈ the session user's linked clients) — the
// domain functions then pin tenant_id on every statement as on the
// manage-token path. Magic-link request answers identically whether
// or not the email has a booking account (no enumeration oracle).

export interface MeActionDeps {
  resolveContext?: () => Promise<SessionContext>;
  resolveUser?: () => Promise<{ userId: string; email: string | null } | null>;
  runWithTenant?: typeof withTenant;
  runPrivileged?: typeof withPrivileged;
  authPort?: SupabaseAuthPort;
  getOrigin?: () => string | Promise<string>;
  resolveSlug?: (slug: string) => Promise<{ tenantId: string } | null>;
}

type RunPrivilegedFn = typeof withPrivileged;

const defaultResolveContext = (): Promise<SessionContext> =>
  resolveContextFromGuards();

async function requireUserId(deps: MeActionDeps): Promise<string> {
  if (deps.resolveUser) {
    const user = await deps.resolveUser();
    if (!user) {
      throw new UnauthenticatedError();
    }
    return user.userId;
  }
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  if (!ctx.userId) {
    throw new UnauthenticatedError();
  }
  return ctx.userId;
}

function runPrivileged(deps: MeActionDeps): RunPrivilegedFn {
  return deps.runPrivileged ?? withPrivileged;
}

async function resolveTenantId(
  deps: MeActionDeps,
  slug: string,
): Promise<string | null> {
  if (deps.resolveSlug) {
    const resolved = await deps.resolveSlug(slug);
    return resolved?.tenantId ?? null;
  }
  const rows = (await runPrivileged(deps)(async ({ db }) =>
    db.execute(sql`
      select id::text as id
        from public.tenants
       where slug = ${slug} and deleted_at is null
       limit 1
    `),
  )) as unknown as Array<{ id: string }>;
  return rows[0]?.id ?? null;
}

function runClient<T>(
  deps: MeActionDeps,
  tenantId: string,
  userId: string,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  return (deps.runWithTenant ?? withTenant)(
    { tenantId, actorType: 'client', userId },
    fn,
  );
}

function bookingFailure<T>(error: BookingError): ActionResult<T> {
  if (error instanceof PolicyViolationBookingError) {
    return {
      ok: false,
      code: 'policy_violation',
      message: error.message,
      newOutcome: error.newOutcome,
      details: { newOutcome: error.newOutcome },
    };
  }
  const code =
    error.code === 'NOT_FOUND'
      ? 'not_found'
      : error.code === 'CONFLICT'
        ? 'conflict'
        : error.code === 'VALIDATION'
          ? 'validation_failed'
          : 'validation_failed';
  return { ok: false, code, message: error.message };
}

const slugInput = z.string().trim().min(1).max(80);
const emailInput = z.string().trim().max(254).email();

const requestMagicLinkInput = z.object({
  slug: slugInput,
  email: emailInput,
});

// Enumeration-safe by construction: the response is {ok:true} for a
// missing tenant, a missing client and a sent link alike. The auth
// port fires only when a live client row matches the email in that
// tenant; port/provider failures are swallowed into the same answer
// (a loud failure here would itself become an oracle).
export async function requestMagicLinkHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<{ ok: true }>> {
  return runAction(async () => {
    const parsed = requestMagicLinkInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const { slug, email } = parsed.data;
    const tenantId = await resolveTenantId(deps, slug);
    if (tenantId) {
      const rows = (await runPrivileged(deps)(async ({ db }) =>
        db.execute(sql`
          select id::text as id
            from public.clients
           where tenant_id = ${tenantId}
             and email = ${email}
             and anonymised_at is null
           limit 1
        `),
      )) as unknown as Array<{ id: string }>;
      if (rows[0]) {
        const origin = (
          (await deps.getOrigin?.()) ??
          process.env.NEXT_PUBLIC_SITE_URL ??
          ''
        ).replace(/\/$/, '');
        try {
          await (deps.authPort ?? createSupabaseAuthPort()).signInWithOtpMagicLink(
            email,
            `${origin}/me/${slug}/auth/callback`,
          );
        } catch {
          // Same answer either way (see header note).
        }
      }
    }
    return { ok: true, data: { ok: true as const } };
  });
}

const completeMagicLinkInput = z.object({
  slug: slugInput,
  code: z.string().trim().min(1).max(2048),
});

// Callback core (the route handler is a thin redirect shell over
// this): exchange the PKCE code via the auth port, take the VERIFIED
// email from the resulting session user (never from the request),
// then claim server-side. Any failure collapses to one of two wire
// shapes the route maps to ?error=link-invalid / account-not-found.
export async function completeMagicLinkHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<
  ActionResult<{ clientId: string; tenantId: string; redirectTo: string }>
> {
  return runAction(async () => {
    const parsed = completeMagicLinkInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const port = deps.authPort ?? createSupabaseAuthPort();
    const exchanged = await port.exchangeCodeForSession(parsed.data.code);
    if (exchanged.error) {
      return {
        ok: false,
        code: 'unauthenticated',
        message: 'This sign-in link is invalid or has expired.',
      };
    }
    const user = await port.getUser();
    if (!user?.email) {
      return {
        ok: false,
        code: 'unauthenticated',
        message: 'This sign-in link is invalid or has expired.',
      };
    }
    try {
      const claimed = await runPrivileged(deps)(async ({ db }) =>
        claimClientAccount(
          { db },
          {
            userId: user.id,
            userEmail: user.email as string,
            tenantSlug: parsed.data.slug,
          },
        ),
      );
      return {
        ok: true,
        data: { ...claimed, redirectTo: `/me/${parsed.data.slug}` },
      };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

const slugOnlyInput = z.object({ slug: slugInput });

export interface GetMyPortalData extends MyPortalData {
  tenantId: string;
  slug: string;
}

// Portal read for pages AND the client: unauthenticated when there is
// no verified session; a signed-in-but-unlinked user gets ok with
// client:null (the page renders the magic-link form for both).
export async function getMyPortalHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<GetMyPortalData>> {
  return runAction(async () => {
    const parsed = slugOnlyInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    try {
      const data = await runClient(deps, tenantId, userId, (ctx) =>
        getMyPortal(ctx, tenantId),
      );
      return {
        ok: true,
        data: { ...data, tenantId, slug: parsed.data.slug },
      };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

const updateMyContactInput = z.strictObject({
  slug: slugInput,
  firstName: z.string().trim().max(80).optional(),
  lastName: z.string().trim().max(80).nullable().optional(),
  email: z
    .union([z.literal(''), z.string().trim().max(254).email()])
    .nullable()
    .optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  marketingEmailOptIn: z.boolean().optional(),
  marketingSmsOptIn: z.boolean().optional(),
});

export async function updateMyContactHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<{ clientId: string }>> {
  return runAction(async () => {
    const parsed = updateMyContactInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    const { slug: _slug, ...patch } = parsed.data;
    try {
      const updated = await runClient(deps, tenantId, userId, (ctx) =>
        updateMyContact(ctx, {
          firstName: patch.firstName,
          lastName: patch.lastName ?? undefined,
          email: patch.email ?? undefined,
          phone: patch.phone ?? undefined,
          marketingEmailOptIn: patch.marketingEmailOptIn,
          marketingSmsOptIn: patch.marketingSmsOptIn,
        }),
      );
      return { ok: true, data: updated };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

const deleteMyDataInput = z.object({
  slug: slugInput,
  confirmName: z.string().trim().min(1).max(80),
});

// Typed-confirm delete: the UI requires typing the account first name
// and the handler re-checks it against the loaded own row (never a
// client-supplied flag) before anonymising.
export async function deleteMyDataHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<{ clientId: string; anonymised: true }>> {
  return runAction(async () => {
    const parsed = deleteMyDataInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    try {
      const deleted = await runClient(deps, tenantId, userId, async (ctx) => {
        const portal = await getMyPortal(ctx, tenantId);
        if (!portal.client) {
          throw new BookingError(
            'NOT_FOUND',
            'No booking account for this sign-in.',
          );
        }
        if (parsed.data.confirmName !== portal.client.firstName) {
          throw new BookingError(
            'VALIDATION',
            'Type your first name exactly as shown to confirm.',
          );
        }
        return deleteMyData(ctx);
      });
      return { ok: true, data: deleted };
    } catch (error) {
      if (error instanceof BookingError) {
        if (error.code === 'VALIDATION') {
          return {
            ok: false,
            code: 'validation_failed' as const,
            message: error.message,
            fieldErrors: { confirmName: error.message },
          };
        }
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

export async function downloadMyDataHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof exportMyData>>>> {
  return runAction(async () => {
    const parsed = slugOnlyInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    try {
      const data = await runClient(deps, tenantId, userId, (ctx) =>
        exportMyData(ctx),
      );
      return { ok: true, data };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------
// Appointment-scoped actions. Ownership is asserted INSIDE the
// privileged transaction (linked-client set from client_accounts for
// the verified user, joined to live clients) before any domain call;
// a foreign appointment reads exactly like a missing one.

interface OwnedAppointmentRow {
  client_id: string;
  service_id: string;
  location_id: string;
  staff_profile_id: string;
  service_name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  status: string;
  price_minor_text: string;
}

async function assertOwnAppointment(
  db: PrivilegedContext['db'],
  tenantId: string,
  userId: string,
  appointmentId: string,
): Promise<OwnedAppointmentRow> {
  const linked = (await db.execute(sql`
    select ca.client_id::text as client_id
      from public.client_accounts ca
      join public.clients c
        on c.id = ca.client_id and c.tenant_id = ca.tenant_id
     where ca.user_id = ${userId} and ca.tenant_id = ${tenantId}
       and c.anonymised_at is null
  `)) as unknown as Array<{ client_id: string }>;
  const linkedIds = new Set(linked.map((row) => row.client_id));

  const rows = (await db.execute(sql`
    select client_id::text as client_id, service_id::text as service_id,
           location_id::text as location_id,
           staff_profile_id::text as staff_profile_id, service_name,
           to_char(start_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_at,
           to_char(end_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as end_at,
           timezone, status::text as status,
           service_price_minor::text as price_minor_text
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${tenantId}
     limit 1
  `)) as unknown as OwnedAppointmentRow[];
  const row = rows[0];
  if (!row || !linkedIds.has(row.client_id)) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return row;
}

function toMyAppointment(row: OwnedAppointmentRow, id: string): MyAppointment {
  return {
    id,
    serviceId: row.service_id,
    locationId: row.location_id,
    staffProfileId: row.staff_profile_id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    status: row.status,
    priceMinor: Number(row.price_minor_text),
  };
}

const appointmentInput = z.object({
  slug: slugInput,
  appointmentId: z.uuid(),
});

export interface MyAppointmentPreview {
  appointment: MyAppointment;
  outcome: Awaited<ReturnType<typeof previewCancellation>>['outcome'];
  freeUntil: string | null;
  feeState: 'ready';
  savedCardLast4: string | null;
  depositPaidMinor: number;
  priceBasisMinor: number;
}

// Detail loader + cancel preview in one read (the detail page's
// server component calls this core directly, manage-page style).
export async function previewMyAppointmentHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<MyAppointmentPreview>> {
  return runAction(async () => {
    const parsed = appointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    try {
      const data = await runPrivileged(deps)(async ({ db }) => {
        const row = await assertOwnAppointment(
          db,
          tenantId,
          userId,
          parsed.data.appointmentId,
        );
        const preview = await previewCancellation(
          { tenantId, db },
          parsed.data.appointmentId,
          'client',
        );
        return { row, preview };
      });
      return {
        ok: true,
        data: {
          appointment: toMyAppointment(
            data.row,
            parsed.data.appointmentId,
          ),
          outcome: data.preview.outcome,
          freeUntil: data.preview.freeUntil,
          feeState: data.preview.feeState,
          savedCardLast4: data.preview.savedCardLast4,
          depositPaidMinor: data.preview.depositPaidMinor,
          priceBasisMinor: data.preview.priceBasisMinor,
        },
      };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

// Loader alias: pages read the detail through the preview-shaped core.
export const getMyAppointmentHandler = previewMyAppointmentHandler;

const SLOT_TAKEN_MESSAGE = 'That time was just taken.';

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

const cancelMyAppointmentInput = z.object({
  slug: slugInput,
  appointmentId: z.uuid(),
  acknowledgedFee: z.boolean().optional(),
});

export async function cancelMyAppointmentHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<{ appointmentId: string; status: 'cancelled' }>> {
  return runAction(async () => {
    const parsed = cancelMyAppointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    try {
      const result = await runPrivileged(deps)(async ({ db }) => {
        await assertOwnAppointment(
          db,
          tenantId,
          userId,
          parsed.data.appointmentId,
        );
        return cancelAppointment(
          { tenantId, db },
          parsed.data.appointmentId,
          'client',
          { acknowledgedFee: parsed.data.acknowledgedFee ?? false },
        );
      });
      if (result.outcome === 'conflict') {
        return {
          ok: false,
          code: 'conflict',
          message: 'This appointment can no longer be cancelled online.',
        };
      }
      return {
        ok: true,
        data: {
          appointmentId: parsed.data.appointmentId,
          status: 'cancelled' as const,
        },
      };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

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

const rescheduleMyAppointmentInput = z.object({
  slug: slugInput,
  appointmentId: z.uuid(),
  newStartAt: instantInput,
  staffId: z.union([z.uuid(), z.literal('any')]).optional(),
  acknowledgedFee: z.boolean().optional(),
});

export async function rescheduleMyAppointmentHandler(
  deps: MeActionDeps,
  raw: unknown,
): Promise<ActionResult<{ newAppointmentId: string }>> {
  return runAction(async () => {
    const parsed = rescheduleMyAppointmentInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const userId = await requireUserId(deps);
    const tenantId = await resolveTenantId(deps, parsed.data.slug);
    if (!tenantId) {
      return {
        ok: false,
        code: 'not_found',
        message: 'This business is not available.',
      };
    }
    const owned: { row: OwnedAppointmentRow | null } = { row: null };
    try {
      const result = await runPrivileged(deps)(async ({ db }) => {
        owned.row = await assertOwnAppointment(
          db,
          tenantId,
          userId,
          parsed.data.appointmentId,
        );
        return rescheduleAppointment(
          { tenantId, db },
          parsed.data.appointmentId,
          {
            newStartAt: parsed.data.newStartAt,
            staffId: parsed.data.staffId,
          },
          { acknowledgedFee: parsed.data.acknowledgedFee ?? false },
        );
      });
      if (result.outcome === 'conflict') {
        return {
          ok: false,
          code: 'conflict',
          message: 'This appointment can no longer be moved online.',
        };
      }
      return {
        ok: true,
        data: { newAppointmentId: result.newAppointmentId },
      };
    } catch (error) {
      if (error instanceof PolicyViolationBookingError) {
        return bookingFailure(error);
      }
      if (isSlotTaken(error)) {
        const row = owned.row;
        if (!row) {
          return { ok: false, code: 'slot_taken', message: SLOT_TAKEN_MESSAGE };
        }
        let alternatives: { startAt: string }[] = [];
        try {
          const found = await runPrivileged(deps)(async ({ db }) =>
            slotAlternatives(
              { tenantId, db },
              {
                serviceId: row.service_id,
                locationId: row.location_id,
                staffId: parsed.data.staffId ?? row.staff_profile_id,
                startAt: parsed.data.newStartAt,
              },
            ),
          );
          alternatives = found.map((slot) => ({ startAt: slot.startAt }));
        } catch {
          alternatives = [];
        }
        return {
          ok: false,
          code: 'slot_taken',
          message: SLOT_TAKEN_MESSAGE,
          alternatives,
        };
      }
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}
