#!/usr/bin/env bash
set -euo pipefail
# PGDG apt layout: PG19 binaries are off-PATH in non-login shells.
export PATH="/usr/lib/postgresql/19/bin:$PATH"
export PGDATA=/workspaces/.pgdata
if [ ! -f "$PGDATA/PG_VERSION" ]; then
  echo "Skipping Postgres start: $PGDATA not initialized yet (scripts/db-init.sh, Task 3)."
  exit 0
fi
pg_ctl status >/dev/null 2>&1 || pg_ctl start -o "-k $PGDATA" -l /tmp/pg.log -w
pg_isready -h 127.0.0.1 -q
echo "Postgres up."
