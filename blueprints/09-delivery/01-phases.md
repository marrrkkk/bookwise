# Implementation Phases

**Status:** Normative · **Owner:** `09-delivery`

Thirteen phases. **The order is not negotiable** and the reason is stated for each dependency. A phase may
begin only when the previous phase's gate (`08-quality/04-definition-of-done.md` §2) has passed.

**Every duration in this file is a target for an experienced engineer working in a GitHub Codespace on the
2-core machine**, with automated checks in CI (`09-delivery/04-codespaces.md`). A duration is not a promise; the
sequence is. A phase that spends more than **4 of the 60 monthly codespace hours** is a phase whose automated
checks have leaked out of CI, and it is fixed by moving them back rather than by a bigger machine.

The working practices are Linear's Method (`[S-14]`): set the direction and a handful of useful goals before
building; prioritise what unblocks others; scope each phase down to what ships; write issues as issues rather than
user stories; and keep launching — a phase that ships something is worth more than a phase that is nearly right.

---

## 0. The ordering, and why it is what it is

```
0  Foundation              ── tooling, tokens, schema skeleton, CI
1  Identity                ── a tenant and a member exist, or nothing else can be scoped
2  Design system           ── every later phase composes components, not pages
3  Workspace shell + setup ── a business can be configured and its calendar exists
4  Catalogue               ── a service is what makes availability computable
5  Availability + booking  ── the reason the product exists
6  Calendar                ── staff can see and move what the booking created
7  Clients + forms          ── a booking creates a client, and the record must be right
8  Policies + comms + sync  ── money and time commitments need the appointment first
9  Commerce                ── a visit needs an appointment
10 Reporting                ── needs commerce and clients to report on
11 Packages + memberships   ── needs commerce to have a price and a balance
12 Platform + ops           ── the API, webhooks and analytics need a stable domain
13 Hardening + launch       ── everything
```

**Why availability (5) precedes the calendar (6).** The calendar is a *presentation* of availability, and
building it first produces a UI that computes slots on the client — the failure this product exists to avoid.

**Why policies (8) come after booking (5).** A policy is only meaningful once there are appointments to
govern; building it first produces a rules engine with no callers and no test data.

**Why reporting (10) comes late.** A report over an empty schema reports nothing.

---

## Phase 0 — Foundation

**Duration target: 3–4 days** · **Capabilities: none (`foundation`)**

| Deliverable | Exit criterion |
|---|---|
| Repository, Next.js 16 + TS, Tailwind v4, ESLint flat config, Prettier, husky | `npm run verify` runs lint + typecheck |
| `styles/tokens.css` with every token from `03-design/02-tokens-color.md`, `03-typography.md`, `04-spacing-layout-grid.md` | `scripts/verify-contrast.ts` passes; the committed contrast matrix matches its output |
| `next.config.js` with the image, font, and CSP configuration | A build succeeds |
| Postgres 19 in the container (`scripts/db-init.sh`), with `btree_gist` | `npm run db:reset` applies migration 0001, and it survives a codespace stop |
| Drizzle configured; the migration runner; the `schema.sql` snapshot check | `found-03`, `found-04` pass |
| CI: lint, typecheck, unit, db, build, bundle size, contrast | A red PR on `main` is impossible |
| Lint rules: no arbitrary values, no literal colours, no `Date`, no money maths, `lib/db` allow-list, service-role guard | The lint fixtures `found-08` … `found-13` pass |
| Storybook with the token presets and the light/dark decorators | A Storybook build succeeds |
| `scripts/seed.ts` with the three-tenant fixture (`05-indexes-performance-seed.md` §6) | `found-02` passes (migrations twice + idempotent seed runner); full fixture population verified by P8 once the Phase 1+ tables exist |

**Gate:** `08-quality/02-test-matrix.md` §1 (`found-01`…`found-13`) plus §14 `CS1`…`CS6` complete; `found-14`/`found-15` exit with Phase 2.

---

## Phase 1 — Identity

**Duration target: 1 week** · **Capabilities: `CAP-ID-01` … `CAP-ID-07`**

| Deliverable | Exit criterion |
|---|---|
| Migration 0002: tenants, locations, time_zones, currencies; 0003: members, staff_profiles, invitations | Migrations apply from zero |
| Supabase Auth: email+password, Google OAuth, magic link | Sign in, sign up, recovery work |
| Middleware: session resolution, tenant resolution, the `withTenant` connection helper | `rls-*` pass; a query without `withTenant` fails lint |
| `private.authz_tenant_ids()`, `authz_role()`, `authz_can()` and the RLS generator | `rls-01` … `rls-14` pass |
| The auth screens (`/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`) | In the axe run |
| The permission matrix in TS and SQL, and the generation check | `auth-01` passes |
| The auth shell layout and the token-styled forms | Both schemes; 380 px |

