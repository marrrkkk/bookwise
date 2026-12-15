# Test Matrix

**Status:** Normative · **Owner:** `08-quality`

A row here is a test that must exist. The "Where" column is the suite; the ID is used in the test's name so
that a reviewer can find the test for a row and vice versa (`sched-dst-03`, `rls-appointments-02`).

A phase is not complete while any row assigned to it lacks a test.

---

## 1. Foundation (Phase 0–2)

| ID | Case | Where |
|---|---|---|
| found-01 | A fresh clone: `npm ci && npm run db:reset && npm run db:seed && npm run dev` works | CI |
| found-02 | All migrations apply from zero, twice in a row (idempotent seed) | db |
| found-03 | The committed `schema.sql` snapshot matches the migrated database | db |
| found-04 | Lint and typecheck pass with zero warnings | CI |
| found-05 | A table added without RLS fails the migration | db |
| found-06 | `scripts/verify-contrast.ts` passes and its output matches the committed matrix | CI |
| found-07 | The build's client bundle contains no service-role key prefix | CI (grep) |
| found-08 | A component with an arbitrary Tailwind value fails lint | unit (lint fixture) |
| found-09 | A component with a literal hex colour fails lint | unit (lint fixture) |
| found-10 | An icon-only button without `aria-label` fails lint | unit (lint fixture) |
| found-11 | An `input[type=email]` without `autocomplete` fails lint | unit (lint fixture) |
| found-12 | `new Date()` inside `lib/domain` fails lint | unit (lint fixture) |
| found-13 | An import of `lib/db` outside its allow-list fails lint | unit (lint fixture) |
| found-14 | Every Storybook story renders axe-clean in both schemes | storybook |
| found-15 | Every component in `05-components.md` has a story | storybook (inventory check) |

---

## 2. Content and layout extremes

Applied to every list and detail screen.

| ID | Case | Where |
|---|---|---|
| edge-01 | A 60-character client first name does not break any layout | e2e (seed fixture) |
| edge-02 | A name with an emoji renders correctly and is searchable | e2e |
| edge-03 | A service name with 120 characters truncates with a title | e2e |
| edge-04 | A 12-hour appointment renders in the calendar without clipping | e2e |
| edge-05 | An appointment crossing midnight appears on both days | integration |
| edge-06 | A price of 999,999.99 renders without overflow | e2e |
| edge-07 | A currency with 0 decimals (JPY) formats without a decimal point | unit |
| edge-08 | 320 px width: no horizontal scroll on any booking route | e2e |
| edge-09 | 380 px width: the workspace is usable | e2e |
| edge-10 | 200% text zoom: no content is clipped or hidden | e2e |
| edge-11 | Text-spacing override (1.4.12) on every form | e2e |
| edge-12 | Forced colours (Windows HCM) on the calendar and booking flow | manual |
| edge-13 | `prefers-reduced-motion`: no transform animations | e2e |
| edge-14 | A time zone with a 45-minute offset (Asia/Kathmandu) displays correctly | unit |
| edge-15 | A locale with non-Latin digits (`ar-EG`) formats money and dates correctly | unit |
| edge-16 | A tenant with 50 staff: the calendar's staff filter is usable | e2e |

---

## 3. Scheduling

`04-architecture/05-scheduling-engine.md` §8 lists the base cases. Additional:

