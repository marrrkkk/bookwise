import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { supabasePublicConfig } from './config';

// Session refresh for the proxy (canonical @supabase/ssr middleware
// pattern): bind a server client to the REQUEST cookies, call
// auth.getUser() — never getSession(), which trusts unverified cookie
// contents — and return the user plus the response carrying any rotated
// session cookies. The proxy copies those cookies onto its final
// response (G6) so refresh is never lost in composition.
//
// Unconfigured supabase (local dev before hosted provisioning, G3):
// returns a null user and a pass-through response instead of throwing,
// so placeholder pages still boot. Callers gate on env explicitly here
// rather than catching the factory error per request.
export interface SessionUser {
  id: string;
  email: string | null;
}

export interface UpdateSessionResult {
  user: SessionUser | null;
  response: NextResponse;
}

export async function updateSession(
  request: NextRequest,
): Promise<UpdateSessionResult> {
  const config = supabasePublicConfig();
  if (!config) {
    return { user: null, response: NextResponse.next({ request }) };
  }

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const { data } = await supabase.auth.getUser();
  const user: SessionUser | null = data.user
    ? { id: data.user.id, email: data.user.email ?? null }
    : null;
  return { user, response: supabaseResponse };
}
