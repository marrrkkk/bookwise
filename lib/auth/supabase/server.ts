import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { requireSupabasePublicConfig } from './config';

// Server-only supabase client (Server Components, server actions, route
// handlers): cookies via next/headers getAll/setAll per the @supabase/ssr
// App Router pattern. The service-role key is never used here — this
// client carries only the publishable anon key and the caller's session
// cookies. Throws at call time when supabase env is unconfigured (G3).
export async function createSupabaseServerClient() {
  const { url, anonKey } = requireSupabasePublicConfig();
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot write cookies; the proxy's
          // updateSession refresh (lib/auth/supabase/middleware.ts) is
          // what rotates them. Swallow per ssr docs.
        }
      },
    },
  });
}
