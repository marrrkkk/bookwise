# Bookwise Phase 0 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phase 0 foundation per `blueprints/09-delivery/01-phases.md` Phase 0 — devcontainer environment, exact-pinned toolchain, design tokens + contrast verification, Postgres-in-container with migration 0001, minimal Next.js app + Storybook + CI — proven by running `verify` inside a GitHub Codespace.

**Architecture:** Spec-first, phase-gated (MASTERPROMPT §4.1). Environment first, tokens second, database third, app shell last (MASTERPROMPT §7). All runtime/test/build work happens in Codespaces or GitHub Actions; the local laptop is editor+git only (ADR-0021, `09-delivery/04-codespaces.md` §2.1).

**Tech Stack:** Next.js 16 (App Router), React 19.3, TypeScript 6.0.3 (ADR-0022: latest <6.1 — typescript-eslint peer range; 7.0.2 blocked), Tailwind CSS v4 (`@theme` tokens), Node 26 LTS, PostgreSQL 19 in-container, Drizzle ORM, ESLint flat config + typescript-eslint, Prettier, Vitest, Storybook 11, Playwright (Chromium only).

**Spec:** `MASTERPROMPT.md` §2.2 reading list (items 8–15), `blueprints/09-delivery/01-phases.md` Phase 0, `blueprints/08-quality/02-test-matrix.md` §1, `blueprints/08-quality/04-definition-of-done.md` §2.

## Global Constraints

- Version floors are the latest checked 15 Dec 2026 (`04-architecture/02-tech-stack.md` §1, ADR-0021); every dependency pinned **exactly** (no `^`) in `package.json`, `package-lock.json` committed.
- Nothing is installed or run on the laptop. Implementers create/edit files only; controller commits, pushes, and runs every command in the Codespace via `gh codespace ssh`. (Ruling recorded in SDD ledger.)
- Codespace: one only, 2-core `standardLinux32gb` pinned by `hostRequirements`; **no prebuilds, no custom Dockerfile image**; Postgres runs in the container (apt `postgresql-19`), never Docker-in-Docker; Chromium is the only Playwright browser.
- `npm run verify` runs in CI, not the codespace, except once at this phase gate (`09-delivery/04-codespaces.md` §7).
- Vocabulary from `01-product/domain-glossary.md` only: appointment (record), booking (act), client, user, member, visit, service, slot (computed, never stored), schedule view.
- Time: `timestamptz` UTC at rest; `Temporal` only — `Date` banned in `lib/domain` and `lib/format` (lint-enforced from this phase).
- Money: integer minor units (`bigint *_minor`) only, never float/numeric/money types.
- Design: tokens only — no literal colours, no arbitrary Tailwind values (lint-enforced); every value from `03-design/02`–`04`.
- DB conventions (`05-data/01-conventions.md`): `snake_case` plural tables, singular columns; `tenant_id uuid not null references tenants(id) on delete cascade` on tenant-owned tables; `created_at` everywhere, `updated_at` via trigger only; migrations forward-only `NNNN_<verb>_<subject>.sql`, one concern each.
- Commits: small, Conventional Commits, verified before commit (AGENTS.md §5). `.env` never committed; `.env.example` only.

## Review Focus

- Windows laptop edits introducing CRLF churn — diff must be LF-only (`.gitattributes` in Task 1).
- Codespace testing stale code — every test run starts with `git pull --ff-only` in the codespace.
- Latest-major incompatibilities composing badly at scaffold (TypeScript 7 × Next 16 × ESLint 10 × Storybook 11) — Task 1's check is `npm ci` + lint + typecheck green before anything builds on it.
- Contrast script passing pairs that §8 of `02-tokens-color.md` does not list — script asserts exactly the §8 pairs, no more used as text.
- Migration 0001 applied on a dirty database masking errors — Task 3 test always runs against a fresh `db:reset`.

---

### Task 1: Dev environment + toolchain config

