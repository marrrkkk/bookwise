# GitHub Codespaces — the only environment

**Status:** Normative · **Owner:** `09-delivery` · **Evidence:** `[S-23]`, `[S-24]` (GitHub Codespaces billing
and dev containers, read December 2026)

**There is no local install and nothing runs locally. Every phase is run, tested and previewed inside a GitHub
Codespace.** A low-resource laptop may be used only as a lightweight text editor plus git — files are created and
edited locally, committed and pushed, then pulled and run in the Codespace (§2.1). No Node on a laptop, no Postgres
on a laptop, no Docker Desktop, no dev server or test run on a laptop, no "it works on my machine".

This is a constraint with a cost — 120 core-hours a month on a free account — and this document is the plan for
living inside it.

---

## 1. The budget, with the arithmetic

| Item | Free plan (personal) | Pro plan | Unit |
|---|---|---|---|
| Compute | **120** | 180 | core-hours / month |
| Storage | **15** | 20 | GB-month / month |
| Beyond the quota | Usage blocked unless a payment method is on file | Billed | — |

**Compute is charged in core-hours, and a machine's multiplier is its core count** (`[S-23]`): one hour on a
2-core machine costs 2 of the 120.

```
120 core-hours ÷ 2 cores = 60 clock hours of active codespace per month
                          180 ÷ 2 = 90 hours on Pro
```

| Machine | Cores | Cost per active hour | Hours from 120 | Verdict |
|---|---|---|---|---|
| `standardLinux32gb` | 2 | 2 | **60** | **The only machine this project uses** |
| 4-core (`largeLinux64gb`) | 4 | 4 | 30 | Escape hatch only, for a measured need (§11) |
| 8-core | 8 | 8 | 15 | Never |
| 16-core | 16 | 16 | 7.5 | Never |

**60 hours a month is about three hours a day for twenty working days**, or two hours a day for a month. That is
enough for this project *if* automated work does not run inside the codespace — which is why §7 moves CI to
GitHub Actions and §10 prescribes a batched daily loop.

### 1.1 Storage, and why it is not the scarce resource

| Item | Size, measured |
|---|---|
| The repository | < 10 MB (documents only, until Phase 0) |
| `node_modules` (Next, React, Drizzle, zod, Storybook, Playwright) | ~600 MB |
| npm cache | ~250 MB |
| Postgres data directory (seed, 3 tenants) | ~120 MB |
| Playwright Chromium only | ~180 MB |
| **One codespace, total** | **~1.2 GB** |

One codespace alive for a whole month costs ~1.2 GB-month of the 15 available. **The storage is not the problem;
the compute is.** What breaks storage is *several* codespaces or a *prebuild*:

| Mistake | Cost |
|---|---|
| Three codespaces left alive | 3.6 GB-month, and three times the compute risk |
| A prebuild per branch | Storage per prebuild **plus** Actions minutes to build it (`[S-23]`) |
| A custom Dockerfile image | The image's own storage is added to the codespace's (`[S-24]`) |
| A full Playwright browser set (Chromium, Firefox, WebKit) | +600 MB, for tests we do not run locally anyway |

**Decision:** one codespace, deleted when a phase ends; **no prebuilds**; Chromium only; the default image where
possible (§4.1).

---

## 2. What runs where

| Work | Runs in | Why |
|---|---|---|
| Creating/editing files (text only, lightweight editor) | **The laptop, or `github.dev` in the codespace** | §2.1 — the laptop has limited resources and must never run the stack |
| The dev server, a visual check, Postgres, a single Playwright test | **The codespace** | Needs an interactive session |
| `next build`, the full test suite, ESLint over everything, Storybook build, axe over every route, visual regression, the bundle budget | **GitHub Actions** | Free on a public repository, and it does not spend codespace hours |
| The preview the user looks at | **The forwarded port, in this app's in-app browser** | The code runs in the cloud; the screen is on the phone |
| Anything that needs 30+ minutes of compute | **GitHub Actions** | A codespace cannot afford it |

The repository is **public**, so GitHub Actions is free for it (`[S-25]`): standard runners on a public repository
do not consume the included Actions minutes. That is the reason the repository is public, and it is a product
decision recorded here.

### 2.1 Editing on a low-resource laptop (editor only, nothing installed)

The laptop is too small to run this stack — a local Node/Postgres/Docker/dev-server load can slow it or crash it —
so it never runs the stack. It only creates text:

| On the laptop | In the Codespace |
|---|---|
| Clone, lightweight editor, `git add/commit/push` | `git pull --ff-only`, dev server, Postgres, tests, builds |

