import './env.mjs';
import postgres from 'postgres';

// The three demo tenants from
// blueprints/05-data/05-indexes-performance-seed.md section 6. Population
// beyond tenants lands with the phases that create those tables (gate P8);
// this Phase 0 runner only upserts the tenants themselves.
export const SEED_TENANTS = [
  { name: 'Acme Barbers', slug: 'acme-barbers', timeZone: 'America/New_York' },
  { name: 'Serene Studio', slug: 'serene-studio', timeZone: 'Asia/Manila' },
  {
    name: 'Northside Clinic',
    slug: 'northside-clinic',
    timeZone: 'Europe/London',
  },
] as const;

const sql = postgres(
  process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/bookwise',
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
      await sql`
        insert into public.tenants (name, slug, timezone)
        values (${tenant.name}, ${tenant.slug}, ${tenant.timeZone})
        on conflict (slug) do update
        set name = excluded.name, timezone = excluded.timezone
      `;
    }
    console.log(`seed: upserted ${SEED_TENANTS.length} tenants`);
  }
} finally {
  await sql.end();
}
