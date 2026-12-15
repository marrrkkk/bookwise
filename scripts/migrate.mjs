import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/bookwise';
const REQUIRED_EXTENSIONS = ['pgcrypto', 'btree_gist', 'citext', 'pg_trgm'];
const root = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(root, '..', 'supabase', 'migrations');
const checkOnly = process.argv.includes('--check');

const sql = postgres(DATABASE_URL);

// found-05 mechanism: every public table must have RLS enabled, and the
// four 0001 extensions must exist. Returns problem descriptions (empty = ok).
async function assertFoundation() {
  const problems = [];

  const extensionRows = await sql`
    select extname from pg_extension
  `;
  const present = new Set(extensionRows.map((row) => row.extname));
  for (const name of REQUIRED_EXTENSIONS) {
    if (!present.has(name)) {
      problems.push(`missing extension ${name}`);
    }
  }

  const tableRows = await sql`
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
    order by c.relname
  `;
  for (const row of tableRows) {
    problems.push(`public.${row.relname} has RLS disabled (found-05)`);
  }

  return problems;
}

async function main() {
  if (!checkOnly) {
    const files = (await readdir(migrationsDir))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const content = await readFile(path.join(migrationsDir, file), 'utf8');
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
      });
      console.log(`migrate: applied ${file}`);
    }
  }

  const problems = await assertFoundation();
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`migrate: ${problem}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log('migrate: extensions and RLS checks passed (found-05)');
}

try {
  await main();
} finally {
  await sql.end();
}