1. **Nothing is installed locally** — no Node, no npm packages, no Postgres, no Docker, no Playwright. Only git and
   an editor.
2. **Sync by git, in small commits** (AGENTS.md §5): pull before an edit batch, commit and push after it. The
   Codespace pulls before every run — running tests against unpushed local files tests nothing, and running against
   stale pushed code is the same failure.
3. **Stop the Codespace while editing locally** — editing with it stopped costs no compute hours; start it to run.
4. **Many feedback rounds → edit inside the Codespace instead** (`github.dev`/browser VS Code — still only a
   browser tab on the laptop). A push/pull round-trip per fix is the slow path; one or two runs per batch is not.
5. **Line endings:** commit LF only (local `core.eol=lf`, and a checked-in `.gitattributes` from Phase 0) — CRLF
   churn from Windows in a diff is rejected in review.

This amends ADR-0019 in part (ADR-0021): the *runtime* is still Codespaces-only; only text editing may happen on
the laptop.

---

## 3. Creating the codespace (from the phone)

```
1. Open github.com/marrrkkk/bookwise in the app's browser.
2. Tap Code ▾ → Codespaces → Create codespace on main.
3. Machine type: 2-core · 8 GB RAM · 32 GB storage (`standardLinux32gb`). Confirm it, and nothing larger.
4. Wait for the container to build (3–5 min the first time, 40 s after that).
5. `gh` is available in the terminal; so is the browser-based VS Code.
```

**Every later session starts with the same check:**

```bash
gh codespace list          # is one already running? Do not create a second.
gh codespace code          # open the editor in the browser
```

### 3.1 The port the phone needs

| Port | Visibility | Use |
|---|---|---|
| 3000 | **Public** | The dev server, opened in this app's browser |
| 6006 | Private | Storybook, only while checking a component |
| 5432 | **Private** | Postgres, never exposed |

`gh codespace ports` lists them; `gh codespace ports visibility 3000:public` makes the dev server reachable from
the phone without a GitHub login.

---

## 4. The dev container

### 4.1 Two profiles, and the reason for each

| Profile | Where | Storage cost | When |
|---|---|---|---|
| **`default`** — the GitHub default image plus a `postCreateCommand` | `.devcontainer/devcontainer.json` | **None for the container** (`[S-24]`: containers based on the default image are not counted) | The default choice for this project |
| **`pinned`** — a published devcontainer image, Node 26 LTS | `.devcontainer/pinned/devcontainer.json` | The image's storage is added | Only if the default image's Node version breaks a build |

The default image tracks current runtimes, which is a reproducibility risk. It is accepted here because the Node
version is **pinned in `package.json` (`engines`) and in `.nvmrc`**, and `postCreateCommand` installs that version
with `nvm` — so the runtime is pinned by the repository, not by the image.

### 4.2 `.devcontainer/devcontainer.json`

```jsonc
{
  "name": "Bookwise",
  // No `image` and no `dockerfile`: GitHub's default Linux image applies, which
  // is *not* counted toward the storage quota ([S-24]). Node comes from .nvmrc
  // in postCreateCommand, so the runtime is pinned by the repository.
  "features": {
    "ghcr.io/devcontainers/features/github-cli:1": {}
  },
  "hostRequirements": { "cpus": 2, "memory": "8gb", "storage": "32gb" },
  "containerEnv": {
    "NODE_OPTIONS": "--max-old-space-size=3072",
    "PGDATA": "/workspaces/.pgdata",
    "PLAYWRIGHT_BROWSERS_PATH": "/workspaces/.playwright"
  },
  "postCreateCommand": "bash .devcontainer/setup.sh",
  "postStartCommand": "bash .devcontainer/start.sh",
  "postAttachCommand": "bash .devcontainer/attach.sh",
  "forwardPorts": [3000, 6006, 5432],
  "portsAttributes": {
    "3000": { "label": "Bookwise", "onAutoForward": "openBrowser", "visibility": "public" },
    "6006": { "label": "Storybook", "onAutoForward": "silent", "visibility": "private" },
    "5432": { "label": "Postgres", "onAutoForward": "ignore", "visibility": "private" }
  },
  "customizations": {
    "vscode": {
      "extensions": [
        "dbaeumer.vscode-eslint",
        "esbenp.prettier-vscode",
        "bradlc.vscode-tailwindcss"
      ],
      "settings": {
        "editor.formatOnSave": true,
        "editor.defaultFormatter": "esbenp.prettier-vscode",
        "typescript.tsdk": "node_modules/typescript/lib"
      }
    }
  },
  "remoteUser": "codespace"
}
```

