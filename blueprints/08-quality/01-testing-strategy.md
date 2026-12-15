# Testing Strategy

**Status:** Normative · **Owner:** `08-quality`

The rule that governs everything below: **a layer tests only what it can prove.** A unit test cannot prove a
constraint holds; a database test cannot prove a form is accessible; an E2E test cannot enumerate date edge
cases. Each layer exists because the others cannot cover its ground.

---

## 1. The pyramid, with real proportions

| Layer | Count target | Runtime | What only it can prove |
|---|---|---|---|
| Unit (pure functions) | ~900 | < 5 s total | Date/time arithmetic, money, policy evaluation, state transitions |
| Database (schema, constraints, RLS) | ~180 | < 60 s | The exclusion constraint, RLS deny/allow per role, triggers, migration correctness |
| Integration (domain + real DB) | ~250 | < 120 s | Availability over real data, booking concurrency, checkout totals, idempotency |
| Component (Storybook) | ~1 story per variant | < 90 s | Every visual state exists, renders axe-clean, and keyboard-interacts |
| E2E (Playwright) | ~120 | < 12 min sharded | The funnel end to end, keyboard-only paths, a11y per route |

Numbers are targets that guide the split, not quotas. A test at the wrong layer is moved, not kept.

---

## 2. What runs when

| Stage | Runs | Blocking |
|---|---|---|
| Pre-commit (husky, fast) | Lint, typecheck, unit tests for changed files | Yes |
| Pull request | Lint, typecheck, all unit, all database, all integration, a build, Lighthouse on changed routes | Yes |
| Pull request (slow) | E2E sharded across 4 workers, axe on every route | Yes |
| Nightly | Full E2E × 3 time zones, visual regression baselines, a seed-and-restore rehearsal | No, but a failure is a ticket |
| Pre-release | Everything, plus a manual a11y checklist per phase, plus a restore rehearsal | Yes |

---

## 3. The critical suites

### 3.1 Scheduling (`tests/unit/scheduling/*`, `tests/integration/scheduling/*`)

The highest-value tests in the repository. Enumerated in `04-architecture/05-scheduling-engine.md` §8. In
addition:

| Property | Test |
|---|---|
| **No offered slot ever overlaps a busy interval** | Property-based: generate random rules, blocks, appointments; assert every returned slot's occupied interval intersects nothing |
| **A booked slot disappears from subsequent availability** | Generate, book, re-query, assert absence |
| **Cancelling restores the slot** | Same |
| **DST: every day of 2024–2027 in 6 zones** | For each transition date, assert the algorithm's invariants; no slot starts inside a gap; a fall-back slot is the earlier occurrence |
| **The algorithm terminates** | A pathological rule (a 24-hour block with a 5-minute service and a 5-minute granularity) returns in under 100 ms |

The DST test matrix is generated, not hand-written: for each of `America/New_York`, `Europe/London`,
`Australia/Sydney`, `Asia/Manila` (no DST), `America/Santiago`, `Asia/Tehran`, every date in a three-year
window where the offset changes, with four rules crossing the transition.

### 3.2 Concurrency

| Test | Method |
|---|---|
| Two simultaneous bookings, one slot | Two connections, two transactions, both attempt the insert; assert exactly one succeeds and the other gets `23P01` |
| Two simultaneous bookings, different staff | Both succeed |
| Reschedule races a booking for the target slot | One succeeds; the reschedule rolls back entirely and the original appointment is unchanged |
| Checkout races a checkout | One wins; the other gets 409 |
| Capacity race on a class | 10 concurrent bookings for 8 places: 8 succeed |
| Invoice numbering under load | 50 concurrent checkouts: no duplicate, no gap |

These run against a real Postgres with `max_connections` adequate and **real parallel transactions** — not
simulated. A constraint that has never been raced is a constraint nobody has verified.

### 3.3 RLS

Per `[S-4]`'s guidance, adapted:

| Test | Assertion |
|---|---|
| Every exposed table has RLS enabled | The migration's self-check, plus a test that lists tables and asserts `relrowsecurity` |
| Every policy names a role | Query `pg_policies`, assert no policy has `roles = '{public}'` where it matters, and none lacks `to` |
| No policy contains `auth.uid() is null` | Static test over the SQL files |
| Tenant A cannot read tenant B | For every tenant table, `set local role authenticated` as A's user, `select` B's row → empty; `insert` with B's `tenant_id` → `42501` |
| A staff member cannot read another staff member's appointments | Narrowed select policy |
| A staff member cannot read a client they have not served | Same for clients |
| A client account can read only its own appointments | — |
| `anon` cannot read any tenant table directly | `select` on each → `42501` or empty |
| `anon` can read the public views | `tenants_public`, `public_services`, published reviews |
| An allowed write is proven with `returning` | `[S-4]`'s warning that `lives_ok` passes on zero rows |
| A denied write leaves the target row intact | Assert the row is unchanged after the denied attempt |
| An API key cannot exceed its capabilities | Keys minted from manager scope cannot reach `settings:danger` |

One file per table, `supabase/tests/<table>_rls_test.sql`, run by `supabase test db`, in CI.

### 3.4 Money

