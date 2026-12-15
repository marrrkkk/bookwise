#!/usr/bin/env bash
set -euo pipefail

# 1. Node 26 LTS, exactly, from the repository's .nvmrc
source /usr/local/share/nvm/nvm.sh
nvm install "$(cat .nvmrc)"
nvm use "$(cat .nvmrc)"

# 2. Postgres 19 in the container — not Docker-in-Docker (§5)
sudo install -d -o "$USER" /usr/share/postgresql-common
sudo sh -c 'echo "deb https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo $VERSION_CODENAME)-pgdg main" > /etc/apt/sources.list.d/pgdg.list'
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | sudo gpg --dearmor -o /etc/apt/trusted.gpg.d/pgdg.gpg
sudo apt-get update -qq
sudo apt-get install -y -qq postgresql-19 postgresql-contrib-19

# 3. Dependencies, from the lockfile only
npm ci

# 4. Chromium only: 180 MB instead of 600 MB
npx playwright install --with-deps chromium

# 5. The database, if it does not exist yet (Task 3 lands db-init.sh; skip until then)
if [ -f scripts/db-init.sh ]; then
  bash scripts/db-init.sh
else
  echo "Skipping db-init: scripts/db-init.sh not present yet (Task 3)."
fi

# 6. The environment file, with no secrets in the repository
[ -f .env.local ] || cp .env.example .env.local

echo "Ready. Run: npm run db:up && npm run dev"
