# MASTERPROMPT.md — Bookwise

**This is the single starting point.** If you are an AI coding agent or a new engineer, read this file first,
then follow §2. Do not begin writing code before finishing §2.

**Nothing is implemented in this repository yet.** That is deliberate: these documents are the specification, and
the implementation is yours to write against them.

---

## 1. What you are building

**Bookwise** is a service booking and management platform. A business publishes its real availability and takes
bookings; a customer books in under sixty seconds on a phone without an account; staff run their day from one
screen; the owner sees the money.

Two surfaces, one system: the **booking page** (`/b/[slug]`, public, fast, generous) and the **workspace**
(`/app`, dense, keyboard-first, operational), plus a client area (`/me`) and an internal console (`/ops`).

The full definition is [`blueprints/01-product/product-definition.md`](blueprints/01-product/product-definition.md).
**Read it before writing code.** It is short, and everything below depends on it.

---

## 2. Reading order — mandatory, in this sequence

Read each file completely before starting the phase it belongs to. A phase's prerequisites are listed in
[`blueprints/09-delivery/01-phases.md`](blueprints/09-delivery/01-phases.md).

### 2.1 Before you write a single line

| # | Document | Why you read it now |
|---|---|---|
| 1 | [`blueprints/01-product/product-definition.md`](blueprints/01-product/product-definition.md) | What the product is, its non-goals, the capability IDs, the success metrics |
| 2 | [`blueprints/01-product/domain-glossary.md`](blueprints/01-product/domain-glossary.md) | **The vocabulary.** Every identifier you write derives from it |
| 3 | [`blueprints/00-index.md`](blueprints/00-index.md) | The map and the dependency graph |
| 4 | [`blueprints/03-design/01-principles.md`](blueprints/03-design/01-principles.md) | The five principles every screen is judged against |
| 5 | [`blueprints/04-architecture/01-system-overview.md`](blueprints/04-architecture/01-system-overview.md) | The shape, the request paths, the caching, the failure containment |
| 6 | [`blueprints/04-architecture/02-tech-stack.md`](blueprints/04-architecture/02-tech-stack.md) | The locked stack, and what is deliberately excluded |
| 7 | [`blueprints/09-delivery/01-phases.md`](blueprints/09-delivery/01-phases.md) | The thirteen phases and their order |

### 2.2 Before Phase 0

| # | Document |
|---|---|
| 8 | [`blueprints/03-design/02-tokens-color.md`](blueprints/03-design/02-tokens-color.md) |
| 9 | [`blueprints/03-design/03-typography.md`](blueprints/03-design/03-typography.md) |
| 10 | [`blueprints/03-design/04-spacing-layout-grid.md`](blueprints/03-design/04-spacing-layout-grid.md) |
| 11 | [`blueprints/05-data/01-conventions.md`](blueprints/05-data/01-conventions.md) |
| 12 | [`blueprints/05-data/06-triggers.sql`](blueprints/05-data/06-triggers.sql) — every rule the database enforces by itself |
| 13 | [`blueprints/08-quality/04-definition-of-done.md`](blueprints/08-quality/04-definition-of-done.md) |
| 14 | [`blueprints/09-delivery/02-environments-ci-deployment.md`](blueprints/09-delivery/02-environments-ci-deployment.md) |

### 2.3 Before each phase, in addition

