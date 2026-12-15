create extension if not exists "pgcrypto";
create extension if not exists "btree_gist";
create extension if not exists "citext";
create extension if not exists "pg_trgm";
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;