**Files:**
- Create: `.devcontainer/devcontainer.json`, `.devcontainer/setup.sh`, `.devcontainer/start.sh`, `.devcontainer/attach.sh` (verbatim structure from `09-delivery/04-codespaces.md` §4.2–4.4, with Node 26 / PostgreSQL 19)
- Create: `.nvmrc` (`26`), `.gitattributes` (`* text=auto eol=lf`), `.env.example` (keys from `02-tech-stack.md` §5, no values), `.gitignore` (node_modules, .env.local, .pgdata, .playwright, coverage, .superpowers)
- Create: `package.json` (exact pins at researched latest: next 16.5.1, react/react-dom 19.3.1, typescript 6.0.3 (ADR-0022) + typescript-eslint 8.76.0, tailwindcss/@tailwindcss/postcss 4.3.5, eslint 9.39.5 (ADR-0023), eslint-plugin-jsx-a11y 6.10.2, prettier 3.10.3, husky 9.1.7, zod 4.6.7, vitest 5.1.2, @playwright/test 1.66.0, storybook 11.0.5 + `@storybook/addon-*` at matching 11.x, drizzle-orm 0.45.4, drizzle-kit 0.31.11, postgres driver latest-at-scaffold pinned), `tsconfig.json` (strict, paths `@/*`), `eslint.config.mjs` (flat; custom rules below), `.prettierrc`
- Create: `vitest.config.ts` (node env, alias @/)
- Test: `tests/lint/` fixtures named by matrix ID — `found-08` arbitrary Tailwind value fails, `found-09` literal hex fails, `found-10` icon-only button without `aria-label` fails, `found-11` `input[type=email]` without `autocomplete` fails, `found-12` `new Date()` in `lib/domain` fails, `found-13` `lib/db` import outside allow-list fails. D7 additionally: money maths outside `lib/domain/money` fails (custom rule, `T6`); service-role key guard is `found-07` bundle grep in Task 4 CI.

**Interfaces:**
- Produces: scripts `dev`, `db:up`, `db:reset`, `db:seed`, `lint`, `typecheck`, `format:check`, `contrast`, `test`, `test:watch`, `test:e2e`, `verify:fast`, `verify`, `storybook` — every later task and the Codespace loop call these names.

- [ ] **Step 1:** Write ESLint rule fixtures first (one passing + one failing file per rule: `Date` in lib/domain, arbitrary value class, hex colour in component).
- [ ] **Step 2:** In Codespace (after controller push): `gh codespace ssh -c bookwise -- 'npm ci'` — expected FAIL before `eslint.config.mjs` rules exist (fixtures lint dirty).
- [ ] **Step 3:** Implement devcontainer files (copy §4.2 JSON and §4.3/4.4 scripts from `04-codespaces.md`, Node 26 + `postgresql-19`), configs, exact pins.
- [ ] **Step 4:** Codespace: `git pull --ff-only && npm ci && npm run lint && npm run typecheck` — expected PASS, fixtures behave (good passes, bad fails).
- [ ] **Step 5:** Commit `chore(env): add devcontainer and pinned toolchain`.

### Task 2: Design tokens + contrast verification

**Files:**
- Create: `styles/tokens.css` — Tailwind v4 reset block from `02-tokens-color.md` §2; layer-1 palettes (brand/neutral OKLCH both modes §3.1–3.2, functional six-token sets §3.3 — subtle ≈96%/24% L ≤0.030 C, border ≈86%/35% ≤0.060 C at each hue with solid/text from §3.3 table; data-1..8 §3.4); layer-3 semantic tokens light (§4.1–4.5) + dark remap (§5) via CSS variables so no component needs `dark:` for colour; typography `@theme` verbatim from `03-typography.md` §8; spacing/breakpoints/radius/shadows from `04-spacing-layout-grid.md` §1/§3/§6/§7.
- Create: `scripts/verify-contrast.ts` — parse OKLCH values from `tokens.css`, convert OKLab→linear sRGB→relative luminance (WCAG 2.x), compute every pair in `02-tokens-color.md` §8 for light+dark, fail below required (4.5 text / 3.0 focus ring & control boundary per §8.1); emit committed matrix (path per `08-quality/01-testing-strategy.md` §6 — implementer reads it) `docs/contrast-matrix.md`.
- Test: `tests/unit/contrast.test.ts` (`found-06`) asserting the §8 ratios within ±0.1 of the doc's printed values and that regenerated matrix output matches the committed file.

**Interfaces:**
- Consumes: Task 1 scripts (`contrast`).
- Produces: `styles/tokens.css` consumed by `app/layout.tsx` (Task 4) and Storybook (Task 4).

