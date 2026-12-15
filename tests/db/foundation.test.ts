// Prerequisite: run `npm run db:reset` first (Codespace sequence in the
// Task 3 report). These tests assume a migrated `bookwise` database and do
// not run migrations themselves, except found-05's read-only `--check`.
//
// found-02: migrations apply from zero, twice (controller sequence: db:reset,
// then `node scripts/migrate.mjs` again); the seed runner is idempotent.
// found-03: committed supabase/schema.sql matches the migrated DB.
// found-05: a public table without RLS fails the migration self-check.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { isUuidV7, newId } from '../../lib/db/ids';

// Superuser connection (DDL probe + pg_dump below): DIRECT preferred.
const DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

const sql = postgres(DATABASE_URL);

afterAll(async () => {
  await sql.end();
});

interface CommandResult {
  code: number;
  stdout: string;
  output: string;
}

function run(command: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd: root, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout,
          output: `${stdout}\n${stderr}`,
        });
      },
    );
  });
}

// pg_dump output is compared after dropping comments (`--` lines, which
// cover version banners), `\restrict`/`\unrestrict` lines and blank lines,
// so the snapshot comparison does not churn on pg_dump version noise.
function normalizeSchema(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => {
      const trimmed = line.trimStart();
      return (
        trimmed !== '' &&
        !trimmed.startsWith('--') &&
        !trimmed.startsWith('\\restrict') &&
        !trimmed.startsWith('\\unrestrict')
      );
    });
  return `${lines.join('\n')}\n`;
}

describe('0001 extensions and schemas', () => {
  it('0001 installs pgcrypto, btree_gist, citext and pg_trgm', async () => {
    const rows = await sql<{ extname: string }[]>`
      select extname from pg_extension
    `;
    const names = rows.map((row) => row.extname);
    for (const name of ['pgcrypto', 'btree_gist', 'citext', 'pg_trgm']) {
      expect(names).toContain(name);
    }
  });

  it('0001 creates private schema: public revoked, authenticated granted', async () => {
    const schemas = await sql<{ present: boolean }[]>`
      select exists (
        select 1 from pg_namespace where nspname = 'private'
      ) as present
    `;
    expect(schemas[0]?.present).toBe(true);

    const privileges = await sql<
      {
        public_usage: boolean;
        authenticated_usage: boolean;
      }[]
    >`
      select
        has_schema_privilege('public', 'private', 'USAGE') as public_usage,
        has_schema_privilege('authenticated', 'private', 'USAGE')
          as authenticated_usage
    `;
    expect(privileges[0]?.public_usage).toBe(false);
    expect(privileges[0]?.authenticated_usage).toBe(true);
  });
});

describe('found-05 RLS self-check', () => {
  it('found-05: public table without RLS fails migrate --check', async () => {
    await sql`create table if not exists public._rls_probe (id int)`;
    try {
      const failed = await run('node', ['scripts/migrate.mjs', '--check']);
      expect(failed.code).not.toBe(0);
      expect(failed.output).toContain('_rls_probe');
    } finally {
      await sql`drop table if exists public._rls_probe`;
    }

    const passed = await run('node', ['scripts/migrate.mjs', '--check']);
    expect(passed.code).toBe(0);
  });
});

describe('found-03 schema snapshot', () => {
  it('found-03: supabase/schema.sql matches pg_dump of the migrated DB', async () => {
    const snapshotPath = path.join(root, 'supabase', 'schema.sql');
    if (!existsSync(snapshotPath)) {
      throw new Error(
        'supabase/schema.sql missing: generate it with pg_dump after ' +
          '`npm run db:reset` (see the Task 3 report for the exact command).',
      );
    }

    // PGDG apt layout: pg_dump lives off-PATH in non-login shells.
    const pgDump = existsSync('/usr/lib/postgresql/19/bin/pg_dump')
      ? '/usr/lib/postgresql/19/bin/pg_dump'
      : 'pg_dump';
    const dump = await run(pgDump, [
      '--schema-only',
      '--no-owner',
      '--no-privileges',
      DATABASE_URL,
    ]);
    expect(dump.code, dump.output).toBe(0);

    const committed = readFileSync(snapshotPath, 'utf8');
    expect(normalizeSchema(dump.stdout)).toBe(normalizeSchema(committed));
  });
});

describe('lib/db ids (UUIDv7)', () => {
  it('newId returns UUIDv7-shaped ids, unique over 1000 samples', () => {
    const ids = Array.from({ length: 1000 }, () => newId());
    expect(new Set(ids).size).toBe(1000);
    for (const id of ids) {
      expect(isUuidV7(id)).toBe(true);
    }
  });

  it('isUuidV7 rejects a UUIDv4', () => {
    expect(isUuidV7('550e8400-e29b-41d4-a716-446655440000')).toBe(false);
  });
});