| ID | Case | Where |
|---|---|---|
| sched-01 … 18 | The base cases from §8 | unit + integration |
| sched-dst-01 | Spring forward: no slot begins in the non-existent hour | unit |
| sched-dst-02 | Fall back: the earlier occurrence is chosen, `dst_ambiguous=true` | unit |
| sched-dst-03 | A 09:00–17:00 rule across fall-back ends at the correct instant | unit |
| sched-dst-04 | Every offset change 2024–2027 in 6 zones, generated | unit (matrix) |
| sched-dst-05 | An appointment spanning a transition keeps its elapsed duration | unit |
| sched-tz-01 | A tenant in Manila with a location in London uses the location's zone | integration |
| sched-tz-02 | The tenant's zone is not used for a location's rules | unit |
| sched-buf-01 | Buffer before and after are inside the occupied interval | integration |
| sched-buf-02 | Back-to-back bookings respect both buffers | integration |
| sched-res-01 | A required resource occupied elsewhere removes the slot | integration |
| sched-res-02 | An optional resource occupied elsewhere keeps the slot | integration |
| sched-any-01 | "Any available" collapses duplicate instants and reports the count | integration |
| sched-any-02 | "Any available" assigns the least-loaded staff member server-side | integration |
| sched-hold-01 | Another session's live hold removes the slot | integration |
| sched-hold-02 | The owning session sees its own hold as available | integration |
| sched-hold-03 | An expired hold does not remove the slot | integration |
| sched-notice-01 | The notice window filters candidates | unit |
| sched-notice-02 | The maximum advance window filters candidates | unit |
| sched-limit-01 | A per-client daily limit removes further slots for that client | integration |
| sched-q-01 | The availability query count is ≤ 3 per request | integration |
| sched-q-02 | The availability query uses the GiST indexes (`enable_seqscan=off`) | db |
| sched-perf-01 | 14 days × 12 staff completes in < 400 ms on the seed | integration (timed) |

---

## 4. Tenancy and authorisation

| ID | Case | Where |
|---|---|---|
| rls-01 | Every table in `public` has RLS enabled | db |
| rls-02 | Every policy specifies a role | db |
| rls-03 | No policy contains `auth.uid() is null` | db (static) |
| rls-04 | Tenant A reads no row of tenant B, for every tenant table | db (generated) |
| rls-05 | Tenant A cannot insert a row with tenant B's id | db |
| rls-06 | `anon` cannot select from any tenant table | db |
| rls-07 | `anon` can read the public views and published reviews only | db |
| rls-08 | A staff member reads only their own appointments | db |
| rls-09 | A staff member reads only clients they have served | db |
| rls-10 | A client account reads only its own appointments | db |
| rls-11 | A denied insert raises `42501`; a denied select returns zero rows | db |
| rls-12 | An allowed write is proven with `returning`, not `lives_ok` | db |
| rls-13 | An impersonation session reads only its tenant and writes only with a reason | db |
| rls-14 | An expired impersonation reads nothing | db |
| auth-01 | Every capability × every role: the API allows/denies as the matrix says | integration (generated) |
| auth-02 | Hiding a nav item without a route guard is caught: the route returns 403 for the role | e2e |
| auth-03 | A readonly member sees no primary action on any workspace page | e2e |
| auth-04 | An API key cannot exceed its minted capabilities | integration |
| auth-05 | A revoked API key is rejected | integration |
| auth-06 | An expired session redirects to sign-in and preserves the intended path | e2e |
| auth-07 | A role change takes effect on the next request without a re-login | integration |
| auth-08 | The last owner cannot be demoted or deactivated | db + e2e |
| auth-09 | A staff member cannot change their own role | integration |

---

## 5. Money

| ID | Case | Where |
|---|---|---|
| money-01 | `Σ lines − discount + tax + tip == total`, property-based 10 000× | unit |
| money-02 | Discount allocation sums exactly to the total | unit |
| money-03 | Tax inclusive and exclusive per tenant mode | unit |
| money-04 | Rounding half-up at exactly .005 | unit |
| money-05 | No float appears in any money path (type-level + lint) | unit |
| money-06 | A refund cannot exceed the remaining amount | db |
| money-07 | A payment is immutable after success | db |
| money-08 | A duplicate deposit application is impossible | integration |
| money-09 | Invoice numbering: 50 concurrent checkouts, no gaps, no duplicates | integration |
| money-10 | Checkout totals computed server-side override a tampered client total | integration |
| money-11 | A visit with a 0 total skips payment creation and finalises | integration |
| money-12 | A gift card + cash split records two payments and one balance change | integration |
| money-13 | A package credit consumed twice concurrently consumes one | integration |
| money-14 | A refund restores package credits only when chosen | integration |
| money-15 | Payout reconciliation: Σ payments per payout equals the payout | integration |

