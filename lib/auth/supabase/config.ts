import { getPublicEnv } from '@/lib/config/public';

// Shared publishable-config read for the three supabase client factories
// (server / browser / middleware). Kept next/headers-free so the browser
// client and the proxy can import it.
//
// Requiredness (G3): the env schema keeps these fields optional so local
// dev without a hosted project still boots placeholder pages — the proxy
// skips session refresh gracefully when unconfigured. The factories are
// where the values become required in practice: require* throws a clear
// error at call time instead of silently falling back to localhost.
// Boot-refusal for missing supabase env (tech-stack §5) arrives with
// hosted provisioning, when the values stop being optional.
export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
}

export function supabasePublicConfig(): SupabasePublicConfig | null {
  let url: string | undefined;
  let anonKey: string | undefined;
  try {
    const env = getPublicEnv();
    url = env.NEXT_PUBLIC_SUPABASE_URL;
    anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  } catch {
    // Present-but-invalid (M5): the env schema rejected a value that was
    // actually set (in practice NEXT_PUBLIC_SUPABASE_URL failing URL
    // validation). That is a deployment misconfiguration, distinct from
    // the absent-unconfigured branch below — fail loud at factory time
    // with the variable named, never the value echoed.
    throw new Error(
      'Invalid supabase public env: NEXT_PUBLIC_SUPABASE_URL must be a valid URL',
    );
  }
  if (!url || !anonKey) {
    return null;
  }
  return { url, anonKey };
}

export function requireSupabasePublicConfig(): SupabasePublicConfig {
  const config = supabasePublicConfig();
  if (!config) {
    throw new Error(
      'Supabase env not configured: NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_ANON_KEY',
    );
  }
  return config;
}
