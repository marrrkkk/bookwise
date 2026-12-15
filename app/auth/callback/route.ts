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

  const { error } = await createSupabaseAuthPort().exchangeCodeForSession(
    code,
  );
  if (error) {
    return NextResponse.redirect(loginError);
  }

  return NextResponse.redirect(new URL(next, request.nextUrl.origin));
}
