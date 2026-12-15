import { z } from 'zod';

// Environment access (02-tech-stack §5). One module, two trust levels:
// getPublicEnv() is client-safe (NEXT_PUBLIC_* only, inlined by Next);
// getServerEnv()/getServiceRoleKey() throw in the browser. Server fields keep
// their exact env-var names so the lint ban on the SUPABASE_SERVICE_ROLE_KEY
// identifier in app/components (eslint.config.mjs, uiFiles) also catches
// property access like env.SUPABASE_SERVICE_ROLE_KEY — there is no renamed
// alias (e.g. `serviceKey`) for the secret to slip past it under.

// App-role default (matches lib/db/client.ts): DATABASE_URL is the
// RLS-subject connection; DATABASE_URL_DIRECT (superuser) is set by
// scripts/db-init.sh locally and must be set wherever migrations run.
const DEFAULT_DATABASE_URL = 'postgres://bookwise_app@127.0.0.1:5432/bookwise';
const DEFAULT_APP_URL = 'http://localhost:3000';

export interface PublicEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}

export interface ServerEnv extends PublicEnv {
  DATABASE_URL: string;
  DATABASE_URL_DIRECT: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  APP_URL: string;
}

function assertServerSide(): void {
  if (typeof window !== 'undefined') {
    throw new Error(
      'Server environment variables must not be accessed in the browser; use getPublicEnv().',
    );
  }
}

// .env.example ships empty values and Next passes them through as empty
// strings; here empty means unset, not a malformed URL.
function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

function urlValue(message: string) {
  return z.string().refine((value) => {
    try {
      new URL(value);
      return true;
    } catch {
      return false;
    }
  }, message);
}

const publicEnvSchema = z.object({
  // Optional this phase: hosted Supabase is not provisioned yet. The P6
  // supabase clients are where these values become required in practice.
  NEXT_PUBLIC_SUPABASE_URL: urlValue('must be a valid URL').optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
});

const serverEnvSchema = publicEnvSchema.extend({
  // URL-validated (G3): a malformed DATABASE_URL fails at boot with the
  // field name only, never the value. Empty still means unset (default).
  DATABASE_URL: urlValue('must be a valid URL').default(DEFAULT_DATABASE_URL),
  // URL-validated when present (M5); absent still falls back to
  // DATABASE_URL in parseServerEnv below.
  DATABASE_URL_DIRECT: urlValue('must be a valid URL').optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  APP_URL: urlValue('must be a valid URL').default(DEFAULT_APP_URL),
});

// Field names only — never values, so secrets cannot reach error output.
function toInvalidEnvError(error: z.ZodError): Error {
  const fields = error.issues.map((issue) => issue.path.join('.'));
  return new Error(`Invalid environment variables: ${fields.join(', ')}`);
}

function parseServerEnv(): ServerEnv {
  const result = serverEnvSchema.safeParse({
    DATABASE_URL: nonEmpty(process.env.DATABASE_URL),
    DATABASE_URL_DIRECT: nonEmpty(process.env.DATABASE_URL_DIRECT),
    NEXT_PUBLIC_SUPABASE_URL: nonEmpty(process.env.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmpty(
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
    SUPABASE_SERVICE_ROLE_KEY: nonEmpty(process.env.SUPABASE_SERVICE_ROLE_KEY),
    APP_URL: nonEmpty(process.env.APP_URL),
  });
  if (!result.success) {
    throw toInvalidEnvError(result.error);
  }
  const parsed = result.data;
  return {
    ...parsed,
    DATABASE_URL_DIRECT: parsed.DATABASE_URL_DIRECT ?? parsed.DATABASE_URL,
  };
}

let cachedServerEnv: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  assertServerSide();
  cachedServerEnv ??= parseServerEnv();
  return cachedServerEnv;
}

export function getServiceRoleKey(): string | undefined {
  assertServerSide();
  return getServerEnv().SUPABASE_SERVICE_ROLE_KEY;
}

let cachedPublicEnv: PublicEnv | undefined;

export function getPublicEnv(): PublicEnv {
  if (cachedPublicEnv !== undefined) {
    return cachedPublicEnv;
  }
  const result = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: nonEmpty(process.env.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmpty(
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  });
  if (!result.success) {
    throw toInvalidEnvError(result.error);
  }
  cachedPublicEnv = result.data;
  return cachedPublicEnv;
}
