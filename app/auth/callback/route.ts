import { NextResponse, type NextRequest } from 'next/server';
import { safeNextPath } from '@/lib/auth/redirect';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';

// OAuth / magic-link / confirmation handler (no UI): exchange the
// provider code for a session via the auth port (server client sets
// the session cookies), then redirect to the validated next (default
// /app). Missing code or a failed exchange -> /login?error=auth.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const next = safeNextPath(request.nextUrl.searchParams.get('next'));
  const loginError = new URL('/login?error=auth', request.nextUrl.origin);

  if (!code) {
    return NextResponse.redirect(loginError);
  }

  // The port factory throws when Supabase env is unconfigured (G3),
  // and the exchange can throw on network/provider failure — every
  // throw lands on the same error redirect as a returned error.
  let error: string | null;
  try {
    ({ error } = await createSupabaseAuthPort().exchangeCodeForSession(
      code,
    ));
  } catch {
    return NextResponse.redirect(loginError);
  }
  if (error) {
    return NextResponse.redirect(loginError);
  }

  return NextResponse.redirect(new URL(next, request.nextUrl.origin));
}
