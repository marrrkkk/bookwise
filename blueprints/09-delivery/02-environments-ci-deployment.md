# Environments, CI and Deployment

**Status:** Normative · **Owner:** `09-delivery`

---

## 1. Environments

| Environment | URL | App | Database | Providers | Purpose |
|---|---|---|---|---|---|
| **Codespace** (`standardLinux32gb`, 2-core) | `*.app.github.dev:3000` (public port) | `next dev` | Postgres 19 in the container | Stripe test, sandbox email/SMS with a console adapter | **The only development environment.** See `04-codespaces.md` |
| **CI** (GitHub Actions) | — | A production build | A Postgres 19 service container | Stripe test (fixtures) | Lint, all tests, the build, axe, budgets |
| **Preview** | `pr-{n}.preview.bookwise.app` | The production image built from the PR | A dedicated database per PR (created in CI, dropped when the PR closes) | Stripe test, sandbox | Review, E2E, a11y run |
| **Staging** | `staging.bookwise.app` | The production image | A separate database with a seeded copy of a sanitised production snapshot | Stripe test, real email/SMS to a test list | Release rehearsal, load, manual QA |
| **Production** | `app.bookwise.app` | The production image, ≥ 2 instances, plus the job runner | Managed Postgres with PITR | Stripe live, real email/SMS | Live |

### 1.1 Rules

| Rule | Reason |
|---|---|
| **There is no local development environment (runtime)** | Nothing is installed or run on a laptop — a low-resource laptop may only create/edit text files in a lightweight editor and sync by git (`04-codespaces.md` §2.1); every run and automated check is in a Codespace or Actions |
| Preview databases are created and destroyed by CI, never shared | A shared preview database makes E2E tests interfere with each other and with reviewers |
| Staging uses production-shaped data, sanitised | A schema that works on empty data is not tested |
| Production data never leaves production except as a sanitised snapshot | Health-adjacent data |
| Secrets are environment-scoped and never shared between environments | A test key in production, or a live key in a preview, is the classic catastrophic leak |
| Live Stripe keys are only reachable from the production deployment's environment | — |

---

## 2. CI pipeline

Ordered, and later stages run only when earlier ones pass. Target: **under 15 minutes** for the full pipeline.

```
1. setup          npm ci from the lockfile, cached by the lockfile's hash
2. static         eslint, tsc --noEmit, prettier --check               ~60 s
3. unit           vitest run                                            ~30 s
4. contrast       scripts/verify-contrast.ts + a diff with the committed matrix
5. db             a Postgres service container → migrations from zero → pgTAP → the snapshot diff   ~90 s
6. integration    vitest against the migrated database                    ~90 s
7. build          next build; read the bundle sizes; fail on the budgets
8. bundle-guard   grep the client bundle for the service-role prefix and any secret pattern
9. storybook      build storybook; run the test-runner (axe per story)   ~90 s
10. e2e           playwright, sharded ×4 against a seeded database      ~6 min
11. a11y           axe on every route, both schemes, 3 viewports        (inside e2e)
12. lighthouse    the booking page and the calendar against the budgets (1 run)
13. openapi       regenerate and diff; fail on a drift
14. schema-docs   diff the migration's result against the committed schema.sql
```

### 2.1 Failure semantics

| Failure | Blocks the merge | Notified |
|---|---|---|
| Static, unit, db, integration | Yes | The PR |
| Bundle budget | Yes | The PR, with the number and the delta |
| Secret in the client bundle | Yes, and it is a **P1 incident**: the key must be rotated | Security immediately |
| Storybook a11y | Yes | The PR |
| E2E flake (first attempt) | Retried once, then blocks | The PR |
| E2E deterministic failure | Yes | The PR |
| Lighthouse regression > 10% | Yes | The PR |
| OpenAPI drift | Yes | The PR |
| Snapshot drift | Yes | The PR |

### 2.2 The two guards that exist because the failure is silent

| Guard | What it catches |
|---|---|
| `bundle-guard` | A server-only import reaching a client bundle. TypeScript will not catch it, the build will not fail, and the key will be published |
| `schema-docs` | A migration that was applied but not committed as a snapshot, so a fresh environment produces a different schema |

Both are cheap and both protect against a failure nobody would notice until it was expensive.

---

## 3. The build

```
next build
  → standalone output
  → the client bundle analysed and compared to the budgets
  → the server bundle kept for the runtime
  → the job runner entry (`dist/jobs/main.ts`) built as a second entry
```

