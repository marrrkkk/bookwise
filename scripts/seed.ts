import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import './env.mjs';

// The three demo tenants from
// blueprints/05-data/05-indexes-performance-seed.md section 6. Population
// beyond tenants lands with the phases that create those tables; this
// runner only upserts the tenants themselves. Currencies are
// USD/PHP/GBP (seeded by migration 0002) and time zones must exist in
// public.time_zones (seeded by migration 0022). Connects via
// DATABASE_URL_DIRECT (superuser) when set: seed inserts bypass RLS.
export const SEED_TENANTS = [
  {
    name: 'Acme Barbers',
    slug: 'acme-barbers',
    timeZone: 'America/New_York',
    currency: 'USD',
  },
  {
    name: 'Serene Studio',
    slug: 'serene-studio',
    timeZone: 'Asia/Manila',
    currency: 'PHP',
  },
  {
    name: 'Northside Clinic',
    slug: 'northside-clinic',
    timeZone: 'Europe/London',
    currency: 'GBP',
  },
] as const;

async function main() {
  const sql = postgres(
    process.env.DATABASE_URL_DIRECT ??
      process.env.DATABASE_URL ??
      'postgres://postgres@127.0.0.1:5432/bookwise',
  );
  try {
    const rows = await sql<{ regclass: string | null }[]>`
      select to_regclass('public.tenants') as regclass
    `;
    const [found] = rows;
    if (!found || found.regclass === null) {
      console.log(
        'seed: public.tenants not present yet (Phase 1 schema) — nothing to seed',
      );
    } else {
      for (const tenant of SEED_TENANTS) {
        // The partial unique index uq_tenants__slug is
        // `where deleted_at is null`, so the conflict target must repeat
        // that predicate to match it.
        await sql`
          insert into public.tenants (name, slug, timezone, currency)
          values (${tenant.name}, ${tenant.slug}, ${tenant.timeZone}, ${tenant.currency})
          on conflict (slug) where deleted_at is null do update
          set name = excluded.name, timezone = excluded.timezone, currency = excluded.currency
        `;
      }
      console.log(`seed: upserted ${SEED_TENANTS.length} tenants`);
    }
  } finally {
    await sql.end();
  }
}

// isMain guard: importing SEED_TENANTS must not touch the database.
const entryPoint = process.argv[1];
const isMain =
  entryPoint !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(entryPoint);
if (isMain) {
  await main();
}
