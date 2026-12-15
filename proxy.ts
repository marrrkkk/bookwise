import { NextResponse, type NextRequest } from 'next/server';
import { isEmbedPath, securityHeaders } from './lib/auth/csp';

// Next 16 renamed middleware to proxy (plan Ruling 7); this root file is the
// single proxy. CSP nonce handling lives here now. Session refresh and tenant
// resolution (Task P6) compose into this same function below — the nonce
// request/response headers set above that hook must survive unchanged.

export function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);

  // P6 insertion point: updateSession(request) refreshes the Supabase session
  // and resolves tenant context headers (x-user-id, x-tenant-id, x-member-id,
  // x-role, x-actor-type). It must strip/overwrite any inbound x-* headers
  // before setting its own, and return the response the CSP headers join.

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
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

export default proxy;

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