**Gate:** matrix §1, §4 scoped by the Phase 1 plan Ruling 5 — `rls-01`…`rls-14` over the tables existing by end of Phase 1; `auth-04`/`auth-05` deferred to Phase 12; `auth-03` e2e leg to Phase 3 (matrix leg now); `auth-08` e2e leg to Phase 3 (DB trigger leg now); `auth-02`/`auth-06` e2e legs with hosted auth (integration-level guard proof now); plus the phase a11y checklist.

---

## Phase 2 — Design system

**Duration target: 1 week** · **Capabilities: none (foundation for all UI)**

| Deliverable | Exit criterion |
|---|---|
| Every component in `03-design/05-components.md` §1 that is not phase-specific, in `components/ui` | One story per variant and state |
| Storybook: every story axe-clean in both schemes | `found-14`, `found-15` |
| The interaction primitives: focus rings, the live region, the skip link, the key handler hook | Keyboard tests |
| Visual regression baselines | Committed |
| The density and theme providers (cookie-backed) | A story for each mode |
| The form primitives (`Field`, the error summary, `react-hook-form` wiring) | A story; a validation test |

**Why this phase is separate:** every later phase composes UI. If the components arrive with the first
feature, they arrive inconsistent, and the inconsistency is permanent.

**The clone protocol is part of this phase.** The first two components are built by the loop in
`03-design/10-design-clone-protocol.md` — capture, measure, map, build, diff — so that the procedure is proven on a
button and a field before it is used on a calendar. A phase that reaches the calendar without the protocol having
been practised once will discover the mapping error ten times.

**Gate:** matrix §1, §2 (layout extremes on stories), §14 (`clone-01`…`clone-05`), the a11y checklist for components.

---

## Phase 3 — Workspace shell and setup

**Duration target: 3 weeks** · **Capabilities: `CAP-ID-03` … `CAP-ID-07`, settings basics**

| Deliverable | Exit criterion |
|---|---|
| Migration 0004: catalog skeletons; 0013 policy skeleton; 0014 template defaults; settings columns | Applies from zero |
| The workspace shell: sidebar (three forms), top bar, bottom tabs, account menu | Responsive at 380 px |
| `/app/onboarding` (5 steps, the consequence rail) | Bookable in ≤ 10 min with a template (S1) |
| `/app/settings/business`, `/locations`, `/account`, `/team` | Stories + E2E for save and consequence |
| Team: invite, role change, the last-owner guard, the reassignment block | `auth-08`, `auth-09` |
| The role-filtered nav and the read-only presentation | `auth-03` |
| The settings layout (nested nav, sticky save bar) | — |

**Gate:** matrix §4, §2; S1–S15 in `05-owner-setup-and-admin.md`; the a11y checklist for the workspace shell.

---

## Phase 4 — Catalogue

**Duration target: 2 weeks** · **Capabilities: `CAP-CAT-01` … `CAP-CAT-12`**

| Deliverable | Exit criterion |
|---|---|
| Migration 0005: categories, services, add-ons, resources, staff_services, service_resources | Applies from zero |
| `/app/services`, `/services/[id]` (every tab), `/categories`, `/addons` | Stories + E2E |
| `/app/settings/booking` (visibility, granularity, notice windows, any-staff, show-unavailable) | — |
| Staff-service assignment with per-staff duration and price overrides | Integration test |
| Resources with the required/optional requirement and the UI for it | Integration test |
| Class services (capacity, the "capacity ≥ 2" rule) | DB test |

**Gate:** matrix §2, §4; the catalogue rows.

---

## Phase 5 — Availability and booking (the core)

**Duration target: 4 weeks** · **Capabilities: `CAP-SCH-01` … `CAP-SCH-08`, `CAP-APT-01`, `CAP-APT-02`, `CAP-APT-09`, `CAP-APT-10`**

This is the phase that decides whether the product works. It is the longest for that reason.

| Deliverable | Exit criterion |
|---|---|
| Migration 0006: availability_rules (with `timerange`), overrides, time_off, calendar_blocks; 0008: appointments with the exclusion constraints | The constraint rejects an overlap on a real insert |
| `lib/domain/scheduling` with `getAvailability`, `assertSlotBookable`, `buildOccupiedInterval` | Every test in `05-scheduling-engine.md` §8 passes, plus the DST matrix |
| The availability query as one SQL statement with the GiST indexes | `sched-q-01`, `sched-q-02`, `sched-perf-01` |
| `/app/availability` editor with the consequence preview | Stories + E2E |
| `/b/[slug]` steps 1–4, `.ics`, the URL state, the silent refresh | Every case B1–B23 in `01-customer-booking.md` §11 |
| The confirmation page, the policy notice, the manage token | — |
| The booking page cache (`revalidate: 60`, tagged) and the 30 s availability cache | Performance budgets §1 and §2 |
| Holds and the expiry job | `sched-hold-01…03`, `book-27`, `book-28` |
| The exclusion-violation error path with alternatives | The concurrency tests |

