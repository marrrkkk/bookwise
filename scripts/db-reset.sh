#!/usr/bin/env bash
set -euo pipefail
# PGDG apt layout: PG19 binaries are off-PATH in non-login shells.
export PATH="/usr/lib/postgresql/19/bin:$PATH"
export PGDATA=/workspaces/.pgdata

# db-init first: cluster up, dblink, Supabase-compatible roles
# (authenticated/anon/service_role — migration 0001 grants to them) and
# .env.local. The bookwise database it (re)creates is dropped below anyway.
bash scripts/db-init.sh

psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'bookwise' and pid <> pg_backend_pid()" >/dev/null
psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres \
  -c 'drop database if exists bookwise'
psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres \
  -c 'create database bookwise'

# Fresh database: migration 0001 installs the extensions itself.
node scripts/migrate.mjs
echo "Database bookwise reset and migrated from zero."