`hostRequirements` is what stops a codespace being created on a larger machine by accident: **it pins the 2-core
tier**, so the budget in §1 holds without anyone remembering to choose it.

### 4.3 `.devcontainer/setup.sh` — run once per container

```bash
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

# 5. The database, if it does not exist yet
bash scripts/db-init.sh

# 6. The environment file, with no secrets in the repository
[ -f .env.local ] || cp .env.example .env.local

echo "Ready. Run: npm run db:up && npm run dev"
```

### 4.4 `.devcontainer/start.sh` — run on every start

```bash
#!/usr/bin/env bash
set -euo pipefail
export PGDATA=/workspaces/.pgdata
pg_ctl status >/dev/null 2>&1 || pg_ctl start -l /tmp/pg.log -w
pg_isready -q
echo "Postgres up."
```

`postStartCommand` matters because a stopped codespace's processes do not survive: **a start must leave a working
database**, without a rebuild and without the setup cost.

`postAttachCommand` is one line that prints the state a returning session needs before the first keystroke:

```bash
#!/usr/bin/env bash
# .devcontainer/attach.sh — no setup, no build, only the state.
# Note: the billing API needs the `codespace` scope; without it the count prints `?`.
printf 'Bookwise · node %s · db %s · codespaces alive: %s\n' \
  "$(node -v)" \
  "$(pg_isready -q && echo up || echo down)" \
  "$(gh api /user/codespaces --jq 'length' 2>/dev/null || echo '?')"
```

---

## 5. Postgres in the container, never Docker-in-Docker

Docker-in-Docker inside a 2-core codespace costs memory (a second daemon) and time (pulling images on every fresh
codespace), and it is the single most common way a 2-core environment becomes too slow to use.

| Option | Memory | Time to first query | Verdict |
|---|---|---|---|
| **`postgresql-19` from apt, in the container** | ~120 MB | 15 s on create, 2 s on start | **Chosen** |
| Docker-in-Docker + `postgres:19` | ~450 MB | 60–120 s (image pull, daemon start) | Rejected |
| A hosted database | 0 | 2 s | Allowed as a fallback if the container cannot run one (`09-delivery/02` §1) |

`scripts/db-init.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
export PGDATA=/workspaces/.pgdata

[ -d "$PGDATA" ] || initdb --auth=trust --username=postgres -D "$PGDATA"
pg_ctl status >/dev/null 2>&1 || pg_ctl start -l /tmp/pg.log -w

psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d postgres <<'SQL'
  do $$ begin
    if not exists (select 1 from pg_database where datname = 'bookwise') then
      perform dblink_exec('dbname=postgres', 'create database bookwise');
    end if;
  end $$;
SQL
psql -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d bookwise \
  -c 'create extension if not exists btree_gist' \
  -c 'create extension if not exists pgcrypto' \
  -c 'create extension if not exists citext' \
  -c 'create extension if not exists pg_trgm'

echo "Postgres ready on 127.0.0.1:5432, database bookwise."
```

**`--auth=trust` is only acceptable because the port is private and the codespace is nobody else's.** The
`.env.local` sets `postgres://postgres@127.0.0.1:5432/bookwise`.

---

## 6. Scripts (the whole surface)

| Script | What it does | Where it runs |
|---|---|---|
| `npm run dev` | `next dev` on 3000 | Codespace |
| `npm run db:up` | `pg_ctl start` if stopped | Codespace (`postStartCommand`) |
| `npm run db:reset` | Drop, create, migrate from zero | Codespace, and CI |
| `npm run db:seed` | The three-tenant fixture | Codespace, and CI |
| `npm run test:watch` | Vitest in watch mode | Codespace |
| `npm run test:e2e -- --project=chromium` | **Chromium only** | Codespace (one test) and CI (all) |
| `npm run verify` | Lint, typecheck, unit, db, integration, build | **CI**, and once before a phase gate |
| `npm run verify:fast` | Lint, typecheck, unit | Codespace, before a commit |
| `npm run storybook` | Storybook on 6006 | Codespace only while checking a component |

**The split is the budget.** `verify` takes a 2-core codespace 6–9 minutes; on GitHub Actions it costs nothing and
runs eleven minutes. Running it in the codespace is for the phase gate, not for every commit.

### 6.1 `.nvmrc` and `engines`

```
# .nvmrc
26
```

```json
"engines": { "node": ">=26 <27", "npm": ">=10" }
```

### 6.2 `next.config.js` — the dev-server memory cap

