import { NextResponse, type NextRequest } from 'next/server';
import { isEmbedPath, securityHeaders } from './lib/auth/csp';
import { listMembershipsForUser } from './lib/auth/memberships';
import { resolveSessionContext } from './lib/auth/session';
import { updateSession } from './lib/auth/supabase/middleware';
import {
  TENANT_COOKIE_MAX_AGE_SECONDS,
  TENANT_COOKIE_NAME,
} from './lib/auth/tenant-resolution';

// Next 16 renamed middleware to proxy (plan Ruling 7); this root file is
// the single proxy. Composition order per request:
//   1. strip inbound trusted headers, set x-nonce (P2)
//   2. updateSession: verify + refresh the supabase session (getUser)
//   3. unauthenticated on a protected path -> redirect /login?next=…
//   4. tenant resolution (authenticated only): memberships from the DB
//      -> active tenant -> trusted x-* headers + bw-tenant cookie
//   5. final NextResponse.next carrying the mutated request headers,
//      the session response's rotated cookies, and the CSP headers.
//
// Matcher (G1): excludes static assets by extension-at-end (never any
// dotted path — slugs with dots inside a segment must still match) plus
// _next internals and favicon.ico. /auth/callback, /api/* and
// /.well-known/* always match (the well-known carve-out keeps
// /.well-known/*.txt|json routed through the proxy).
export const PROXY_MATCHER_SOURCE =
  '/((?!_next/static|_next/image|favicon.ico|(?!\\.well-known/).*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml|json|map)$).*)';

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

function isProtectedPath(pathname: string): boolean {
  return pathname === '/app' || pathname.startsWith('/app/');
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
  const requestHeaders = new Headers(request.headers);
  for (const header of TRUSTED_HEADERS) {
    requestHeaders.delete(header);
  }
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
  if (user) {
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
    if (ctx.userId) {
      requestHeaders.set('x-user-id', ctx.userId);
    }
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
      ctx.tenantId &&
      (ctx.tenantSource === 'param' || ctx.tenantId !== currentCookie)
    ) {
      tenantCookieValue = ctx.tenantId;
    }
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
    '/((?!_next/static|_next/image|favicon.ico|(?!\\.well-known/).*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml|json|map)$).*)',
  ],
};