**Gate:** matrix §3, §7; the booking-flow a11y checklist (the most important one); the LCP budget.

---

## Phase 6 — Calendar

**Duration target: 3 weeks** · **Capabilities: `CAP-APT-03` (status), the calendar, `CAP-APT-07`**

| Deliverable | Exit criterion |
|---|---|
| Migration: no new tables (the schema landed in Phase 5); the indexes for the calendar query | Applies from zero |
| The calendar component: day/week/month/agenda, five densities, drag, resize, keyboard move | Stories + E2E |
| The intercepting-route drawer (`@drawer`) with focus management and scroll restoration | E2E |
| The transitions endpoint and the action row that reads it | `GET /appointments/{id}/transitions` |
| Check-in, complete, no-show, undo, auto-complete job | `07-workflows/02-appointment-lifecycle.md` §10 |
| The attention badge and the closing review | E2E |
| The admin booking composer, walk-in, rebook, add-service-to-appointment | — |
| Realtime + the 20 s poll + the stale chip | E2E (realtime off) |

**Gate:** matrix §3, §8 (`O1`–`O22`, `cal-23`–`cal-30`); the calendar a11y checklist; the INP budget.

---

## Phase 7 — Clients and forms

**Duration target: 3 weeks** · **Capabilities: `CAP-CLI-01` … `CAP-CLI-07`, `CAP-CAT-09`**

| Deliverable | Exit criterion |
|---|---|
| Migration 0007: clients, client_accounts, client_notes, client_merge_log; 0010: forms, form_fields, form_submissions | Applies from zero, with RLS |
| Client dedupe inside the booking transaction | `C1`, `C2`, `C3` |
| `/app/clients`, `/clients/[id]` (tabs), merge | Stories + E2E |
| The form builder, renderer, the sensitive-field encryption (ADR-0012) | The masking test, the reveal audit |
| Check-in blocked by an outstanding required form | `C7` |
| Field-level encryption and its audit | The security test |
| The client portal `/me` (magic link) | E2E, including a screen-reader pass |

**Gate:** matrix §2, §4; the client-record a11y checklist.

---

## Phase 8 — Policies, communications, calendar sync

**Duration target: 3 weeks** · **Capabilities: `CAP-PAY-11`, `CAP-COM-01` … `CAP-COM-07`, `CAP-APT-04`, `CAP-APT-05`, `CAP-APT-10`, `CAP-CLI-08`**

| Deliverable | Exit criterion |
|---|---|
| Migration: cancellation_policies (versioned), notification_templates, notification_deliveries, calendar_connections, external_busy_blocks | Applies from zero |
| The policy engine (pure), the version preview, the 720 generated cases | `policy-01` … `policy-08` |
| Cancellation and reschedule from `/manage` with the preview | `B12`, `B13`, `B14` |
| The notification system: templates, the matrix UI, SMS off by default with the cost, quiet hours | The delivery log |
| The two-way calendar sync with the channel model, the conflict list, and the paused-sync chip | `pay-09` … `pay-11`, the sync tests |
| The time-zone display everywhere | The zone-label tests |
| The client area's manage flow | `C9`, `C10` |
| `07-jobs/01` outbox and the job runner | `job-01` … `job-10` |

**Gate:** matrix §6, §9 (Goog-09…11), §10, §3 (the sync cases).

---

## Phase 9 — Commerce

**Duration target: 4 weeks** · **Capabilities: `CAP-PAY-01` … `CAP-PAY-13`**

| Deliverable | Exit criterion |
|---|---|
| Migrations 0011: visits, visit_lines, payments, saved_payment_methods, refunds, invoices, invoice_sequences; 0012: discounts, tax_rates | Applies from zero, with append-only triggers |
| Stripe Connect onboarding, `account.updated` handling | Onboarding E2E |
| Deposits and card on file: SetupIntent, off-session charges, the honest copy | `P1` … `P4`, `B9`, `B10` |
| Checkout: lines, discounts, tax, tip, split payment, finalise | Every case in `03-payments-and-policies.md` §7, plus the money property tests |
| Manual cash and terminal payments | `P17` |
| Refunds | `P8`, `P13` |
| Invoice numbering under concurrency | `money-09` |
| The Stripe webhook, idempotency, the orphans sweep, reconciliation | `pay-01` … `pay-08` |
| The Stripe Connect settings UI with the exact requirements | — |
| The shift report and payout report | `R10` |

**Gate:** matrix §5, §9, §11; the checkout usability test (≤ 45 s).

---

## Phase 10 — Reporting