| Phase | Read |
|---|---|
| 1 Identity | [`04-architecture/03-multi-tenancy-and-authz.md`](blueprints/04-architecture/03-multi-tenancy-and-authz.md), [`05-data/04-rls-policies.sql`](blueprints/05-data/04-rls-policies.sql) |
| 2 Design system | [`03-design/05-components.md`](blueprints/03-design/05-components.md), [`03-design/06-interaction-and-motion.md`](blueprints/03-design/06-interaction-and-motion.md), [`03-design/07-accessibility.md`](blueprints/03-design/07-accessibility.md) |
| 3 Shell + setup | [`07-workflows/05-owner-setup-and-admin.md`](blueprints/07-workflows/05-owner-setup-and-admin.md), [`03-design/08-screen-inventory.md`](blueprints/03-design/08-screen-inventory.md) |
| 4 Catalogue | [`04-architecture/04-domain-model.md`](blueprints/04-architecture/04-domain-model.md) §2.2, [`05-data/02-schema-core.sql`](blueprints/05-data/02-schema-core.sql) |
| 5 Availability + booking | [`04-architecture/05-scheduling-engine.md`](blueprints/04-architecture/05-scheduling-engine.md) **entirely**, [`07-workflows/01-customer-booking.md`](blueprints/07-workflows/01-customer-booking.md), [`05-data/05-indexes-performance-seed.md`](blueprints/05-data/05-indexes-performance-seed.md) §2 |
| 6 Calendar | [`07-workflows/04-staff-daily-operations.md`](blueprints/07-workflows/04-staff-daily-operations.md), [`07-workflows/08-state-machines.md`](blueprints/07-workflows/08-state-machines.md), [`07-workflows/02-appointment-lifecycle.md`](blueprints/07-workflows/02-appointment-lifecycle.md) |
| 7 Clients + forms | [`07-workflows/06-clients-crm-and-retention.md`](blueprints/07-workflows/06-clients-crm-and-retention.md), ADR-0012 |
| 8 Policies + comms + sync | [`04-architecture/06-payments.md`](blueprints/04-architecture/06-payments.md), [`04-architecture/07-jobs-and-notifications.md`](blueprints/04-architecture/07-jobs-and-notifications.md), [`04-architecture/08-calendar-sync.md`](blueprints/04-architecture/08-calendar-sync.md), [`07-workflows/03-payments-and-policies.md`](blueprints/07-workflows/03-payments-and-policies.md) |
| 9 Commerce | [`04-architecture/06-payments.md`](blueprints/04-architecture/06-payments.md) **entirely**, [`05-data/03-schema-features.sql`](blueprints/05-data/03-schema-features.sql) §0011–0012 |
| 10 Reporting | [`07-workflows/07-reporting.md`](blueprints/07-workflows/07-reporting.md) |
| 11 Packages etc. | [`07-workflows/06-clients-crm-and-retention.md`](blueprints/07-workflows/06-clients-crm-and-retention.md) §4–6 |
| 12 Platform + ops | [`06-api/*`](blueprints/06-api/), [`04-architecture/09-security-and-observability.md`](blueprints/04-architecture/09-security-and-observability.md) |
| 13 Hardening | Everything, re-read as a checklist |

Reference documents (read when the question arises, not up front):
[`02-research/*`](blueprints/02-research/), [`10-decisions/adr-log.md`](blueprints/10-decisions/adr-log.md).

---

## 3. Non-negotiable rules

These are the rules whose violation makes the product wrong, not merely imperfect. Each is enforced somewhere in
the build. Read them twice.

### 3.1 The vocabulary is fixed

| Rule | Enforcement |
|---|---|
| Use the words in `01-product/domain-glossary.md` | Review |
| An **appointment** is the record; **booking** is the act. Never "booking" as a noun | Review |
| A **client** is a person served; a **user** is a login; a **member** is a person in the workspace | Review |
| A **visit** is the commercial event; never "order", "sale", "transaction" | Review |
| A **service** is what is booked; never "product", "item", "treatment" | Review |
| A **slot** is computed, never stored | Review + architecture |
| A **calendar** is an external Google/Microsoft calendar; our screen is the **schedule view** | Review |

### 3.2 Time

| Rule | Enforcement |
|---|---|
| All instants are `timestamptz` in UTC | DB types |
| Rules are wall-clock, materialised per date in the **location's** zone | Architecture + tests |
| A spring-forward time that does not exist is **never offered** | Test `sched-dst-01` |
| A fall-back time uses the **earlier** occurrence with `dst_ambiguous = true` | Test `sched-dst-02` |
| `Temporal` only; `Date` is banned in `lib/domain` and `lib/format` | Lint |
| `now()` from the database, never the app server | Architecture + review |
| The zone is shown when it differs from the viewer's | Design + test |
| A zone is never silently changed after it has history | DB trigger + copy |

### 3.3 Money

