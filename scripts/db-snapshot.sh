#!/usr/bin/env bash
set -euo pipefail

# Regenerate supabase/schema.sql from the migrated database (found-03 compares
# normalized dumps, so the per-dump \restrict token churn is harmless).
export PATH="/usr/lib/postgresql/19/bin:$PATH"

mkdir -p supabase
pg_dump --schema-only --no-owner --no-privileges \
  "${DATABASE_URL:-postgres://postgres@127.0.0.1:5432/bookwise}" \
  > supabase/schema.sql

echo "Snapshot written to supabase/schema.sql"
