# Bookwise Phase 13 — Hardening and Launch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: post-implementation verification via CI/codespace (no review gates per user instruction 15 Dec 2026).

**Goal:** Phase 13 (`01-phases.md` Phase 13): marketing site + accessibility statement, full E2E at 3 time zones ×3 consecutive green, load test at 10× design point, restore/migration rehearsals, alert rehearsal + runbooks, security review (every threat tested), documentation pass, onboarding re-measurement. Gate: release gate R1–R13 (`08-quality/04-definition-of-done.md` §3).

**Architecture:** No new product features. Work = measurement harness (Lighthouse CI config + k6 load scripts + bundle budgets), runbooks/alerts wiring verification, marketing pages, docs reconciliation, rehearsal records. Anything failing measurement gets fixed in-line (small perf/security fixes as separate commits per AGENTS §5).

**Tech Stack:** As shipped. Load harness: k6 binary (pinned version fetched in CI job — not an npm dep) against a prod-build server + seeded large tenant; Lighthouse via `@lhci/cli` devDep? Lighthouse CI needs dep — ruling: use `npx lighthouse` ephemeral in CI step (no package.json dep) OR add devDep with ADR note. Prefer ephemeral npx (no lockfile churn): `npx -y lighthouse@<pin>`.

**Spec:** `09-delivery/01-phases.md` Phase 13; `08-quality/03-performance-budgets.md` (FULL budgets), `04-definition-of-done.md` §3 release gate; `04-architecture/09-security-and-observability.md` (T1–T15, §9 incidents, §5.1 alert thresholds); `09-delivery/02-environments-ci-deployment.md` (deploy/rollback), `03-runbooks-and-analytics.md` (runbook drafts + analytics events), `04-codespaces.md` CS7–CS10; `03-design/07-accessibility.md` §6 statement text.

## Global Constraints

- Phase 0–12 constraints bind. Rehearsals recorded with evidence (logs/timings in gate doc); anything user-owned (5 real businesses onboarding, hosted PITR) recorded as pending-human, never fabricated.
- Load/perf fixes land as small commits; budget regressions >10% vs Phase 12 baselines block "pass" claims until fixed or waived in gate doc with reason.

## Rulings

1. **Design point (10× definition):** 12-staff tenant, 100 concurrent booking sessions, sustained 200 req/s mixed reads (60%) + availability (25%) + writes (15%) for 10 min → budgets perf-06/07/08/09 measured there. k6 script in `tools/load/booking-mix.js` (pinned k6 version fetched in workflow).
2. **Perf CI:** Lighthouse synthetic (mobile Moto G, Slow 4G) for perf-01/02/04 (+book-25) + bundle-size checks (perf-02/03 via build output sizes script `tools/perf/budgets.mjs` printable in CI) nightly/pre-release job, not per-PR blocking except bundle guard (existing).
3. **Billing screen stub:** `/app/settings/billing` shows plan + "manage subscription" (link env-gated `BILLING_PORTAL_URL`, absent ⇒ explanatory copy) — no schema (Phase 13 scope cut documented; subscription lifecycle is post-launch).
4. **Restore rehearsal:** codespace-local PITR-equivalent: pg_dump prod-shaped DB (seeded 100k visits) → restore to scratch DB → smoke queries timed; recorded in gate doc. Hosted PITR verify remains user-owned follow-up.
5. **Alert rehearsal:** fire synthetic 5xx burst at staging-shaped local server + verify alert hook payload shape (webhook/log) — actual paging integration (PagerDuty etc.) is deployment config, documented in runbook with env hooks.

---

### Task H1: Marketing site + accessibility statement + billing stub

**Files:**
- Create: `app/(marketing)/layout.tsx` + `app/(marketing)/page.tsx` (hero/value props from product-definition copy — no invented metrics/prices beyond blueprint-stated facts; CTA to /signup), `app/(marketing)/pricing/page.tsx` (plans from product-definition if stated — if blueprint lacks pricing numbers, page states 'Pricing — talk to us' pattern?? READ product-definition pricing section; if absent, minimal honest page + TODO note), `app/(marketing)/accessibility/page.tsx` (statement text from 07-accessibility §6 VERBATIM incl. contact + 5-day response + /ops exemption note), root `/` route conflict: existing app root redirects? Check app/page.tsx (Phase 1 root) — marketing home at `/` replaces redirect (signed-in users → /app via layout check server-side).
- Create: `app/(app)/app/settings/billing/page.tsx` (stub per Ruling 3: current plan '—' + portal link env or explanatory text; cap settings:read).
- Test: `tests/e2e/marketing.spec.ts` — `/`, `/pricing`, `/accessibility` render headings; accessibility statement contains contact email; axe covered by storybook? Marketing pages outside storybook harness — add axe legs via Playwright axe injection pattern from auth.spec (reuse helper if exists).

