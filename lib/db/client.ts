import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

// Two pools, two trust levels (03-multi-tenancy-and-authz §4.1):
// - App pool (getDb, DATABASE_URL): connects as a NON-superuser role
//   that is subject to RLS. Locally that is `bookwise_app` (login,
//   granted membership in `authenticated` by scripts/db-init.sh);
//   hosted, it is the pooler connection as the `authenticated` role
//   user. NEVER use the service_role connection here — it bypasses RLS.
// - Direct pool (getDirectDb, DATABASE_URL_DIRECT): superuser locally /
//   service_role direct hosted. Migrations, seed, and the privileged
//   bootstrap path (lib/db/privileged.ts) only.
// No schema is passed yet: there are no Drizzle tables until a later
// phase lands a Drizzle schema. Creating clients is lazy, so importing
// this module never connects or reads the environment at import time.
const APP_DEFAULT_URL = 'postgres://bookwise_app@127.0.0.1:5432/bookwise';
const DIRECT_DEFAULT_URL =
  'postgres://postgres@127.0.0.1:5432/bookwise';

// .env.example ships empty values; empty means unset, not a bad URL.
function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

export function createDb(
  databaseUrl: string = nonEmpty(process.env.DATABASE_URL) ??
    APP_DEFAULT_URL,
) {
  return drizzle(postgres(databaseUrl));
}

export type Db = ReturnType<typeof createDb>;

let appSingleton: Db | undefined;

export function getDb(): Db {
  appSingleton ??= createDb();
  return appSingleton;
}

let directSingleton: Db | undefined;

export function getDirectDb(): Db {
  directSingleton ??= createDb(
    nonEmpty(process.env.DATABASE_URL_DIRECT) ??
      nonEmpty(process.env.DATABASE_URL) ??
      DIRECT_DEFAULT_URL,
  );
  return directSingleton;
}