The image is one artefact with two commands:

| Process | Command | Instances |
|---|---|---|
| Web | `node server.js` | ≥ 2 |
| Jobs | `node jobs/main.js` | 1 (plus a second when the outbox age alerts) |

Both come from the same commit, so a schema change and the code that uses it ship together.

---

## 4. Migrations in deployment

```
1. deploy the image (it does not run migrations on boot)
2. run migrations as a separate step, before the new image serves traffic
3. the migration must be backward-compatible with the previous image, because
   both images run during the rollout
4. after the rollout completes, a follow-up migration may remove the old column
   or the old code path
```

| Rule | Reason |
|---|---|
| Migrations are never run automatically on application start | With two instances, both would run them, and the failure would be a race |
| The migration step is idempotent and resumable | A failed deploy must be re-runnable |
| A migration that takes a lock is deployed in a maintenance window, or split | A long `ALTER TABLE` is an outage |
| The expand/migrate/contract sequence is the default | It is what makes a zero-downtime deploy possible |

### 4.1 Expand / migrate / contract

| Step | Deploy | What it does |
|---|---|---|
| **Expand** | The new image plus a migration | Adds the nullable column, the new table, or the new index concurrently. Both images work |
| **Migrate** | A backfill job | Populates the new column in batches, resumable |
| **Switch** | The new image | Reads and writes the new column |
| **Contract** | A later deploy | Drops the old column |

Never in one step, and never in the same release as the code that stops using the old column.

---

## 5. Release process

| Step | Who | When |
|---|---|---|
| 1. The release gate checklist | The author | Before the PR |
| 2. A second reviewer | A reviewer | The PR |
| 3. Merge to `main` | The author | — |
| 4. Automatic deploy to preview, then to staging | CI | On merge |
| 5. The staging smoke test (the booking flow, a checkout) | A human | Within the hour |
| 6. The production deploy (the migration, then the image) | The author, or CI on approval | A named window |
| 7. The production smoke test | The same person | Immediately |
| 8. The 30-minute watch: the 5xx rate, the availability p95, the conflicts counter, the outbox age | The same person | After |
| 9. The changelog entry, written for a customer | The author | With the release |

### 5.1 Release windows

| Window | Allowed |
|---|---|
| Monday–Thursday, 09:00–16:00 tenant-local across the largest tenant base | Yes |
| Friday after 14:00 | Only a hotfix |
| The weekend | Only a hotfix |
| During a known high-booking period for a large tenant | No, unless coordinated |

A release that fails during a business's busiest hour is worse than a release a day later.

---

## 6. Rollback

| Situation | Action |
|---|---|
| The image is broken, the schema is compatible | Roll back the image to the previous tag |
| A migration is destructive and the image must be rolled back | **Not allowed.** The migration must not have been destructive. This is why expand/contract exists |
| The data is wrong | Fix forward with a scripted correction, audited, never by editing rows by hand |
| A provider is misconfigured | Roll back the configuration, not the code |

There is **no down migration**. A rollback of the image is possible because the expand/contract rule guarantees
compatibility; a rollback of the data is a forward fix.

---

## 7. Runbooks (one page each, in `docs/runbooks/`)

| Runbook | Trigger |
|---|---|
| `double-booking.md` | A conflict reported by a tenant |
| `payment-orphans.md` | `payment_orphans_total` > 0 |
| `notifications-stopped.md` | Outbox age > 5 minutes |
| `availability-empty.md` | A tenant reports no slots |
| `booking-page-slow.md` | p95 above the budget |
| `stripe-webhook-failing.md` | The webhook log shows failures |
| `database-capacity.md` | Pool > 85%, or the top query by time |
| `rotate-keys.md` | A secret is suspected leaked |
| `restore-backup.md` | The restore rehearsal, and a real restore |
| `tenant-deletion.md` | A deletion request |

Each has: the symptom, the first check, the decision tree, the escalation, and the evidence to collect.

---

## 8. Changelog policy

| Audiences | Content |
|---|---|
| Customers (`/changelog` in the product) | "You can now add a service to a running appointment." Never "refactor of the availability module" |
| Developers (`CHANGELOG.md`) | Conventional commits grouped by type, with the breaking changes stated |
| Partners | API changes, with the version and the sunset date |

A release without a customer-facing entry is a release where nobody finds the new feature.
