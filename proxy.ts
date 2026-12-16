import { NextResponse, type NextRequest } from 'next/server';
import { mergeSetCookiesIntoHeader } from './lib/auth/cookies';
import { isEmbedPath, securityHeaders } from './lib/auth/csp';
import { listMembershipsForUser } from './lib/auth/memberships';
import { resolveSessionContext } from './lib/auth/session';
import { updateSession } from './lib/auth/supabase/middleware';
import {
  TENANT_COOKIE_MAX_AGE_SECONDS,
  TENANT_COOKIE_NAME,
  shouldPersistTenantCookie,
} from './lib/auth/tenant-resolution';

// Next 16 renamed middleware to proxy (plan Ruling 7); this root file is
// the single proxy. Composition order per request:
//   1. strip inbound trusted headers, set x-nonce (P2)
//   2. updateSession: verify + refresh the supabase session (getUser)
//   3. unauthenticated on a protected path -> redirect /login?next=…
//   4. tenant resolution (authenticated, non-public-auth paths only):
//      memberships from the DB -> active tenant -> trusted x-* headers
//      + bw-tenant cookie (public auth paths skip this, M4; x-user-id is
//      still set for a verified user there — N1)
//   5. final NextResponse.next carrying the mutated request headers
//      (rotated session cookies merged into its cookie header, I3),
//      the session response's rotated cookies, and the CSP headers.
//
// Matcher (G1/M4): excludes static assets by extension-at-end (never any
// dotted path — slugs with dots inside a segment must still match) plus
// _next internals and favicon.ico. The lookahead sits at path start, so
// the _next/favicon alternatives are anchored to the first segments as
// far as matcher syntax allows. /auth/callback, /api/* and
// /.well-known/* always match (the well-known carve-out keeps
// /.well-known/*.txt|json routed through the proxy).
export const PROXY_MATCHER_SOURCE =
  '/((?!_next/static|_next/image|favicon\\.ico|(?!\\.well-known/).*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2?|txt|xml|json|map|js|css|pdf)$).*)';

export const PROXY_MATCHER: string[] = [PROXY_MATCHER_SOURCE];

// Headers only the proxy may set (03 §4.1): inbound copies are deleted
// before anything is resolved, so a client can never inject them.
const TRUSTED_HEADERS = [
  'x-nonce',
  'x-user-id',
  'x-tenant-id',
  'x-member-id',
  'x-role',
  'x-actor-type',
] as const;

// Pure (I4b): clone incoming headers with every trusted x-* removed;
// unrelated headers pass through untouched, the input is not mutated.
export function stripTrustedHeaders(headers: Headers): Headers {
  const stripped = new Headers(headers);
  for (const header of TRUSTED_HEADERS) {
    stripped.delete(header);
  }
  return stripped;
}

// N1 (P7): a verified user gets x-user-id on EVERY matched path —
// including public-auth paths where tenant resolution is skipped — so
// guards.resolveContext() can identify the user there (e.g. /reset-password
// after the recovery-link session). Tenant/member/role headers stay
// skipped on those paths. No user => no header (any inbound copy was
// already stripped above).
export function setVerifiedUserHeader(
  headers: Headers,
  userId: string | null,
): Headers {
  if (userId) {
    headers.set('x-user-id', userId);
  }
  return headers;
}

function isProtectedPath(pathname: string): boolean {
  return pathname === '/app' || pathname.startsWith('/app/');
}

// Public auth paths (M4): strip + nonce + session refresh + CSP still
// run, but DB tenant resolution is skipped — a DB outage must never 500
// /login for an already signed-in user, and no tenant headers are set.
// Exact matches for the listed pages; prefix matches for
// /invite/<token> and /auth/* (callback). /login-evil is NOT public.
export const PUBLIC_AUTH_PATHS = [
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
] as const;

export function isPublicAuthPath(pathname: string): boolean {
  return (
    (PUBLIC_AUTH_PATHS as readonly string[]).includes(pathname) ||
    pathname.startsWith('/invite/') ||
    pathname.startsWith('/auth/') ||
    // Phase 8 P6: the /me client portal is tenant-scoped by its slug
    // segment, not by membership — DB tenant resolution is skipped
    // exactly like the public auth screens, while the verified-user
    // x-user-id header above still identifies the session (N1) so
    // the /me handlers can claim/link by the verified email.
    pathname === '/me' ||
    pathname.startsWith('/me/')
  );
}