### Task H2: Perf harness (Lighthouse + budgets + load test)

**Files:**
- Create: `tools/perf/lighthouse.mjs` (runs lighthouse CLI against prod server for /b/{seed-slug} + /app/calendar (auth via storageState? calendar needs session — Lighthouse on login-redirected calendar measures login page: ruling measure calendar via seeded session cookie from e2e auth shim in CI harness env (SUPABASE shim local only) — document; fallback: measure /login as proxy + note), asserts perf-01 (LCP≤1.8s), perf-04 (CLS≤0.02), perf-05 (INP proxy: total-blocking-time reported, INP field unavailable synthetic — record TBT + note), perf-02/03 bundle sizes from `.next` build manifest (first-load JS per route via build output analysis script `tools/perf/budgets.mjs`).
- Create: `tools/load/booking-mix.js` (k6: VU ramp to 100 concurrent, scenarios: browse /b (40%), availability POST (30%), workspace reads (20%), booking submit (10%)) + `tools/load/README.md` (design point definition Ruling 1, how to run against codespace/staging).
- Create: `.github/workflows/perf.yml` (workflow_dispatch + weekly schedule: build prod, seed large tenant (12 staff × 90 days appointments + 100k visits via seed script `tools/load/seed-large.mjs` using reset DB), lighthouse budgets job + k6 10× job, uploads artifacts + summary; failures annotated, not PR-blocking).
- Fixes loop: any budget missed → fix in small commits (code-spot optimizations: cache headers, bundle splits, query indexes via new migration if needed with snapshot regen) until green or waived-in-gate-doc.
- Test: harness self-check in CI job (budgets.mjs asserts manifest parsing on current build).

### Task H3: Security review + runbooks + rehearsals

**Files:**
- Create: `docs/security/threat-tests.md` — T1–T15 mapping table: threat → automated test ID(s) → location (verify each exists; ADD missing tests: T2 role-in-update-schema (auth-09 exists?), T3 rate limits (Phase 12 rate_limits ✓), T9 SSRF (Phase 12 ✓), T15 audit CI threshold (add `npm audit` step to CI with threshold policy: fail on critical, warn high — workflow edit), T6 bundle grep (found-07 ✓), T14 impersonation (rls-13/14 ✓)).
- Create: runbooks `docs/runbooks/{double-booking,payment-orphans,notifications-stopped,availability-empty,booking-page-slow,stripe-webhook-failing,database-capacity,rotate-keys,restore-backup,tenant-deletion}.md` from `09-delivery/03-runbooks` drafts expanded (Symptom·First check·Decision·Escalate·Collect per §2 template) + alert thresholds table (§5.1) wired: server health endpoint already /api/health? (verify exists from Phase 1) + synthetic alert fire script `tools/ops/fire-alert-drill.mjs` (hits 5xx route + asserts log line shape) documented.
- Rehearsals (executed in codespace, recorded in gate doc): restore (pg_dump→scratch restore timed + smoke), migration-on-copy (apply all migrations onto restored copy from zero-state clone), alert drill run.
- Observability check: structured logging exists? (grep logger) — if ad-hoc console.log in server paths, minimal `lib/observability/log.ts` JSON logger adopted at key seams (jobs runner, webhooks, ops) without repo-wide refactor.

### Task H4: Three-timezone E2E + docs pass + release gate

**Files:**
- Modify: e2e world builders timezone parameterization: booking/calendar/clients specs accept `E2E_TENANT_TZ` env (default UTC) — thread through world creation (tenant tz + location tz + rule windows stay wall-clock consistent); CI job matrix ×3 zones (UTC, Asia/Manila, America/New_York) for e2e step (workflow edit: env per matrix leg — three separate runs).
- Docs pass: `TBD` grep over blueprints+docs (found-16 style), contradictions sweep: fix doc/code mismatches found (e.g. Phase 8/9 numbering annotations, schema.sql freshness in CI already), update `MASTERPROMPT.md` status ticks if it tracks phases (READ first).
- Release gate doc: `docs/phases/13.md` — R1–R13 checklist with evidence links (3 consecutive green full-suite runs: attach run IDs), perf table (measured vs budget), rehearsal records, security table, pending-human items list (5-business onboarding, hosted PITR, live Stripe/SES/Twilio smokes, B2 un-quarantine investigation note).
- Analytics events verification: server-side events from Phases 11/12 emitted (grep asserts in tests where missing — add tiny tests).

## Self-review notes

- Real-business onboarding (≤10min ×5) and hosted-infra rehearsals are user-owned follow-ups, recorded not fabricated.
- Load test against codespace-class hardware approximates staging; numbers reported with environment caveats.