- [ ] **Step 1:** Write `contrast.test.ts` with §8 expected ratios (15.8, 7.0, 6.4, 5.1, 5.6, …) — fails before tokens/script exist.
- [ ] **Step 2:** Codespace: `npm run contrast` — expected FAIL (no tokens.css).
- [ ] **Step 3:** Implement `tokens.css` (all values verbatim from the three token docs) and `verify-contrast.ts`.
- [ ] **Step 4:** Codespace: `npm run contrast && npm test -- contrast` — expected PASS; committed matrix matches script output (`git diff --exit-code` on the matrix after regeneration).
- [ ] **Step 5:** Commit `feat(design): add token system with verified contrast matrix`.

### Task 3: Postgres-in-container + migration 0001 + lib/db

**Files:**
- Create: `scripts/db-init.sh` (extends/inits `PGDATA`, creates `bookwise` DB + extensions `btree_gist`, `pgcrypto`, `citext`, `pg_trgm` — body from `04-codespaces.md` §5 with `postgresql-19` paths), `scripts/db-reset.sh` (drop/create/migrate from zero), `scripts/db-up.sh` if needed by `db:up` script (pg_ctl start if stopped, per `start.sh`).
- Create: `supabase/migrations/0001_extensions_and_schemas.sql` — exact content: 4 `create extension if not exists` + `private` schema create/revoke/grant (from `02-schema-core.sql` head, per subagent extract §3).
- Create: `lib/db/client.ts` (Drizzle client over the `postgres` driver, `DATABASE_URL` from env, no connection at import time in tests), `lib/db/ids.ts` (UUIDv7 generator per `01-conventions.md` §2), `lib/db/index.ts` (barrel for lib/db only — no global barrel).
- Test: `tests/db/foundation.test.ts` — `found-02` (all migrations apply from zero, twice; seed runner idempotent), `found-03` (committed `schema.sql` snapshot matches migrated DB — generate/commit `supabase/schema.sql` here), `found-05` (a public table added without RLS fails the migration self-check — implement the check as a migration-runner assertion now; it bites from Phase 1 tables onward). Plus assert 0001 extensions + `private` schema/grants after `db:reset`.
- Create: `scripts/seed.ts` — deterministic idempotent runner holding the §6 fixture definitions (three tenants: Acme Barbers `America/New_York`, Serene Studio `Asia/Manila`, Northside Clinic `Europe/London`). Ruling: fixture *population* needs Phase 1+ tables, so Phase 0 seed executes only against tables that exist and is re-run idempotently; full population is verified by gate P8 in the phase that lands the last table it touches. Runner must never error on an empty schema.

**Interfaces:**
- Consumes: Task 1 `db:up`/`db:reset` scripts.
- Produces: `createDb()`/`db` client + `newId()` used by every later phase; migration runner convention (apply `supabase/migrations/*.sql` in filename order — drizzle-kit generate is input, `.sql` is the artefact).

- [ ] **Step 1:** Write `tests/db/0001.test.ts` — fails before migration exists.
- [ ] **Step 2:** Codespace: `npm run db:reset && npm test -- 0001` — expected FAIL (extensions missing).
- [ ] **Step 3:** Implement scripts + 0001 + `lib/db/`.
- [ ] **Step 4:** Codespace: fresh `npm run db:reset` (drop DB first) then test — expected PASS; second stop/start keeps data (`pg_ctl` restart, `CS2` case from `04-codespaces.md` §13).
- [ ] **Step 5:** Commit `feat(db): add Postgres-in-container scripts and migration 0001`.

### Task 4: App shell + Storybook + CI workflow

