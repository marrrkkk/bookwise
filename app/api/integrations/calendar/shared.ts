import { sql } from 'drizzle-orm';
import { resolveContext } from '@/lib/auth/guards';
import type { SessionContext } from '@/lib/auth/session';
import { withPrivileged } from '@/lib/db/privileged';
import { can } from '@/lib/domain/tenancy/permissions';
import type {
  CalendarDirection,
  CalendarProvider,
} from '@/lib/integrations/calendar';

// Shared OAuth-route helpers (connect + callback). The state cookie
// carries a random nonce (CSRF-grade for v1); the selection cookie
// carries the non-secret connect-time choices (staff, direction,
// calendar). Both are httpOnly and short-lived, and the callback
// re-runs the own-or-all authorisation against the session, so a
// tampered selection can only ever target a profile the signed-in
// member is allowed to connect.

export const OAUTH_STATE_COOKIE = 'bw-cal-oauth-state';
export const OAUTH_SELECT_COOKIE = 'bw-cal-oauth-select';
export const OAUTH_COOKIE_PATH = '/api/integrations/calendar';
export const OAUTH_COOKIE_MAX_AGE_SECONDS = 600;

export interface OAuthSelection {
  staffProfileId: string;
  direction: CalendarDirection;
  calendarId: string | null;
}

export function parseProvider(
  value: string,
): CalendarProvider | null {
  return value === 'google' || value === 'microsoft' ? value : null;
}

export function parseDirection(
  value: string | null,
): CalendarDirection {
  return value === 'import' || value === 'two_way' ? value : 'export';
}

export function redirectUriFor(
  request: Request,
  provider: CalendarProvider,
): string {
  const origin = new URL(request.url).origin;
  return `${origin}/api/integrations/calendar/${provider}/callback`;
}

export function encodeSelection(selection: OAuthSelection): string {
  return Buffer.from(JSON.stringify(selection), 'utf8').toString(
    'base64url',
  );
}

export function decodeSelection(
  value: string | undefined,
): OAuthSelection | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    if (typeof parsed.staffProfileId !== 'string' || parsed.staffProfileId === '') {
      return null;
    }
    return {
      staffProfileId: parsed.staffProfileId,
      direction: parseDirection(
        typeof parsed.direction === 'string' ? parsed.direction : null,
      ),
      calendarId:
        typeof parsed.calendarId === 'string' && parsed.calendarId !== ''
          ? parsed.calendarId
          : null,
    };
  } catch {
    return null;
  }
}

export type OAuthSessionResult =
  | { ctx: SessionContext }
  | { error: Response };

export async function resolveOAuthSession(): Promise<OAuthSessionResult> {
  try {
    const ctx = await resolveContext();
    if (!ctx.tenantId || !ctx.memberId) {
      return {
        error: new Response(
          JSON.stringify({ error: 'unauthenticated' }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        ),
      };
    }
    return { ctx };
  } catch {
    return {
      error: new Response(JSON.stringify({ error: 'unauthenticated' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    };
  }
}

export type StaffTargetResult =
  | { staffProfileId: string }
  | { error: Response };

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Own-or-all target resolution on the tenant-pinned privileged
// executor: requested staff (or the caller's own profile), verified
// to exist in this tenant, authorised availability:write:own for
// self / availability:write:all for anyone.
export async function resolveStaffTarget(
  ctx: SessionContext,
  requestedStaffId: string | null,
): Promise<StaffTargetResult> {
  const tenantId = ctx.tenantId as string;
  const resolved = await withPrivileged(async ({ db }) => {
    const profileRows = (await db.execute(sql`
      select id::text as id
        from public.staff_profiles
       where tenant_id = ${tenantId} and member_id = ${ctx.memberId}
       limit 1
    `)) as unknown as Array<{ id: string }>;
    const callerProfileId = profileRows[0]?.id ?? null;
    const targetId = requestedStaffId ?? callerProfileId;
    if (!targetId) {
      return { error: jsonError('no staff profile for this member', 400) };
    }
    const targetRows = (await db.execute(sql`
      select id::text as id
        from public.staff_profiles
       where tenant_id = ${tenantId} and id = ${targetId}
       limit 1
    `)) as unknown as Array<{ id: string }>;
    if (!targetRows[0]) {
      return { error: jsonError('staff profile not found', 404) };
    }
    const role = ctx.role;
    const allowed =
      role !== null &&
      ((targetId === callerProfileId &&
        (can(role, 'availability:write:own') ||
          can(role, 'availability:write:all'))) ||
        (targetId !== callerProfileId &&
          can(role, 'availability:write:all')));
    if (!allowed) {
      return {
        error: jsonError('You can only connect your own calendar', 403),
      };
    }
    return { staffProfileId: targetId };
  });
  return resolved;
}

export function oauthCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: OAUTH_COOKIE_PATH,
    maxAge: OAUTH_COOKIE_MAX_AGE_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  };
}
