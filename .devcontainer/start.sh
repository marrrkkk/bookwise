#!/usr/bin/env bash
set -euo pipefail
export PGDATA=/workspaces/.pgdata
pg_ctl status >/dev/null 2>&1 || pg_ctl start -l /tmp/pg.log -w
pg_isready -q
echo "Postgres up."