---

## 6. Policy

| ID | Case | Where |
|---|---|---|
| policy-01 | 720 generated cases: actor × timing × fee type × instrument × reschedules | unit (generated) |
| policy-02 | The preview and the write agree when nothing changed | integration |
| policy-03 | The write re-evaluates and aborts if the outcome worsened | integration |
| policy-04 | An unenforceable outcome is `manual` and the copy omits an enforcement claim | unit + snapshot |
| policy-05 | A policy edit creates a version; existing appointments keep theirs | integration |
| policy-06 | The policy page from an old confirmation renders the old version | e2e |
| policy-07 | `terms_hash` matches the text shown | integration |
| policy-08 | Deleting a policy version is impossible | db |

---

## 7. Booking

`07-workflows/01-customer-booking.md` §11 lists B1–B23. Additional:

| ID | Case | Where |
|---|---|---|
| book-24 | The page renders in one server round trip (no client fetch before a slot) | e2e (network) |
| book-25 | LCP ≤ 1.8 s on a throttled mid-tier phone profile | e2e (Lighthouse) |
| book-26 | The initial HTML contains the first date's slots | integration (rendered HTML) |
| book-27 | A hold is created and released on abandon | integration |
| book-28 | An expired hold allows another customer to book | integration |
| book-29 | The idempotency key returns the same appointment on a retry | integration |
| book-30 | A booking created by a guest has `policy_agreement` populated | db |
| book-31 | Guest booking is refused when the tenant disables it, with a sign-in path | e2e |
| book-32 | A blocked client cannot book | integration |
| book-33 | A client flagged `requires_deposit` is charged a deposit regardless of the service | integration |
| book-34 | The confirmation page never re-queries the appointment | integration (query count) |

---

## 8. Calendar and operations

`07-workflows/04-staff-daily-operations.md` §10 lists O1–O22. Additional:

| ID | Case | Where |
|---|---|---|
| cal-23 | Every drag has a keyboard equivalent that produces the same result | e2e |
| cal-24 | A conflict preview writes nothing until a choice is made | integration |
| cal-25 | `Move anyway` requires the manager capability | integration |
| cal-26 | 60 appointments render in < 400 ms | e2e (timed) |
| cal-27 | A realtime update does not reset scroll position | e2e |
| cal-28 | The agenda view contains the same appointments as the grid | e2e |
| cal-29 | The calendar grid exposes `role=grid` with correct cell labels | e2e (a11y) |
| cal-30 | The now-line is `aria-hidden` and its state is in the grid's label | e2e |

---

## 9. Payments and providers

| ID | Case | Where |
|---|---|---|
| pay-01 | A Stripe webhook with a bad signature is rejected and changes nothing | integration |
| pay-02 | A duplicated webhook applies once | integration |
| pay-03 | An out-of-order `failed` then `succeeded` ends `succeeded` | integration |
| pay-04 | A `succeeded` for an unknown intent is found by metadata and completed or refunded | integration |
| pay-05 | `account.updated` with reduced capabilities disables payment flows | integration |
| pay-06 | A declined off-session fee records `failed` and notifies | integration |
| pay-07 | `requires_action` on a fee produces the "send a payment link" task | integration |
| pay-08 | The orphan sweep never double-refunds | integration |
| pay-09 | Google webhook: `sync` message → 204, no pull | integration |
| pay-10 | Google webhook: bad channel token → 403 | integration |
| pay-11 | Outbound webhook retries with backoff and gives up after 6 | integration |
| pay-12 | Outbound signature verifies with the documented snippet | integration |
| pay-13 | A webhook endpoint is disabled after 50 failures and the tenant is told | integration |
| pay-14 | The cron endpoint without the secret returns 401 | integration |

---

## 10. Jobs and notifications

