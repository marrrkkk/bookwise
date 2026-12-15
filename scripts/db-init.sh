#!/usr/bin/env bash
set -euo pipefail
# PGDG apt layout: PG19 binaries are off-PATH in non-login shells.
export PATH="/usr/lib/postgresql/19/bin:$PATH"
export PGDATA=/workspaces/.pgdata

[ -f "$PGDATA/PG_VERSION" ] || initdb --auth=trust --username=postgres -D "$PGDATA"
pg_ctl status >/dev/null 2>&1 || pg_ctl start -o "-k $PGDATA" -l /tmp/pg.log -w

# dblink is required by the create-database call below (postgresql-contrib-19).
# The Supabase-compatible roles are bootstrapped here because vanilla PG19 has
# none, while migration 0001 grants to authenticated/service_role; db-reset.sh
# runs this script first so the roles exist before migrations are applied.
psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres <<'SQL'
create extension if not exists dblink;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'create role authenticated nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'create role service_role nologin';
  end if;
end $$;
SQL

psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres <<'SQL'
  do $$ begin
    if not exists (select 1 from pg_database where datname = 'bookwise') then
      perform dblink_exec('host=127.0.0.1 dbname=postgres user=postgres', 'create database bookwise');
    end if;
  end $$;
SQL
psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d bookwise \
  -c 'create extension if not exists btree_gist' \
  -c 'create extension if not exists pgcrypto' \
  -c 'create extension if not exists citext' \
  -c 'create extension if not exists pg_trgm'

# Ensure .env.local carries DATABASE_URL; never overwrite a non-empty value.
DATABASE_URL_VALUE='postgres://postgres@127.0.0.1:5432/bookwise'
if [ ! -f .env.local ]; then
  cp .env.example .env.local
fi
if grep -q '^DATABASE_URL=[^[:space:]]' .env.local; then
  :
elif grep -q '^DATABASE_URL=' .env.local; then
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=$DATABASE_URL_VALUE|" .env.local
else
  printf 'DATABASE_URL=%s\n' "$DATABASE_URL_VALUE" >> .env.local
fi

echo "Postgres ready on 127.0.0.1:5432, database bookwise."