function applySecurityHeaders(
  response: NextResponse,
  request: NextRequest,
  nonce: string,
): NextResponse {
  const headers = securityHeaders({
    nonce,
    isDev: process.env.NODE_ENV !== 'production',
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    allowFraming: isEmbedPath(request.nextUrl.pathname),
  });
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
  return response;
}

// Session refresh must survive composition (G6): every cookie the
// updateSession response accumulated is copied onto the final response.
function copySessionCookies(from: NextResponse, to: NextResponse): void {
  for (const cookie of from.headers.getSetCookie()) {
    to.headers.append('set-cookie', cookie);
  }
}

export async function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const requestHeaders = stripTrustedHeaders(request.headers);
  requestHeaders.set('x-nonce', nonce);

  const { user, response: sessionResponse } = await updateSession(request);

  if (!user && isProtectedPath(request.nextUrl.pathname)) {
    const loginUrl = new URL('/login', request.nextUrl.origin);
    loginUrl.searchParams.set(
      'next',
      request.nextUrl.pathname + request.nextUrl.search,
    );
    const redirect = NextResponse.redirect(loginUrl);
    copySessionCookies(sessionResponse, redirect);
    return applySecurityHeaders(redirect, request, nonce);
  }

  let tenantCookieValue: string | null = null;
  let clearTenantCookie = false;
  // N1: verified-user identity is set before the tenant-resolution skip,
  // so guards can authenticate the user on public-auth paths too.
  setVerifiedUserHeader(requestHeaders, user?.id ?? null);
  // Public auth paths skip DB tenant resolution entirely (M4): no tenant
  // headers, no bw-tenant writes — strip/nonce/refresh/CSP already done.
  if (user && !isPublicAuthPath(request.nextUrl.pathname)) {
    const currentCookie =
      request.cookies.get(TENANT_COOKIE_NAME)?.value ?? null;
    const ctx = await resolveSessionContext(
      {
        getUser: async () => user,
        listMemberships: listMembershipsForUser,
      },
      {
        tenantParam: request.nextUrl.searchParams.get('tenant'),
        cookieTenantId: currentCookie,
      },
    );
    if (ctx.tenantId) {
      requestHeaders.set('x-tenant-id', ctx.tenantId);
    }
    if (ctx.memberId) {
      requestHeaders.set('x-member-id', ctx.memberId);
    }
    if (ctx.role) {
      requestHeaders.set('x-role', ctx.role);
    }
    if (ctx.actorType) {
      requestHeaders.set('x-actor-type', ctx.actorType);
    }
    // Persist the choice only on an explicit ?tenant= switch or a change
    // from the cookie the browser already sent (G6).
    if (
      shouldPersistTenantCookie({
        tenantId: ctx.tenantId,
        source: ctx.tenantSource,
        currentCookie,
      })
    ) {
      tenantCookieValue = ctx.tenantId;
    }
    // Signed in but no active tenant resolved (deactivated everywhere,
    // tenant deleted, sign-out of all memberships): clear any stale
    // bw-tenant cookie so the next request does not resurrect it (M2).
    if (!ctx.tenantId) {
      clearTenantCookie = true;
    }
  }

  // Same-request propagation (I3): merge the session response's rotated
  // Set-Cookie pairs into the downstream request cookie header (new
  // values win) so downstream code reads the fresh tokens in THIS
  // request. Together with copying the same cookies onto the response
  // for the browser (below), this closes the stale-token window;
  // full runtime proof remains the hosted milestone.
  const sessionCookies = sessionResponse.headers.getSetCookie();
  if (sessionCookies.length > 0) {
    requestHeaders.set(
      'cookie',
      mergeSetCookiesIntoHeader(requestHeaders.get('cookie'), sessionCookies),
    );
  }

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  copySessionCookies(sessionResponse, response);
  if (tenantCookieValue) {
    response.cookies.set(TENANT_COOKIE_NAME, tenantCookieValue, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: TENANT_COOKIE_MAX_AGE_SECONDS,
      secure: process.env.NODE_ENV === 'production',
    });
  } else if (clearTenantCookie) {
    response.cookies.set(TENANT_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      secure: process.env.NODE_ENV === 'production',
    });
  }
  return applySecurityHeaders(response, request, nonce);
}

export default proxy;

// config.matcher must be a string LITERAL array: Next statically analyses
// this export at build time and cannot resolve a reference to
// PROXY_MATCHER (build fails codespace-proven). Keep the literal below
// identical to PROXY_MATCHER_SOURCE above — proxy-matcher.test.ts pins
// the two together against drift.
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|(?!\\.well-known/).*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2?|txt|xml|json|map|js|css|pdf)$).*)',
  ],
};