| ID | Case | Where |
|---|---|---|
| job-01 | A reminder with a passed window is skipped, never sent late | integration |
| job-02 | A job runs once despite 5 enqueues with the same dedupe key | integration |
| job-03 | A stuck job is recovered after `locked_until` | integration |
| job-04 | A poison job reaches `dead` and appears in ops | integration |
| job-05 | Backoff is exponential with jitter and capped | unit |
| job-06 | Every notification has a delivery row with a status | integration |
| job-07 | A bounced email flags the client and stops further sends | integration |
| job-08 | An opted-out client receives no marketing but receives transactional mail | integration |
| job-09 | Quiet hours defer an SMS at most once | integration |
| job-10 | No notification body is written to the log | unit (redaction) |

---

## 11. Reports

`07-workflows/07-reporting.md` §7 lists R1–R15. Additional:

| ID | Case | Where |
|---|---|---|
| rep-16 | Every metric function is used by both a screen and an export | unit (static) |
| rep-17 | No metric reads a mutable service field | unit (static over SQL) |
| rep-18 | The API and the dashboard return identical figures for the same period | integration |

---

## 12. Performance budgets

| ID | Budget | Where |
|---|---|---|
| perf-01 | `/b/[slug]` LCP ≤ 1.8 s p75, mid-tier mobile, 4G | Lighthouse CI |
| perf-02 | `/b/[slug]` first-load JS ≤ 90 KB gzipped | CI |
| perf-03 | `/app/calendar` first-load JS ≤ 200 KB gzipped | CI |
| perf-04 | CLS ≤ 0.02 on all routes | Lighthouse CI |
| perf-05 | INP ≤ 200 ms on the calendar | Lighthouse CI |
| perf-06 | p95 availability API ≤ 400 ms | load test |
| perf-07 | p95 workspace read endpoints ≤ 300 ms | load test |
| perf-08 | 5xx rate ≤ 0.1% at 10× design load | load test |
| perf-09 | The DB pool stays under 85% at 10× design load | load test |

---

## 14. Environment and design cloning

| ID | Case | Where |
|---|---|---|
| CS1 | A new codespace on `main` builds in ≤ 5 minutes and `npm run dev` serves on 3000 | Manual, per phase |
| CS2 | A stopped codespace starts the next day and Postgres is up in ≤ 10 s with its data | Manual |
| CS3 | `npm ci` from a fresh clone succeeds with no local cache | CI |
| CS4 | `gh codespace ports visibility 3000:public` opens in the phone's browser | Manual |
| CS5 | A Codespaces secret is present in the codespace and absent from `git status` | Manual, at Phase 0 |
| CS6 | `hostRequirements` prevents creating a 4-core codespace by accident | Review of `devcontainer.json` |
| CS7 | `npm run verify` in CI on a pull request is green with no codespace compute used | CI |
| CS8 | A codespace left idle for 31 minutes is stopped automatically | Manual, once |
| CS9 | A PR that adds a prebuild is rejected | Review |
| CS10 | A PR that adds a custom Dockerfile devcontainer is rejected | Review |
| clone-01 | Every screen the phase ships has a filled mapping table with a dated reference | The register |
| clone-02 | Every screen's picture differs from its reference only by brand, typeface and colour | Manual |
| clone-03 | No reference screenshot, image, font or CSS file exists in the repository (`git ls-files` grep) | CI |
| clone-04 | The measurement script runs on the reference and produces a table for each screen | Manual, per screen |
| clone-05 | Every deliberate difference has a recorded reason | The mapping table's last column |

---

## 15. The matrix as a work plan

| Phase | Matrix sections that must be complete |
|---|---|
| 0 | §1, §14 (`CS1`…`CS6`) |
| 1 | §1, §4 (auth-01…09) |
| 2 | §1, §2 (layout extremes on stories), §14 (`clone-01`…`clone-05`) |
| 3 | §4, §2 |
| 4 | §2, §4 |
| 5 | §3, §7 |
| 6 | §3, §8 |
| 7 | §2, §4 |
| 8 | §6, §10, §9 (pay-09…14) |
| 9 | §5, §9 (pay-01…08) |
| 10 | §11, §12 |
| 11 | §5 (m13, m14) |
| 12 | §4 (auth-04, auth-05), §10 |
| 13 | §12, §14 (`CS7`…`CS10`), plus every section re-run in full |
