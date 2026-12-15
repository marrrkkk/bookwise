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
  if not exists (select 1 from pg_roles where rolname = 'bookwise_app') then
    execute 'create role bookwise_app login';
  end if;
end $$;
-- App pool role (Phase 1 P5): login + membership in authenticated, so
-- the app connection is RLS-subject and `set local role authenticated`
-- is legal. Re-granting membership is a no-op; safe every run.
grant authenticated to bookwise_app;
SQL

# DEV/CI-ONLY Supabase auth shim — NEVER on hosted Supabase, where the real
# auth schema exists. Vanilla PG19 has no auth schema, but migration 0003's
# authz helpers reference auth.uid(). The shim provides a minimal
# auth.users table and auth.uid() reading the app.user_id GUC (hosted
# auth.uid() reads the JWT instead). Guarded on the auth schema being
# absent, so re-runs no-op cleanly once the shim exists. Also applied to
# template1: db-reset.sh drops and recreates bookwise AFTER running this
# script, and a database created from template1 inherits the shim — a
# bookwise-only shim would be destroyed by the reset before migrations run.
apply_auth_shim() {
  psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d "$1" <<'SQL'
create extension if not exists citext;
do $$
begin
  if not exists (select 1 from information_schema.schemata where schema_name = 'auth') then
    execute 'create schema auth';
    execute 'create table auth.users (id uuid primary key, email citext)';
    execute $shim$create function auth.uid() returns uuid language sql stable as 'select nullif(current_setting(''app.user_id'', true), '''')::uuid'$shim$;
  end if;
end $$;
SQL
}
apply_auth_shim template1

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
# No-op when bookwise inherited the shim from template1 (the fresh-DB case).
apply_auth_shim bookwise

# Ensure .env.local carries the split connection URLs (Phase 1 P5):
# DATABASE_URL is the RLS-subject app role (bookwise_app locally);
# DATABASE_URL_DIRECT is the superuser URL for migrations/seed/privileged.
# Each is filled only when unset/empty, except DATABASE_URL also migrates
# a Phase-0 `postgres`-user value to bookwise_app; any other custom
# non-empty value is preserved. Never touch other keys.
APP_DATABASE_URL_VALUE='postgres://bookwise_app@127.0.0.1:5432/bookwise'
DIRECT_DATABASE_URL_VALUE='postgres://postgres@127.0.0.1:5432/bookwise'
if [ ! -f .env.local ]; then
  cp .env.example .env.local
fi

# $1 = key, $2 = value, $3 = 'yes' to also replace a postgres-user value.
ensure_db_url() {
  local key="$1" value="$2" migrate_postgres="$3"
  local current='' userinfo='' url_user=''
  if grep -q "^${key}=[^[:space:]]" .env.local; then
    if [ "$migrate_postgres" = 'yes' ]; then
      current=$(grep "^${key}=" .env.local | head -n 1 | cut -d= -f2- || true)
      userinfo=$(printf '%s' "$current" | sed -n 's|^[a-zA-Z][a-zA-Z0-9+.-]*://\([^@/]*\)@.*|\1|p')
      url_user="${userinfo%%:*}"
      if [ "$url_user" = 'postgres' ]; then
        sed -i "s|^${key}=.*|${key}=${value}|" .env.local
      fi
    fi
  elif grep -q "^${key}=" .env.local; then
    sed -i "s|^${key}=.*|${key}=${value}|" .env.local
  else
    printf '%s=%s\n' "$key" "$value" >> .env.local
  fi
}
ensure_db_url DATABASE_URL "$APP_DATABASE_URL_VALUE" yes
ensure_db_url DATABASE_URL_DIRECT "$DIRECT_DATABASE_URL_VALUE" no

echo "Postgres ready on 127.0.0.1:5432, database bookwise."