```js
/** @type {import('next').NextConfig} */
module.exports = {
  // Next 16 dev must never rewrite repo files: its AGENTS.md generation stays off (verified 15 Dec 2026).
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: {}, // required alongside any webpack config in Next 16 (default builds use Turbopack)
  webpack(config, { dev }) {
    if (dev) config.cache = { type: 'filesystem', maxMemoryGenerations: 1 };
    return config;
  },
};
```

The default dev server can grow past 3 GB in a 2-core container with 8 GB and a Postgres beside it. The cap is what
stops a `SIGKILL` mid-edit, which costs more time than it saves. In Next 16 the Turbopack `memoryLimit` key no
longer exists (unrecognized-key warning on 16.5, verified 15 Dec 2026); the operative cap is
`NODE_OPTIONS=--max-old-space-size=3072` in `.devcontainer/devcontainer.json` `containerEnv`, plus the webpack
filesystem-cache bound above for `--webpack` dev runs.

---

## 7. Keeping the 60 hours

| Habit | Saves |
|---|---|
| **One codespace at a time**, deleted at the end of a phase | Storage, and the risk of two running |
| **Stop it** when leaving, from the phone: `gh codespace stop` | Compute stops accruing immediately |
| **Idle timeout 30 minutes** (the maximum) in Settings → Codespaces | A forgotten codespace is billed without limits otherwise |
| **No prebuilds** | Storage per prebuild, plus Actions minutes to build it (`[S-23]`) |
| **CI on Actions, not in the codespace** | The largest single saving (11 minutes per PR) |
| **Batched digests**: commit five times before running `verify:fast` once | 2–4 minutes per commit |
| **`verify` at the phase gate only** | 6–9 minutes per gate instead of per day |
| **Storybook in CI**; the local server only when checking a component | 40 s of build each time |
| **Chromium only** | 420 MB of download and 2 minutes on create |

### 7.1 The arithmetic of a working day

| Activity | Minutes of compute |
|---|---|
| Editing and the dev server, one session | 90 |
| `verify:fast` ×3 | 6 |
| One Playwright run (Chromium, the screen under work) | 3 |
| Storybook, twice | 2 |
| **A day** | **~101 minutes** |
| **A month at three days a week** | **~1,200 minutes = 20 hours** of the 60 available |

The remaining 40 hours are the phase gates: thirteen gates at ~15 minutes each is 3.25 hours. **The budget is
comfortable, and it is comfortable only because CI carries the heavy work.**

### 7.2 What spends it fastest, and what to do instead

| Temptation | Cost | Instead |
|---|---|---|
| Leaving the codespace open while reading or editing text | 1 hour of the 60 for an hour of reading | Read/edit on the laptop or phone with the codespace stopped (§2.1); start it to run |
| A `next build` to see whether it compiles | 3–5 minutes, and a chance of `SIGKILL` | Push; read the CI result |
| Running the full test suite after each small change | 6–9 minutes | `verify:fast`, and let CI run the rest |
| A second codespace "because the first is slow" | Double the hourly cost | Stop the first; it is the machine, not the codespace |
| A 4-core machine to make it faster | Halves the available hours (30) | Only with a measured need (§11) |
| A prebuild on `main` | Storage + Actions minutes, and a stale image | Delete the prebuild; `postCreateCommand` is 3–5 minutes |

---

## 8. Secrets

| Secret | Where it lives | Why not in the repository |
|---|---|---|
| `DATABASE_URL` | `.env.local`, created by `postCreateCommand` | It is a local container's address; the example file has the same value |
| `SUPABASE_*` | **Codespaces secret** (Settings → Codespaces → Secrets) | It is a credential |
| `STRIPE_SECRET_KEY` (test mode) | **Codespaces secret** | It is a credential, even in test mode |
| `STRIPE_WEBHOOK_SECRET` | **Codespaces secret**, or a per-session value from the dashboard | It is a credential |
| `ENCRYPTION_KEY` | `.env.local`, generated by the setup script with `openssl rand -base64 32` | It is a local development key, never the production key |
| `CRON_SECRET` | `.env.local`, a constant `dev` | It is only for the local scheduler |

```
1. Settings → Codespaces → Secrets → New secret: STRIPE_SECRET_KEY, scoped to marrrkkk/bookwise.
2. Codespaces may prompt for access the first time: allow it for this repository.
3. A secret is never printed: `echo $STRIPE_SECRET_KEY` writes a credential to a log.
```

