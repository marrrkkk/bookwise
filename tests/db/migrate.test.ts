// found-02 mechanics: the runner is ledgered — a second run applies
// nothing, checksum drift on an applied file aborts naming the file, and a
// nontransactional file (CREATE INDEX CONCURRENTLY) applies outside a
// transaction. The real found-02 gate sequence is `npm run db:reset` then
// `node scripts/migrate.mjs` again on the `bookwise` database (controller
// codespace run); this file proves the same mechanics standalone against
// probe migrations in its own temp database + migrations dir, so no reset
// of the real database is needed. Prereq: Postgres running locally
// (`bash scripts/db-init.sh`); the harness drops/creates
// `bookwise_migrate_test` itself via the maintenance database.
//
// The `it` blocks share harness state and run in declaration order: apply →
// insert row → re-run (skip) → tamper (checksum abort) → --check.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEST_DATABASE_URL =
  'postgres://postgres@127.0.0.1:5432/bookwise_migrate_test';
const MAINTENANCE_URL = 'postgres://postgres@127.0.0.1:5432/postgres';
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

// 0001 is deliberately non-idempotent (`create table` without IF NOT EXISTS):
// re-applying it (the pre-ledger runner behaviour) must fail — that failure
// is the RED this file encodes. Extensions + RLS satisfy found-05.
const PROBE_0001 = `create extension if not exists "pgcrypto";
create extension if not exists "btree_gist";
create extension if not exists "citext";
create extension if not exists "pg_trgm";
create table public.probe (id int primary key);
alter table public.probe enable row level security;
`;

// Nontransactional marker + CONCURRENTLY: must apply statement-by-statement
// in autocommit, never inside sql.begin.
const PROBE_0002 = `-- migrate:nontransactional
create table public.probe2 (id int primary key);
alter table public.probe2 enable row level security;
create index concurrently idx_probe2_id on public.probe2 (id);
`;

const maintenanceSql = postgres(MAINTENANCE_URL);
const testSql = postgres(TEST_DATABASE_URL);
let tmpDir = '';

interface CommandResult {
  code: number;
  stdout: string;
  output: string;
}

function runMigrate(args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      'node',
      ['scripts/migrate.mjs', ...args],
      {
        cwd: root,
        maxBuffer: 10 * 1024 * 1024,
        env: {
          ...process.env,
          DATABASE_URL: TEST_DATABASE_URL,
          DATABASE_URL_DIRECT: TEST_DATABASE_URL,
          MIGRATIONS_DIR: tmpDir,
        },
      },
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

beforeAll(async () => {
  await maintenanceSql`
    drop database if exists bookwise_migrate_test with (force)
  `;
  await maintenanceSql`create database bookwise_migrate_test`;
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'bookwise-migrate-test-'));
  await writeFile(path.join(tmpDir, '0001_probe.sql'), PROBE_0001);
  await writeFile(path.join(tmpDir, '0002_probe.sql'), PROBE_0002);
});

afterAll(async () => {
  await testSql.end();
  try {
    await maintenanceSql`
      drop database if exists bookwise_migrate_test with (force)
    `;
  } finally {
    await maintenanceSql.end();
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }
});

describe('migration runner ledger (found-02 mechanics)', () => {
  it('first run applies both probe migrations', async () => {
    const result = await runMigrate([]);
    expect(result.code, result.output).toBe(0);

    const tables = await testSql<{ tablename: string }[]>`
      select tablename from pg_tables
      where schemaname = 'public' and tablename in ('probe', 'probe2')
      order by tablename
    `;
    expect(tables.map((row) => row.tablename)).toEqual(['probe', 'probe2']);
  }, 30_000);

  it('second run applies none and preserves data', async () => {
    await testSql`insert into public.probe (id) values (1)`;

    const result = await runMigrate([]);
    expect(result.code, result.output).toBe(0);

    const rows = await testSql<{ id: number }[]>`
      select id from public.probe order by id
    `;
    expect(rows.map((row) => row.id)).toEqual([1]);

    const ledger = await testSql<{ count: number }[]>`
      select count(*)::int as count from private.schema_migrations
    `;
    expect(ledger[0]?.count).toBe(2);
  }, 30_000);

  it('checksum tamper on an applied file aborts naming it', async () => {
    const probePath = path.join(tmpDir, '0001_probe.sql');
    const original = await readFile(probePath, 'utf8');
    await writeFile(probePath, `${original}-- tampered after apply\n`);
    try {
      const result = await runMigrate([]);
      expect(result.code).not.toBe(0);
      expect(result.output).toContain('0001_probe.sql');
    } finally {
      await writeFile(probePath, original);
    }
  }, 30_000);

  it('--check passes after apply', async () => {
    const result = await runMigrate(['--check']);
    expect(result.code, result.output).toBe(0);
  }, 30_000);
});