| Test | Type |
|---|---|
| Totals: `Σ lines − discount + tax + tip == total` | Property-based, 10 000 random cases |
| Discount allocation sums to the total | Property-based |
| Tax inclusive and exclusive | Table-driven, per tenant mode |
| Rounding: half-up at the boundary | Table-driven with the exact .005 cases |
| A refund cannot exceed the payment | Constraint + test |
| A deposit applied twice is impossible | Idempotency test |
| Invoice numbering under concurrency | §3.2 |
| Currency is never mixed | Type-level + DB check |

### 3.5 Policy

Exhaustive over the parameters:

```
actors         { client, business, system }
timing         { 72h before, 24h before (boundary), 23h59m before, at start, after }
fee types      { none, fixed, percent, full }
instruments    { saved card, deposit only, none }
reschedules    { 0, limit-1, limit, limit+1 }
→ 3 × 5 × 4 × 3 × 4 = 720 cases, each with an expected outcome
```

Generated from a table, so adding a fee type without adding its expectations fails.

### 3.6 Accessibility

| Layer | Tool | Gate |
|---|---|---|
| Static | `eslint-plugin-jsx-a11y` strict + custom rules | Zero errors |
| Component | Storybook test-runner + axe | Zero violations per story |
| Route | Playwright + axe, both schemes, 3 viewports | Zero violations of `wcag2a/wcag21a/wcag22aa` |
| Keyboard | Playwright-only E2E for the funnel, checkout, calendar | Completes |
| Contrast | `scripts/verify-contrast.ts` | Every used pair passes |
| Manual | Per-phase checklist | Signed in `docs/a11y/phase-N.md` |
| Assistive tech | VoiceOver + Safari iOS, NVDA + Firefox Windows | Task completion recorded |

### 3.7 Visual regression

| Baseline | When it changes |
|---|---|
| The booking page at 320/390/768 px | Deliberate design change |
| The confirmation page | Same |
| The calendar at 5 densities × 3 viewports | Same |
| Checkout | Same |
| Every component story | Same |

Baselines are committed PNGs, diffed with a 0.1% perceptual threshold. A token change that shifts every page
is one reviewable diff — which is exactly the review a design system needs.

---

## 4. Environment and data for tests

| Suite | Database | Data |
|---|---|---|
| Unit | none | — |
| Database | A scratch database per run, migrations applied from zero | Fixtures inserted per test, transaction-wrapped and rolled back |
| Integration | The same scratch database | The seeder's fixtures (§6 of `05-indexes-performance-seed.md`) |
| E2E | A seeded database per shard | The deterministic seed; each test uses its own tenant to avoid cross-test interference |

**Migrations are applied from zero on every CI run.** A migration that only works on an existing database
fails in the first minute, which is where it should fail.

**E2E isolation by tenant.** Each Playwright test creates its own tenant via a fixture, so tests can run in
parallel without shared state and without an ordering dependency. The alternative — one shared database and
serial tests — makes the suite slow and flaky in the same breath.

---

## 5. Flake policy

| Rule | Detail |
|---|---|
| A flaky test is a P1 bug in the test | It is fixed or deleted within a week; it is never `skip`ped indefinitely |
| Retries | E2E only, 1 retry in CI, 0 locally. A test that needs a retry is reported in a weekly list |
| Waiting | Only on a state (`expect(...).toBeVisible()`), never on a timeout |
| Determinism | No `Date.now()` in fixtures; the seed pins dates relative to a fixed "today" injected into the app |
| Order independence | Every test creates its own data; a test that depends on another is deleted |

---

## 6. What is not tested, and why

| Not tested | Reason |
|---|---|
| Third-party SDK internals (Stripe, Google) | Their contracts; we test our adapter against a recorded fixture and a contract test in staging |
| Email rendering in every client | A curated set: Apple Mail, Gmail web and iOS, Outlook web, plus a plain-text assertion |
| Every browser | Chromium, WebKit (the iOS case), Firefox. Not every version |
| Load beyond the design point | A single load test at 10× the design point, run before release, not per PR |
| The marketing site's content | It is content |

---

## 7. Coverage gates

| Area | Branch coverage gate |
|---|---|
| `lib/domain/scheduling` | **90%** |
| `lib/domain/money` | **95%** |
| `lib/domain/policy` | **95%** |
| `lib/domain/booking` | **85%** |
| `lib/domain/*` overall | 80% |
| `lib/actions` | 70% |
| `components/ui` | 60% (the behaviour is tested by the E2E; the coverage gate exists to catch dead components) |
| `app/**` page components | not gated (they are composition) |

A gate below 60% is meaningless; a gate of 100% on UI components incentivises testing getters. The gates are
where the risk is.

---

## 8. The test for a phase's completion

A phase passes only when:

1. `npm run verify` (lint + typecheck + all tests) is green;
2. the phase's rows in `02-test-matrix.md` all have a corresponding test;
3. the phase's routes appear in the axe run with zero violations;
4. the phase's a11y checklist is committed;
5. new code meets its coverage gate;
6. the build's bundle budget is not exceeded;
7. a fresh clone, `npm ci`, `npm run db:reset && npm run db:seed`, `npm run dev` works — proven by CI, not by
   the author's machine.
