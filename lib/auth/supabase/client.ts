import { createBrowserClient } from '@supabase/ssr';
import { requireSupabasePublicConfig } from './config';

// Browser supabase client: singleton-ish (one cached instance per page
// load) so components share one auth state listener set. Publishable
// anon key only — the service-role key must never reach this module.
// Throws at call time when supabase env is unconfigured (G3).
type BrowserSupabaseClient = ReturnType<typeof createBrowserClient>;

let cached: BrowserSupabaseClient | undefined;

export function createSupabaseBrowserClient(): BrowserSupabaseClient {
  if (!cached) {
    const { url, anonKey } = requireSupabasePublicConfig();
    cached = createBrowserClient(url, anonKey);
  }
  return cached;
}
