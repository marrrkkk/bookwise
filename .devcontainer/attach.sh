#!/usr/bin/env bash
set -euo pipefail
# .devcontainer/attach.sh — no setup, no build, only the state.
# Note: the billing API needs the `codespace` scope; without it the count prints `?`.
printf 'Bookwise · node %s · db %s · codespaces alive: %s\n' \
  "$(node -v)" \
  "$(pg_isready -q && echo up || echo down)" \
  "$(gh api /user/codespaces --jq 'length' 2>/dev/null || echo '?')"
