#!/usr/bin/env bash
set -euo pipefail
# PGDG apt layout: PG19 binaries are off-PATH in non-login shells.
export PATH="/usr/lib/postgresql/19/bin:$PATH"
# .devcontainer/attach.sh — no setup, no build, only the state.
# Note: the billing API needs the `codespace` scope; without it the count prints `?`.
printf 'Bookwise · node %s · db %s · codespaces alive: %s\n' \
  "$(node -v)" \
  "$(pg_isready -h 127.0.0.1 -q && echo up || echo down)" \
  "$(gh api /user/codespaces --jq 'length' 2>/dev/null || echo '?')"
