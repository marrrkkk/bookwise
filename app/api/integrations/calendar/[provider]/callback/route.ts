import { Temporal } from 'temporal-polyfill';
import { NextResponse, type NextRequest } from 'next/server';
import { withPrivileged } from '@/lib/db/privileged';
import { BookingError } from '@/lib/domain/booking/errors';
import { connectCalendar } from '@/lib/domain/sync/service';
import {
  createCalendarPort,
  CalendarConfigError,
} from '@/lib/integrations/calendar';
import {
  decodeSelection,
  oauthCookieOptions,
  OAUTH_SELECT_COOKIE,
  OAUTH_STATE_COOKIE,
  parseProvider,
  redirectUriFor,
  resolveOAuthSession,
  resolveStaffTarget,
} from '../../shared';

// OAuth callback: verify the state cookie, exchange the code via
// the provider port, pick the calendar (explicit choice, else
// primary, else first), connect through the sync domain
// (encrypted tokens, watch + first pull for importing directions),
// and land back on the integrations settings page.

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider: providerRaw } = await params;
  const provider = parseProvider(providerRaw);
  if (!provider) {
    return jsonError('unknown provider', 404);
  }

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const cookieState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!code || !state || !cookieState || state !== cookieState) {
    return jsonError('invalid oauth state', 403);
  }
  const selection = decodeSelection(
    request.cookies.get(OAUTH_SELECT_COOKIE)?.value,
  );
  if (!selection) {
    return jsonError('missing oauth selection', 400);
  }

  const session = await resolveOAuthSession();
  if ('error' in session) {
    return session.error;
  }
  const target = await resolveStaffTarget(
    session.ctx,
    selection.staffProfileId,
  );
  if ('error' in target) {
    return target.error;
  }

  let port;
  try {
    port = createCalendarPort(provider);
  } catch (error) {
    if (error instanceof CalendarConfigError) {
      return jsonError('calendar integration not configured', 503);
    }
    throw error;
  }

  const tokens = await port.exchangeCode(
    code,
    redirectUriFor(request, provider),
  );
  const calendars = await port.listCalendars(tokens.accessToken);
  const chosen =
    calendars.find((c) => c.id === selection.calendarId) ??
    calendars.find((c) => c.primary) ??
    calendars[0];
  if (!chosen) {
    return jsonError('no calendar available for this account', 400);
  }
  const tokenExpiresAtISO =
    tokens.expiresInSeconds > 0
      ? Temporal.Now.instant()
          .add({ seconds: tokens.expiresInSeconds })
          .toString()
      : null;

  const tenantId = session.ctx.tenantId as string;
  try {
    await withPrivileged(async ({ db }) =>
      connectCalendar(
        { tenantId, db },
        {
          staffProfileId: target.staffProfileId,
          provider,
          externalCalendarId: chosen.id,
          accountEmail: null,
          direction: selection.direction,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          tokenExpiresAtISO,
        },
        port,
      ),
    );
  } catch (error) {
    if (error instanceof BookingError) {
      return jsonError(error.message, 409);
    }
    throw error;
  }

  const response = NextResponse.redirect(
    new URL('/app/settings/integrations?connected=1', request.url),
  );
  response.cookies.set(OAUTH_STATE_COOKIE, '', {
    ...oauthCookieOptions(),
    maxAge: 0,
  });
  response.cookies.set(OAUTH_SELECT_COOKIE, '', {
    ...oauthCookieOptions(),
    maxAge: 0,
  });
  return response;
}