| Rule | Enforcement |
|---|---|
| Integer minor units only, never a float | Type + lint |
| Currency travels with the amount | Type + DB |
| Arithmetic only in `lib/domain/money`, formatting only in `lib/format/money` | Lint |
| A finalised payment is immutable; corrections are `Refund` rows | DB trigger |
| A price change never changes an existing appointment or visit (snapshots) | Test |
| Every total is recomputed server-side; the client's total is never trusted | Integration test |
| A deposit or card on file is **stated as such**, never implied as a held authorization | Copy review + ADR-0009 |

### 3.4 The double-booking guarantee

| Rule | Enforcement |
|---|---|
| Non-overlap is a **database exclusion constraint**, not an application check | Migration |
| The constraint lives on `public.occupancy`, because **PostgreSQL has no partial exclusion constraint** and a cancelled row must free its slot | Migration + trigger |
| The constraint's range is the **occupied** interval, including buffers | Generated columns |
| `23P01` becomes `slot_taken` with the three nearest alternatives, and the customer's input is retained | Integration test |
| The constraint covers class sessions and resources too | Migration |
| Any code path that inserts an appointment has a test that races it | Test matrix §3.2 |

### 3.5 Tenancy

| Rule | Enforcement |
|---|---|
| RLS on every table in `public` | Migration self-check |
| One policy per operation, always `to` a role | pgTAP + generated RLS |
| No `or auth.uid() is null` anywhere | Static test |
| `withTenant()` is the only connection path | Lint |
| A capability is checked at the guard, the action and RLS | Matrix §4 |
| An API key never exceeds the capabilities it was minted from | Integration test |
| The service-role key never reaches a client bundle | `bundle-guard` in CI |

### 3.6 The design system

| Rule | Enforcement |
|---|---|
| Colour, spacing, radius, type from tokens only | Lint: no arbitrary values, no literal colours |
| Contrast verified by the script, in both schemes | CI |
| One accent for state; no decorative colour | Review |
| Every component exists in every state, axe-clean | Storybook CI |
| Every drag has a keyboard equivalent | Test matrix |
| 44 px targets on touch, 16 px inputs on `/b` | Lint + test |
| `prefers-reduced-motion` removes transforms | Test |

### 3.7 Honesty (the principle that distinguishes this product)

| Rule | Where it applies |
|---|---|
| A policy is enforced only if there is an instrument; otherwise the copy says so | Booking page, manage page |
| A conflict is shown, never silently prevented or silently committed | Calendar |
| A change that affects existing bookings states the count and the list **before** saving | Settings |
| A policy change never applies retroactively | Policy versioning |
| An error says what survived ("nothing was charged") and the next action | Every error |
| Never a "success" without naming the thing that succeeded | Confirmation, toasts |
| Never an empty state without a next action | Every list, every empty grid |

---

## 4. How to execute

### 4.1 The loop, per phase

```
1. READ      the phase's documents (§2.3), completely
2. CHECK     the capability IDs the phase claims exist in product-definition §7
3. WRITE     the migration first (05-data), then the domain (lib/domain), then the
             action/handler (lib/actions, app/api), then the components, then the route
4. TEST      each row of 08-quality/02-test-matrix.md assigned to the phase, named by its ID
5. VERIFY    npm run verify — lint, typecheck, unit, db, integration, build, storybook, e2e, axe
6. REPORT    the phase checklist in docs/phases/N.md, with every row of the phase gate
7. STOP      for the phase gate review in 08-quality/04-definition-of-done.md §2
```

**Do not start phase N+1 before phase N's gate passes.** The ordering exists because a later phase's tests
depend on an earlier phase's invariants, and building out of order produces a stack of assumptions that
collapses at the first real concurrency test.

### 4.2 The order inside a phase

```
migration → schema test → domain function → unit test → domain test with a real DB →
action/handler → integration test → component + story → screen → e2e → a11y → budgets
```

**Why the migration first.** The schema enforces invariants the domain relies on (the exclusion constraint,
the enum, the `not null`). Writing the domain first produces code that assumes a guarantee the database does
not make.

**Why the domain before the action.** An action that contains logic cannot be tested without HTTP; a domain
function can. The action is a thin wrapper by construction, not by discipline.

### 4.3 What to do when a document is ambiguous

