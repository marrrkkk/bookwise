// Migration runner (found-02/found-05 mechanisms).
//
// Ledger: private.schema_migrations(filename, checksum, applied_at) records
// every applied file. Re-runs skip applied files after verifying the sha256
// checksum of the file bytes; all applied checksums are verified before
// anything is applied, and a mismatch (edited-after-apply drift) aborts the
// run naming the file. Forward-only: every ledgered filename must still
// exist in the migrations dir (asserted here and in --check mode).
//
// Each file applies in its own transaction (sql.begin + whole-file unsafe)
// and its ledger row inserts inside the same transaction, UNLESS the file
// is nontransactional: a `-- migrate:nontransactional` marker in the first
// 3 lines, or the word CONCURRENTLY anywhere (case-insensitive). Those
// files run statement-by-statement in autocommit — CREATE INDEX
// CONCURRENTLY cannot run inside a transaction block, and a single
// multi-statement query is implicitly transactional, so statements must be
// sent separately. Split limitation: statements are split at semicolons at
// line ends only (naive; no dollar-quoted bodies, no semicolons inside
// string literals) — keep nontransactional files to simple
// one-statement-per-line SQL; function bodies stay in transactional files.
// The ledger row inserts after the last statement; a crash mid-file leaves
// partial DDL unledgered and a re-run retries the whole file.
//
// Migration files come from MIGRATIONS_DIR when set (tests point it at a
// temp dir), else supabase/migrations resolved relative to this script's
// repo root, never the CWD. Connection URL: DATABASE_URL_DIRECT first
// (migrations are superuser work), then DATABASE_URL, then the local
// superuser default — after .env.local loading (scripts/env.mjs).
//
// After applying (and in --check mode, which applies nothing): the found-05
// asserts — the four 0001 extensions exist and every public table has RLS
// enabled — plus ledger consistency (every ledgered filename exists on
// disk; the applied count is reported).
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import './env.mjs';

const DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';
const REQUIRED_EXTENSIONS = ['pgcrypto', 'btree_gist', 'citext', 'pg_trgm'];
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = process.env.MIGRATIONS_DIR
  ? path.resolve(process.env.MIGRATIONS_DIR)
  : path.join(scriptDir, '..', 'supabase', 'migrations');
const checkOnly = process.argv.includes('--check');

// onnotice no-op: re-runs against existing objects otherwise print NOTICE
// noise (extension/schema already-exists notices) to stdout.
const sql = postgres(DATABASE_URL, { onnotice: () => {} });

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

function checksumOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function listMigrations() {
  const names = (await readdir(migrationsDir))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const migrations = [];
  for (const name of names) {
    const bytes = await readFile(path.join(migrationsDir, name));
    migrations.push({ name, bytes, checksum: checksumOf(bytes) });
  }
  return migrations;
}

// The private schema exists from 0001 on real databases; creating it here
// too keeps the runner usable on virgin databases (e.g. test probes that
// run without the real 0001). Harmless where 0001 already made it.
async function ensureLedger() {
  await sql.unsafe('create schema if not exists private');
  await sql.unsafe(
    `create table if not exists private.schema_migrations (
       filename text primary key,
       checksum text not null,
       applied_at timestamptz not null default now()
     )`,
  );
}

// Returns filename → checksum, or null when the ledger table is absent
// (only possible before the first apply run, e.g. --check on a virgin DB).
async function readLedger() {
  const [found] = await sql`
    select to_regclass('private.schema_migrations') as regclass
  `;
  if (!found || found.regclass === null) {
    return null;
  }
  const rows = await sql`
    select filename, checksum from private.schema_migrations
  `;
  return new Map(rows.map((row) => [row.filename, row.checksum]));
}

// Ledgered filenames with no file on disk (deleted after apply = drift).
function missingFromDisk(applied, migrations) {
  const onDisk = new Set(migrations.map((migration) => migration.name));
  return [...applied.keys()].filter((filename) => !onDisk.has(filename)).sort();
}

function isNontransactional(content) {
  const firstLines = content.split('\n').slice(0, 3).join('\n');
  return (
    firstLines.includes('-- migrate:nontransactional') ||
    /concurrently/i.test(content)
  );
}

// Naive split for nontransactional files: a statement ends at a semicolon
// at the end of a line, except inside dollar-quoted bodies ($$…$$), whose
// interior semicolons must not flush. See the header for the documented
// limitation (a literal $$ inside a string would still confuse it).
function splitStatements(content) {
  const statements = [];
  let current = '';
  let inDollarQuote = false;
  for (const line of content.split('\n')) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) {
      inDollarQuote = !inDollarQuote;
    }
    if (!inDollarQuote && /;\s*$/.test(line)) {
      const statement = current.trim();
      if (statement) {
        statements.push(statement);
      }
      current = '';
    }
  }
  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
}

async function applyMigration(migration) {
  const content = migration.bytes.toString('utf8');
  if (isNontransactional(content)) {
    for (const statement of splitStatements(content)) {
      await sql.unsafe(statement);
    }
    await sql`
      insert into private.schema_migrations (filename, checksum)
      values (${migration.name}, ${migration.checksum})
    `;
    return;
  }
  await sql.begin(async (tx) => {
    await tx.unsafe(content);
    await tx`
      insert into private.schema_migrations (filename, checksum)
      values (${migration.name}, ${migration.checksum})
    `;
  });
}

function reportProblems(problems) {
  for (const problem of problems) {
    console.error(`migrate: ${problem}`);
  }
  process.exitCode = 1;
}

async function main() {
  const migrations = await listMigrations();

  if (checkOnly) {
    const problems = await assertFoundation();
    const applied = await readLedger();
    if (applied === null) {
      problems.push(
        'private.schema_migrations ledger missing ' +
          '(run migrate without --check first)',
      );
    } else {
      for (const filename of missingFromDisk(applied, migrations)) {
        problems.push(
          `ledger records ${filename} but it is missing from ${migrationsDir}`,
        );
      }
    }
    if (problems.length > 0) {
      reportProblems(problems);
      return;
    }
    console.log('migrate: extensions and RLS checks passed (found-05)');
    console.log(`migrate: ledger check passed (${applied.size} applied)`);
    return;
  }

  await ensureLedger();
  const applied = (await readLedger()) ?? new Map();

  const missing = missingFromDisk(applied, migrations);
  if (missing.length > 0) {
    for (const filename of missing) {
      console.error(
        `migrate: ledger records ${filename} but it is missing ` +
          `from ${migrationsDir}; aborting`,
      );
    }
    process.exitCode = 1;
    return;
  }

  // Verify every applied file before applying anything: drift on an
  // already-applied migration must not let later files land on top of a
  // diverged schema.
  for (const migration of migrations) {
    const ledgerChecksum = applied.get(migration.name);
    if (ledgerChecksum !== undefined && ledgerChecksum !== migration.checksum) {
      console.error(
        `migrate: checksum mismatch for ${migration.name}: ` +
          `ledger ${ledgerChecksum} != file ${migration.checksum}; ` +
          'aborting, no migrations applied',
      );
      process.exitCode = 1;
      return;
    }
  }

  for (const migration of migrations) {
    if (applied.has(migration.name)) {
      console.log(`migrate: skipped ${migration.name} (already applied)`);
      continue;
    }
    await applyMigration(migration);
    console.log(`migrate: applied ${migration.name}`);
  }

  const problems = await assertFoundation();
  if (problems.length > 0) {
    reportProblems(problems);
    return;
  }
  console.log('migrate: extensions and RLS checks passed (found-05)');
}

try {
  await main();
} finally {
  await sql.end();
}
