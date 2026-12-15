// Client-safe public env (NEXT_PUBLIC_* only). Kept separate from
// lib/config/env.ts so browser bundles never pull the zod server schema
// (its SUPABASE_SERVICE_ROLE_KEY field name tripped the bundle guard in
// client chunks). Next inlines literal process.env.NEXT_PUBLIC_* reads.

export interface PublicEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

let cachedPublicEnv: PublicEnv | undefined;

export function getPublicEnv(): PublicEnv {
  if (cachedPublicEnv !== undefined) {
    return cachedPublicEnv;
  }
  const url = nonEmpty(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (url !== undefined) {
    try {
      new URL(url);
    } catch {
      // Field name only, never the value (same contract as lib/config/env).
      throw new Error(
        'Invalid environment variables: NEXT_PUBLIC_SUPABASE_URL',
      );
    }
  }
  cachedPublicEnv = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmpty(
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  };
  return cachedPublicEnv;
}