```
1. Search the other documents for the same concept (00-index.md names where it lives)
2. If a normative document answers it, that answer is the rule
3. If two normative documents disagree, that is a defect: resolve it and update both
   in the same PR, or write an ADR
4. If nothing answers it, make the smallest decision that is reversible, write it as an ADR,
   and record it. Do not invent a silent convention.
```

**Never do this:** invent a field, a status, a route, a component, or a metric that is not in the blueprints.
If it is needed, it is added to the right document first — in the same PR — and then implemented.

### 4.4 What to do when a document is wrong

The documents are not sacred, but they are **not silently overridable**. Fix them:

| Situation | Action |
|---|---|
| A document has a typo, or a missing example | Edit it |
| A document's number is unachievable | Edit the budget, and say why in the PR |
| A document's decision is wrong | Write an ADR that supersedes it, edit the document, edit this file's §3 if it is a rule |
| A document contradicts the code | One of them is wrong; decide, fix, and say which |
| Two documents contradict each other | Resolve and edit both in the same PR |

---

## 5. The hard parts, named

These are the places where implementations usually go wrong. Each has a document and a test; read the
document before writing the code.

| Hard part | Why it is hard | Read | Test |
|---|---|---|---|
| **DST and wall-clock rules** | A rule is not an instant; a duration is not a wall clock | `04-architecture/05-scheduling-engine.md` §2 | `sched-dst-01…05` |
| **Buffers inside the occupancy range** | The customer sees 45 min; the system reserves 75 | §4.3 of the same | `sched-buf-01`, `sched-buf-02` |
| **The double-booking race** | Two requests, one slot, one second | §4 of the same | `§3.2` of the test matrix |
| **Deposits vs card authorizations** | An authorization cannot survive until the appointment | `04-architecture/06-payments.md` §3 | §7 of `07-workflows/03` |
| **Policy versioning** | A policy change must not rewrite history | §7.1 of `06-payments.md` | `policy-05…08` |
| **Money rounding and allocation** | A total that does not equal the sum of its lines | `04-architecture/06-payments.md` §1 | `money-01…05` |
| **RLS deny paths** | A policy that allows is easy; one that denies is the guarantee | `05-data/04-rls-policies.sql` | §4 of the matrix |
| **Calendar sync stale data** | A stale block under-offers (safe); ignoring it over-offers | `04-architecture/08-calendar-sync.md` §3 | `pay-09…11` |
| **The outbox in the same transaction** | A side effect that can be lost or double-sent | `04-architecture/07-jobs-and-notifications.md` | `job-01…10` |
| **The calendar's density and accessibility together** | A grid that is readable and navigable | `07-workflows/04-staff-daily-operations.md` | `O1…O22`, `cal-23…30` |
| **The booking page's LCP with honest availability** | No client-side computation, no spinner | `04-architecture/01-system-overview.md` §2.1 | `book-24…26`, `perf-01` |

---

## 6. The Definition of Done, in one paragraph

A task is done when it implements a named row of a normative document, has a test whose name carries the
matrix ID, passes `npm run verify`, respects the budgets, adds no arbitrary value or literal colour or leaked
secret, and either updates the documentation it contradicts or adds an ADR. A phase is done when its gate in
`08-quality/04-definition-of-done.md` §2 passes, including a human walkthrough of the phase's flows by someone
other than the implementer. A release is done when its gate in §3 passes. Full detail:
[`blueprints/08-quality/04-definition-of-done.md`](blueprints/08-quality/04-definition-of-done.md).

---

## 7. The first ten minutes

If you have just opened this repository:

```bash
# 1. read the four documents in the short path
#    product-definition, principles, system-overview, phases

# 2. ask nothing; the documents answer the questions they can

# 3. start Phase 0
```

```
Phase 0 deliverables, in order:
  package.json, tsconfig.json, eslint.config.mjs, prettier, husky
  styles/tokens.css           ← every token from 03-design/02, 03, 04
  scripts/verify-contrast.ts   ← and the committed contrast matrix
  docker-compose.yml           ← Postgres 17 with btree_gist
  lib/db/, supabase/migrations/0001_extensions_and_schemas.sql
  next.config.js, app/layout.tsx, app/page.tsx
  .github/workflows/ci.yml     ← lint, typecheck, unit, db, build, bundle size, contrast
  .storybook/                  ← with the token presets and both schemes
  scripts/seed.ts              ← the three-tenant fixture
  docs/phases/0.md             ← the completed gate checklist
```

