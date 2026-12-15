# Definition of Done

**Status:** Normative · **Owner:** `08-quality`

Three gates: a **task**, a **phase**, and a **release**. A gate is a checklist with observable evidence,
not a feeling.

---

## 1. Task gate

Every pull request must satisfy all of these. A reviewer rejects the PR if any cell is empty.

| # | Requirement | Evidence |
|---|---|---|
| T1 | The change is described in one paragraph: what, why, and what it does *not* do | PR description |
| T2 | It implements a row in a normative document, and that row is named | PR description |
| T3 | `npm run verify` passes: lint, typecheck, unit, db, integration, build | CI |
| T4 | A new behaviour has a test, and the test's name contains the matrix ID | Test |
| T5 | No new arbitrary Tailwind value, literal colour, or inline style | Lint |
| T6 | No date arithmetic outside `lib/domain/scheduling`, and no money arithmetic outside `lib/domain/money` | Lint |
| T7 | A new component has a Storybook story with every variant and state, axe-clean in both schemes | Storybook CI |
| T8 | New routes appear in the axe run and pass at 380/768/1280 px | Playwright CI |
| T9 | New UI is keyboard-operable and has a visible focus state | Playwright keyboard test |
| T10 | A migration is reviewed SQL, has been applied from zero, and has a forward-fix note | Migration + CI |
| T11 | A new table has RLS, grants, policies and a pgTAP file in the same PR | Review + db CI |
| T12 | A new endpoint is in `06-api` with its request and response, and the OpenAPI file is regenerated | Review + CI diff |
| T13 | A new status transition is in `07-workflows/08-state-machines.md` and in the exhaustive test | Review + test |
| T14 | No secret, key, token or personal data appears in a log, a test fixture, or a committed file | Review + CI grep |
| T15 | The change does not exceed a performance budget, or the PR states the reason | CI |
| T16 | Documentation that the change contradicts is updated in the same PR, or an ADR is added | Review |
| T17 | Anything not done is listed explicitly as a follow-up with a ticket | PR description |
| T18 | A UI change is built from its section in `03-design/09-ui-screen-specs.md`, its mapping table is filled from a real capture, and its picture was compared at 390 and 1440 | The screen's verification row |
| T19 | The environment is a 2-core Codespace and the checks ran in CI, not in the codespace | The PR's checks link |

A PR that only adds documentation (no code) is exempt from T3, T7–T9 and T11–T13, but must still satisfy
T1, T2, T14 and T16.

---

## 2. Phase gate

A phase in `09-delivery/01-phases.md` passes when:

| # | Requirement | Evidence |
|---|---|---|
| P1 | Every capability the phase claims is implemented and reachable in the UI | A manual walkthrough recorded in `docs/phases/N.md` |
| P2 | Every route the phase owns is in `03-design/08-screen-inventory.md` and implements **all** its non-populated states | A checklist per route in the phase doc |
| P3 | Every matrix row assigned to the phase has a passing test | A test run with the phase's IDs filtered |
| P4 | The phase's accessibility checklist is committed (`docs/a11y/phase-N.md`): keyboard traversal, VoiceOver + Safari, NVDA + Firefox, 200% zoom, reduced motion, forced colours | Checklist |
| P5 | The phase's performance budgets pass on the seeded database at the design point | CI |
| P6 | Every new table has RLS and a passing isolation test | DB CI |
| P7 | The phase's workflows have been walked end to end by a human other than the implementer | A written record of the walkthrough, with the bugs it found |
| P8 | The seed data still reproduces every documented extreme (`05-indexes-performance-seed.md` §6) | A seed test |
| P9 | The phase's documentation is complete; no `TBD` remains | A grep for `TBD` in normative files |
| P10 | Demo: the phase's headline flow can be completed from a fresh tenant in under its target time | A recorded run |
| P11 | Every screen the phase ships has a filled verification row, a mapping table from a real capture, and the 20 checks of `03-design/09-ui-screen-specs.md` §5 | The register and the checklist |

**P7 is the one that actually catches problems.** A phase's author cannot find their own missing empty state
by reading their own code, and P6–P8 are automated precisely because humans forget.

---

## 3. Release gate

| # | Requirement |
|---|---|
| R1 | Every phase up to the release's scope has passed its gate |
| R2 | The full E2E suite passes three times in a row without a flake |
| R3 | The axe suite passes on every route in every scheme |
| R4 | The restore rehearsal has been done on staging within 7 days of release |
| R5 | The migration rehearsal has run against a copy of production data |
| R6 | The rollback plan is written, with the exact steps and who does them |
| R7 | The load test at 10× the design point passed |
| R8 | The security tests pass, including every RLS isolation test |
| R9 | The accessibility statement is up to date and published |
| R10 | The alert runbook is up to date and the alerts fire in a rehearsal (one deliberately triggered) |
| R11 | A support person can answer the five first-week questions (§`05-owner-setup-and-admin.md` §5) from the product alone |
| R12 | The changelog entry names what changed for a customer, not what changed in the code |
| R13 | The environment tests (`CS1`…`CS10` in `02-test-matrix.md` §14) pass: the codespace builds in ≤ 5 minutes, Postgres survives a stop, and no prebuild or custom image exists | The CI checklist |

---

## 4. The per-capability checklist

For each capability in `01-product/product-definition.md` §7, this is the concrete evidence required. It is
repeated for every `CAP-*` and is what makes "done" falsifiable.

Take `CAP-SCH-05` (slot generation) as the worked example:

| Item | Evidence |
|---|---|
| Implementation | `getAvailability()` in `lib/domain/scheduling`, used by the booking page and the API |
| Tests | `sched-01…18`, `sched-dst-01…05`, `sched-q-01`, `sched-perf-01` |
| UI | Step 3 of `/b/[slug]`; `/app/availability` preview |
| States | Loading (skeleton chips), empty (three-part), error (inline alert, retry), populated |
| Accessibility | Grouped `radiogroup` with labels; keyboard selection without auto-advance; announced step changes |
| Performance | The budgets in `08-quality/03-performance-budgets.md` §2 |
| Errors | `slot_taken` with alternatives; the empty states name a next action |
| Documentation | `04-architecture/05-scheduling-engine.md`; `07-workflows/01-customer-booking.md` §5 |
| Audit | No money or personal data involved |
| Observability | `availability_duration_ms`, `availability_cache_hit_ratio` |

An empty cell in this table means the capability is not done, regardless of whether it works.

---

## 5. What "done" does not mean

| Not evidence of done | Why |
|---|---|
| The code compiles | A compilation is a syntax check |
| The happy path works in the browser | Every product's happy path works |
| The tests pass | A test suite that asserts nothing passes |
| The design looks like the mockup | A screenshot is not a state |
| It works on the implementer's machine | `npm ci` from a fresh clone is the test |
| The feature is behind a flag | A flag is how unfinished work ships; it is not done until the flag is off |
| There is a ticket for the remaining work | The ticket is the evidence that it is *not* done |

---

## 6. Review etiquette

| Rule | Detail |
|---|---|
| A reviewer names the principle or document a change violates | "This feels wrong" is not a review |
| A review that says "looks good" on a normative gap is a defect in the review, not a courtesy | — |
| An author resolves or declines each comment explicitly; a comment is never silently dropped | — |
| A change to a normative document is reviewed by a second person | — |
| A change to the design tokens is a separate PR with a screenshot of each affected surface | — |