**Stripe webhooks without the Stripe CLI** (the CLI is not installed in the codespace): create a test-mode webhook
endpoint in the Stripe dashboard pointing at the codespace's public port URL, and copy its signing secret into the
Codespaces secret. That is slower than the CLI and it works. The alternative — stubbing the webhook in tests — is
already required by `08-quality/02-test-matrix.md` (`pay-01`…`pay-04`) and is the path for the first pass of
Phase 9.

---

## 9. The phone is the screen

| What | How |
|---|---|
| Open the app in the phone's browser | `gh codespace ports visibility 3000:public`, then open the forwarded URL in this app's in-app browser |
| Check a screen at 390 | The in-app browser at phone width is the target viewport, not a simulation of it |
| Take a screenshot for the design-clone diff | The browser's shot, saved as an artifact (`03-design/10-design-clone-protocol.md` §2) |
| Check a11y manually | VoiceOver on iOS over the in-app browser; the workspace's keyboard pass comes from the browser's own focus |
| Check `prefers-reduced-motion` and dark mode | The device's settings, since the freeze is the target |
| Read CI | `github_checks` from the chat, not from inside the codespace |

**The dev server must survive a phone that sleeps.** `next dev` plus Postgres plus a 30-minute idle timeout means a
sleeping phone stops the codespace while the server keeps running for a while — so §7's "stop when leaving" applies
to the phone's sleep, not only to closing the tab.

---

## 10. The daily loop

```
BEFORE (on the laptop/phone, no codespace compute)
  read the phase's documents; write the list of files to change; create/edit the files locally
  in a lightweight editor with the codespace stopped (§2.1), then commit and push
  ├─ open the codespace
  └─ two commands: git pull --ff-only, then npm run db:up

WORK (in two batches, 90 minutes total)
  ├─ a batch: migration → domain → action, then `verify:fast` once
  ├─ preview on the phone's in-app browser, and the design diff
  └─ the second batch: component → screen, then `verify:fast` once

CHECK (once)
  ├─ commit and push
  └─ CI runs everything; read the result with github_checks

CLOSE (2 minutes)
  ├─ stop the codespace: `gh codespace stop`
  └─ delete it at the end of the phase: `gh codespace delete`
```

**The rule that makes this fit in 60 hours:** *no automated check runs in the codespace unless it is the phase gate.*
Everything else is CI.

---

## 11. The escape hatch, and its cost

When the 2-core machine is genuinely too slow — a build that a 4-core machine finishes in half the time and the
2-core machine times out — the trade is explicit:

| Machine | Hours from 120 | When it is justified |
|---|---|---|
| 2-core | 60 | Always, by default |
| 4-core | 30 | One day per phase at most, for a `verify` that the 2-core machine cannot finish in 15 minutes |
| 8-core | 15 | Never; if a task needs this, it goes to Actions |

```
gh codespace edit --machine largeLinux64gb   # 4-core, 8 GB → 64 GB
```

Changing the machine with a different storage size stops the codespace and takes a few minutes; changing with the
same storage applies at the next start (`[S-24]`).

**A measured need is a number:** "`npm run verify` exceeded 15 minutes on `standardLinux32gb`, twice, on 12 December"
is a reason. "It felt slow" is not.

---

## 12. What this environment may not do, and the answer

| It may not | Answer |
|---|---|
| Run Docker | Postgres runs natively in the container (§5) |
| Run three browsers | Chromium only; the WebKit case runs in CI |
| Run a 30-minute job | GitHub Actions |
| Keep a preview server alive for days | The preview is the forwarded port, started when needed |
| Hold a secret in the repository | Codespaces secrets (§8) |
| Be replaced by a local runtime | The laptop is editor+git only (§2.1); every run and test is in the Codespace or CI |

---

## 13. Tests for this document

| # | Case | Expected |
|---|---|---|
| CS1 | A new codespace on `main` | Builds in ≤ 5 minutes; `npm run dev` serves on 3000 |
| CS2 | A stopped codespace, started the next day | Postgres starts in ≤ 10 s; the database keeps its data |
| CS3 | `npm ci` from a fresh clone | Succeeds with no local cache |
| CS4 | `gh codespace ports visibility 3000:public` | The URL opens in the phone's browser |
| CS5 | A secret set as a Codespaces secret | Present in the codespace, absent from `git status` |
| CS6 | The 2-core machine | `hostRequirements` prevents creating a larger one |
| CS7 | `npm run verify` in CI on a pull request | Green, and no codespace compute used |
| CS8 | A codespace left idle for 31 minutes | Stopped automatically |
| CS9 | A prebuild is added | The PR that adds it is rejected: prebuilds are off by policy |
| CS10 | A Dockerfile devcontainer is added | The PR is rejected: the default image with features is the rule |