**Duration target: 2 weeks** · **Capabilities: `CAP-REP-01` … `CAP-REP-07`**

| Deliverable | Exit criterion |
|---|---|
| Materialised views `mv_visits_daily`, `mv_occupancy_daily`, and the refresh job | `R11` (performance) |
| `/app/insights` and the five reports with accessible tables | Every chart with a table behind it |
| Every metric defined once in `lib/domain/reporting/metrics.ts` | `rep-16`, `rep-17` |
| CSV exports | `R14` |
| The past-due list and the gap prompt | `C17` |

**Gate:** matrix §11, §12.

---

## Phase 11 — Packages, memberships, gift cards

**Duration target: 2 weeks** · **Capabilities: `CAP-PAY-07` … `CAP-PAY-10`**

| Deliverable | Exit criterion |
|---|---|
| Packages, purchases, the ledger; memberships, subscriptions; gift cards, transactions; discount codes | Applies from zero |
| Redemption in checkout, balances under lock | `money-12`, `money-13`, `C8` |
| Membership renewal job, dunning, cancellation | `C11` |
| Gift card issuance and the public balance page | `C12` |

**Gate:** matrix §5 (`m13`, `m14`).

---

## Phase 12 — Platform and operations

**Duration target: 3 weeks** · **Capabilities: `CAP-PLT-01` … `CAP-PLT-08`, `CAP-ENG-01` … `CAP-ENG-05`**

| Deliverable | Exit criterion |
|---|---|
| The `/api/v1` REST surface and the generated OpenAPI | The contract test; the OpenAPI diff |
| API keys with scopes, rotation, rate limits | `auth-04`, `auth-05` |
| Outbound webhooks: registration, signing, retries, the delivery log | `pay-11` … `pay-13` |
| The embed widget `v1.js`, the iframe route, the height negotiation, the CSP | `06-api/05-embed-widget.md` §11 |
| Reviews with the rating gate; the waitlist with offers | `C14`, `C15`, `C16` |
| `/ops`: tenants, jobs, deliveries, audit, impersonation | `rls-13`, `rls-14` |
| The data export and the deletion flow | `S12` |
| Feature flags per tenant | — |
| Booking attribution | — |

**Gate:** matrix §4, §10; `06-api` files complete.

---

## Phase 13 — Hardening and launch

**Duration target: 3 weeks** · **Capabilities: all, re-verified**

| Deliverable | Exit criterion |
|---|---|
| Marketing site (`/`, `/pricing`, `/accessibility`) with the accessibility statement | `03-design/07-accessibility.md` §6 |
| The full E2E suite at three time zones | 3 consecutive green runs |
| The load test at 10× the design point | Budgets pass |
| The restore and migration rehearsals | Recorded |
| The alert rehearsal | One alert fired deliberately |
| The runbooks | Every incident in `04-architecture/09-security-and-observability.md` §9 has one |
| The security review | Every threat in the model has a test |
| The documentation pass over every blueprint document | No contradiction between docs and code |
| The onboarding time re-measured with five real businesses | ≤ 10 min |

**Gate:** the release gate (`08-quality/04-definition-of-done.md` §3).

---

## 14. The summary table

| Phase | Weeks (target) | Capabilities | The one thing it must prove |
|---|---|---|---|
| 0 Foundation | 0.5 | — | A fresh clone works |
| 1 Identity | 1 | ID-01…07 | A tenant is isolated by the database, not by code |
| 2 Design system | 1 | — | Every component exists in all states |
| 3 Shell + setup | 3 | ID-03…07 | A business is bookable in 10 minutes |
| 4 Catalogue | 2 | CAT-01…12 | A service determines availability |
| 5 Availability + booking | 4 | SCH, APT-01/02/09/10 | Two customers cannot take one slot |
| 6 Calendar | 3 | APT-03/07 | A practitioner can run a day without leaving it |
| 7 Clients + forms | 3 | CLI-01…07 | A booking creates the right single client |
| 8 Policies + comms + sync | 3 | PAY-11, COM, APT-04/05/10 | A policy is versioned and enforceable |
| 9 Commerce | 4 | PAY-01…13 | The money is right, and the books balance |
| 10 Reporting | 2 | REP-01…07 | One definition per number |
| 11 Packages etc. | 2 | PAY-07…10 | A balance cannot go negative or be used twice |
| 12 Platform + ops | 3 | PLT, ENG | The API is a contract, not a mirror |
| 13 Hardening | 3 | all | Nothing regressed, and the alerts work |

Total: **34 weeks** at one experienced full-time engineer, which is the honest figure for this scope. A team of
three halves it only in the phases that are parallelisable (2, 10, 11, and 13's remediation), which is
roughly 22 weeks.

These are estimates with a named basis, not commitments. The *sequence* is the commitment.
