import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

// No schema is passed yet: there are no tables until the Phase 1 migrations
// land a Drizzle schema. Creating the client is lazy (see getDb), so importing
// this module never connects or reads the environment at import time.
export function createDb(
  databaseUrl: string = process.env.DATABASE_URL ??
    'postgres://postgres@127.0.0.1:5432/bookwise',
) {
  return drizzle(postgres(databaseUrl));
}

export type Db = ReturnType<typeof createDb>;

let singleton: Db | undefined;

export function getDb(): Db {
  singleton ??= createDb();
  return singleton;
}