**Files:**
- Create: `next.config.ts` (or `.js` per Next 16 convention — implementer verifies; content: standalone output, memory cap from `04-codespaces.md` §6.2 adapted to the installed Next version's API), `app/layout.tsx` (Inter + JetBrains Mono via `next/font/google` wired to `--font-sans`/`--font-mono`, `lang` from locale, imports `styles/tokens.css`), `app/page.tsx` (minimal placeholder naming the thing that succeeded — honest copy per MASTERPROMPT §3.7, no marketing invention), `styles/globals.css` if needed beyond tokens.
- Create: `.storybook/main.ts`, `.storybook/preview.ts` (imports `styles/tokens.css`; light + dark decorators/backgrounds).
- Create: `.github/workflows/ci.yml` — Phase 0 subset of `09-delivery/02-environments-ci-deployment.md` §2: setup (`npm ci` cached by lockfile hash) → static (eslint, tsc, prettier --check) → contrast diff → db (Postgres 19 service, migrations from zero) → unit → build + bundle-size placeholder check. Node 26 via setup-node with `.nvmrc`.
- Test: `tests/unit/smoke.test.ts` (placeholder renders "Bookwise" + names what it is). CI additionally proves `found-01` (fresh clone: `npm ci && npm run db:reset && npm run db:seed && npm run dev` works), `found-04` (lint+typecheck zero warnings), `found-07` (client bundle grep: no service-role key prefix).

**Interfaces:**
- Consumes: Tasks 1–3 (scripts, tokens, db).
- Produces: runnable `next dev` on 3000 in the Codespace; CI `verify` entry for the phase gate.

- [ ] **Step 1:** Write smoke test — fails before `app/page.tsx` exists.
- [ ] **Step 2:** Codespace: `npm run dev` blocked check + `npm test` — expected FAIL (no app/).
- [ ] **Step 3:** Implement app shell, Storybook config, CI workflow.
- [ ] **Step 4:** Codespace: `npm run verify` (the one allowed gate run in-codespace) — expected PASS; `npm run build` succeeds.
- [ ] **Step 5:** Commit `feat(app): add app shell, Storybook, and CI pipeline`.

### Task 5: Phase 0 gate

**Files:**
- Create: `docs/phases/0.md` — Phase 0 gate rows P1–P11 with evidence or an explicit deferred-with-reason entry (P4/P7/P10/P11 have no screens/flows in Phase 0 beyond the placeholder; P8 full fixture deferred per Task 3 ruling; T17-style explicit follow-ups list). Create: `docs/a11y/phase-0.md` (P4 checklist for the placeholder shell: keyboard traversal, focus visibility, 200% zoom, reduced motion).

- [ ] **Step 1:** Run full `npm run verify` in Codespace; record output tail in `docs/phases/0.md` (P3: run with Phase 0 IDs `found-01`…`found-13` filtered).
- [ ] **Step 2:** Evidence: `CS1` new codespace builds ≤5 min + dev on 3000, `CS2` Postgres ≤10 s after stop/start with data, `CS3` fresh `npm ci` no cache, `CS5` a Codespaces secret present in codespace and absent from `git status`, `CS6` `hostRequirements` review (CS4 manual port check recorded with its URL).
- [ ] **Step 3:** Push `main`; confirm GitHub Actions `verify` green (`gh run list/watch`). Grep `TBD` in normative files (P9) — zero hits outside historical text.
- [ ] **Step 4:** Commit `docs(phase-0): record gate checklist`.

## Self-review notes

- Spec coverage: every Phase 0 deliverable row in MASTERPROMPT §7 maps to Tasks 1–4; gate/reporting to Task 5. `scripts/seed.ts` full three-tenant fixture belongs with demo data — Task 3 provides `db:seed` script entry; fixture content lands with the phase that creates tenants (Phase 1 schemas), recorded here rather than silently dropped.
- Exact IDs resolved from `02-test-matrix.md` §1/§14/§15: Phase 0 gate = `found-01`…`found-13` + `CS1`…`CS6`; `found-14`/`found-15` exit Phase 2 (`01-phases.md` gate line corrected in the same commit).
- Seed ruling: `05 §6` detailed table (three tenants) wins over the `01-conventions.md` §8 summary (two) — conventions line corrected in the same commit. `01-phases.md` D9 exit corrected from `found-08` (a lint fixture) to `found-02`/P8.
- Discrepancies flagged by research for Phase 1 preflight (not Phase 0): capability naming (`appointment:create` example vs canonical colon capabilities), RLS location (same-migration vs `0018_rls_policies.sql`), enum type naming (`<table>_<column>` vs actual `appointment_status`), Principle 1 "no optimistic calendar mutations" vs frontend-architecture §5.1 optimistic calendar move (lower principle number wins — Truth).
