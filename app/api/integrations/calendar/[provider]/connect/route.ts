import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import {
  buildAuthorizeUrl,
  CalendarConfigError,
} from '@/lib/integrations/calendar';
import {
  encodeSelection,
  oauthCookieOptions,
  OAUTH_SELECT_COOKIE,
  OAUTH_STATE_COOKIE,
  parseDirection,
  parseProvider,
  redirectUriFor,
  resolveOAuthSession,
  resolveStaffTarget,
} from '../../shared';

// OAuth connect kickoff: GET ?staff=<staffProfileId>&direction=
// import|export|two_way&calendar=<externalCalendarId>. Session +
// own-or-all staff check, then redirect to the provider authorize
// URL with a random state nonce in an httpOnly cookie (selection in
// a second httpOnly cookie for the callback). Unconfigured provider
// answers 503 honestly.

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider: providerRaw } = await params;
  const provider = parseProvider(providerRaw);
  if (!provider) {
    return new Response(JSON.stringify({ error: 'unknown provider' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }

  const session = await resolveOAuthSession();
  if ('error' in session) {
    return session.error;
  }
  const staffParam = request.nextUrl.searchParams.get('staff');
  const target = await resolveStaffTarget(
    session.ctx,
    staffParam && staffParam !== '' ? staffParam : null,
  );
  if ('error' in target) {
    return target.error;
  }

  const state = randomUUID();
  const direction = parseDirection(
    request.nextUrl.searchParams.get('direction'),
  );
  const calendar = request.nextUrl.searchParams.get('calendar');
  let authorizeUrl: string;
  try {
    authorizeUrl = buildAuthorizeUrl(provider, {
      redirectUri: redirectUriFor(request, provider),
      state,
      direction,
    });
  } catch (error) {
    if (error instanceof CalendarConfigError) {
      return new Response(
        JSON.stringify({ error: 'calendar integration not configured' }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      );
    }
    throw error;
  }

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(
    OAUTH_STATE_COOKIE,
    state,
    oauthCookieOptions(),
  );
  response.cookies.set(
    OAUTH_SELECT_COOKIE,
    encodeSelection({
      staffProfileId: target.staffProfileId,
      direction,
      calendarId: calendar && calendar !== '' ? calendar : null,
    }),
    oauthCookieOptions(),
  );
  return response;
}