**Do not** start with the booking page. Do not start with the database schema. Start with the token file and
the lint rules, because they are what make every later file consistent, and they are the only part of the build
that cannot be retrofitted.

---

## 8. Where each kind of question is answered

| Question | Document |
|---|---|
| What is this product, and what is it not? | `01-product/product-definition.md` |
| What is this concept called? | `01-product/domain-glossary.md` |
| What does a real business do? | `02-research/workflows-research.md` |
| What do the reference products do in this screen? | `02-research/ux-patterns.md`, `design-references.md` |
| What colour / size / spacing? | `03-design/02`, `03`, `04` |
| Which components exist, and in which states? | `03-design/05-components.md` |
| How does focus move, how long is the animation? | `03-design/06-interaction-and-motion.md` |
| What must be accessible, and how is it tested? | `03-design/07-accessibility.md` |
| Which route am I building? | `03-design/08-screen-inventory.md` |
| How do the pieces fit, and how is it deployed? | `04-architecture/01-system-overview.md` |
| What may I add as a dependency? | `04-architecture/02-tech-stack.md` |
| Who may see what? | `04-architecture/03-multi-tenancy-and-authz.md` |
| What is the entity and its invariants? | `04-architecture/04-domain-model.md` |
| How is availability computed? | `04-architecture/05-scheduling-engine.md` |
| How is money handled? | `04-architecture/06-payments.md` |
| How does a side effect happen exactly once? | `04-architecture/07-jobs-and-notifications.md` |
| How does the external calendar work? | `04-architecture/08-calendar-sync.md` |
| What is logged, and what is a threat? | `04-architecture/09-security-and-observability.md` |
| Which file does this code go in? | `04-architecture/10-frontend-architecture.md` |
| What column, type, index? | `05-data/01`, `02`, `03`, `05` |
| What policy, and what grant? | `05-data/04-rls-policies.sql` |
| Which trigger enforces this? | `05-data/06-triggers.sql` |
| What is the endpoint's shape? | `06-api/01`, `02` |
| What is the server action's shape? | `06-api/03-server-actions.md` |
| How do webhooks verify and retry? | `06-api/04-webhooks.md` |
| How does the embed work? | `06-api/05-embed-widget.md` |
| What does the customer see at each step? | `07-workflows/01-customer-booking.md` |
| What is the status machine? | `07-workflows/08-state-machines.md` |
| What is tested, and where? | `08-quality/01`, `02` |
| What is the budget, and how is it measured? | `08-quality/03-performance-budgets.md` |
| What is done? | `08-quality/04-definition-of-done.md` |
| What order do I build in? | `09-delivery/01-phases.md` |
| How does CI and a release work? | `09-delivery/02-environments-ci-deployment.md` |
| What happens when it breaks? | `09-delivery/03-runbooks-and-analytics.md` |
| Why was this decided this way? | `10-decisions/adr-log.md` |
| Where did this claim come from? | `02-research/technical-sources.md` |

---

## 9. What this repository is not

- It is not a starter template. There is no code, and there is no scaffolding to fill in.
- It is not a proposal. Every normative statement is a requirement.
- It is not exhaustive of every feature a booking product could have. The non-goals in
  `01-product/product-definition.md` §6 are decisions, and rough edges are deliberate.

---

## 10. One paragraph to carry

A business promises a time to a customer. **Bookwise's whole job is to keep that promise exactly** — the time shown
is the time that exists, the money stated is the money charged, the policy agreed is the policy applied, and the
calendar the staff sees is the day that will actually happen. Every rule in these blueprints exists to protect that
promise, every test exists to prove it, and every design decision exists to make it obvious.

Build it in order, test each layer where only that layer can be tested, and do not ship a phase whose gate has
not passed. The documents will answer almost every question; where they do not, decide, record it in an ADR, and
move on.
