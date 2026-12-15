# Blueprint Index

The complete documentation set for Bookwise. Every file below is normative unless a document
explicitly marks a section as *optional*, *future*, or *open question*.

- **Normative** — the implementer must comply. Deviations require an ADR (`10-decisions/adr-log.md`).
- **Reference** — evidence and rationale. Read it, but it does not constrain implementation choices
  beyond what the normative documents already state.

---

## 1. Document map

| # | Document | Type | Purpose |
|---|---|---|---|
| **Product** ||||
| 1.1 | [`01-product/product-definition.md`](./01-product/product-definition.md) | Normative | Vision, scope, non-goals, personas, jobs-to-be-done, capability inventory, success metrics |
| 1.2 | [`01-product/domain-glossary.md`](./01-product/domain-glossary.md) | Normative | The exact vocabulary. Every identifier in code and UI derives from it |
| **Research** ||||
| 2.1 | [`02-research/workflows-research.md`](./02-research/workflows-research.md) | Reference | How booking businesses actually operate, customer and staff side, sourced |
| 2.2 | [`02-research/ux-patterns.md`](./02-research/ux-patterns.md) | Reference → normative via 03-design | Patterns observed in production booking products, with what to adopt and what to reject |
| 2.3 | [`02-research/design-references.md`](./02-research/design-references.md) | Reference | Selected visual references with the specific quality borrowed from each |
| 2.4 | [`02-research/technical-sources.md`](./02-research/technical-sources.md) | Reference | Scheduling/time research, payments and policy research, source register with dates |
| **Design system** ||||
| 3.1 | [`03-design/01-principles.md`](./03-design/01-principles.md) | Normative | The five principles every screen is judged against |
| 3.2 | [`03-design/02-tokens-color.md`](./03-design/02-tokens-color.md) | Normative | Full token set; colour scales, semantic mapping, light and dark |
| 3.3 | [`03-design/03-typography.md`](./03-design/03-typography.md) | Normative | Type families, scale, numeric handling, two surface modes |
| 3.4 | [`03-design/04-spacing-layout-grid.md`](./03-design/04-spacing-layout-grid.md) | Normative | Spacing scale, radii, elevation, grid, page shells, density modes |
| 3.5 | [`03-design/05-components.md`](./03-design/05-components.md) | Normative | Component inventory, variants, states, anatomy, do/don't |
| 3.6 | [`03-design/06-interaction-and-motion.md`](./03-design/06-interaction-and-motion.md) | Normative | Feedback, loading, empty/error states, keyboard, motion |
| 3.7 | [`03-design/07-accessibility.md`](./03-design/07-accessibility.md) | Normative | WCAG 2.2 AA conformance plan, per-component obligations, test method |
| 3.8 | [`03-design/08-screen-inventory.md`](./03-design/08-screen-inventory.md) | Normative | Every route, its purpose, layout, states, and the components it uses |
| 3.9 | [`03-design/09-ui-screen-specs.md`](./03-design/09-ui-screen-specs.md) | **Normative — the copy sheet** | Fifteen screens with the numbers, the component tree, the exact copy and the acceptance diff |
| 3.10 | [`03-design/10-design-clone-protocol.md`](./03-design/10-design-clone-protocol.md) | Normative | How to reverse engineer a reference screen with the **REA skill**, measure it, map it to tokens, and verify the diff |
| **Architecture** ||||
| 4.1 | [`04-architecture/01-system-overview.md`](./04-architecture/01-system-overview.md) | Normative | Containers, request paths, data flow, caching and realtime strategy |
| 4.2 | [`04-architecture/02-tech-stack.md`](./04-architecture/02-tech-stack.md) | Normative | Locked stack with versions, rationale, and what is deliberately excluded |
| 4.3 | [`04-architecture/03-multi-tenancy-and-authz.md`](./04-architecture/03-multi-tenancy-and-authz.md) | Normative | Tenancy model, roles, RLS strategy, session context |
| 4.4 | [`04-architecture/04-domain-model.md`](./04-architecture/04-domain-model.md) | Normative | Aggregates, invariants, relationships |
| 4.5 | [`04-architecture/05-scheduling-engine.md`](./04-architecture/05-scheduling-engine.md) | Normative | The availability algorithm, DST rules, concurrency, holds |
| 4.6 | [`04-architecture/06-payments.md`](./04-architecture/06-payments.md) | Normative | Money model, Stripe integration, deposits, holds, Connect, refunds, reconciliation |
| 4.7 | [`04-architecture/07-jobs-and-notifications.md`](./04-architecture/07-jobs-and-notifications.md) | Normative | Job queue, reminder scheduling, template system, delivery tracking |
| 4.8 | [`04-architecture/08-calendar-sync.md`](./04-architecture/08-calendar-sync.md) | Normative | Two-way Google/Microsoft sync, watch channels, conflict rules |
| 4.9 | [`04-architecture/09-security-and-observability.md`](./04-architecture/09-security-and-observability.md) | Normative | Threat model, secrets, PII, logging, metrics, tracing, alerting |
| 4.10 | [`04-architecture/10-frontend-architecture.md`](./04-architecture/10-frontend-architecture.md) | Normative | Component layers, state rules, forms, data fetching, error boundaries |
| **Data** ||||
| 5.1 | [`05-data/01-conventions.md`](./05-data/01-conventions.md) | Normative | Naming, types, keys, money, time, soft delete, migration policy |
| 5.2 | [`05-data/02-schema-core.sql`](./05-data/02-schema-core.sql) | Normative | Identity, tenancy, catalog, scheduling |
| 5.3 | [`05-data/03-schema-features.sql`](./05-data/03-schema-features.sql) | Normative | Commerce, clients, engagement, platform, ops |
| 5.4 | [`05-data/04-rls-policies.sql`](./05-data/04-rls-policies.sql) | Normative | Row-level security for every tenant table |
| 5.5 | [`05-data/05-indexes-performance-seed.md`](./05-data/05-indexes-performance-seed.md) | Normative | Index plan, query patterns, seed/fixture data |
| 5.6 | [`05-data/06-triggers.sql`](./05-data/06-triggers.sql) | Normative | Every trigger: `updated_at`, immutability, append-only, balances, transition guards |
| **API** ||||
| 6.1 | [`06-api/01-conventions.md`](./06-api/01-conventions.md) | Normative | Transport, auth, errors, pagination, idempotency, versioning |
| 6.2 | [`06-api/02-rest-endpoints.md`](./06-api/02-rest-endpoints.md) | Normative | Complete endpoint catalogue with payloads |
| 6.3 | [`06-api/03-server-actions.md`](./06-api/03-server-actions.md) | Normative | Dashboard mutation surface (no REST duplication) |
| 6.4 | [`06-api/04-webhooks.md`](./06-api/04-webhooks.md) | Normative | Inbound providers, outbound subscriptions, signing, retries |
| 6.5 | [`06-api/05-embed-widget.md`](./06-api/05-embed-widget.md) | Normative | Embeddable booking widget: architecture, contract, theming |
| **Workflows** ||||
| 7.1 | [`07-workflows/01-customer-booking.md`](./07-workflows/01-customer-booking.md) | Normative | The booking wizard, step by step, with every state |
| 7.2 | [`07-workflows/02-appointment-lifecycle.md`](./07-workflows/02-appointment-lifecycle.md) | Normative | Lifecycle, reschedule, cancel, no-show, late arrival |
| 7.3 | [`07-workflows/03-payments-and-policies.md`](./07-workflows/03-payments-and-policies.md) | Normative | Deposits, prepay, fees, policy enforcement timing |
| 7.4 | [`07-workflows/04-staff-daily-operations.md`](./07-workflows/04-staff-daily-operations.md) | Normative | Calendar, check-in, walk-ins, day close |
| 7.5 | [`07-workflows/05-owner-setup-and-admin.md`](./07-workflows/05-owner-setup-and-admin.md) | Normative | Onboarding, settings, team, availability editor |
| 7.6 | [`07-workflows/06-clients-crm-and-retention.md`](./07-workflows/06-clients-crm-and-retention.md) | Normative | Client records, notes, packages, memberships, gift cards, reviews, waitlist |
| 7.7 | [`07-workflows/07-reporting.md`](./07-workflows/07-reporting.md) | Normative | Metrics definitions, dashboards, exports |
| 7.8 | [`07-workflows/08-state-machines.md`](./07-workflows/08-state-machines.md) | Normative | Every status enum as an explicit state machine with allowed transitions |
| **Quality** ||||
| 8.1 | [`08-quality/01-testing-strategy.md`](./08-quality/01-testing-strategy.md) | Normative | Test pyramid, tooling, database and E2E approach |
| 8.2 | [`08-quality/02-test-matrix.md`](./08-quality/02-test-matrix.md) | Normative | Required cases per module |
| 8.3 | [`08-quality/03-performance-budgets.md`](./08-quality/03-performance-budgets.md) | Normative | Numeric budgets and how they are measured |
| 8.4 | [`08-quality/04-definition-of-done.md`](./08-quality/04-definition-of-done.md) | Normative | Per-task, per-phase and release acceptance gates |
| **Delivery** ||||
| 9.1 | [`09-delivery/01-phases.md`](./09-delivery/01-phases.md) | Normative | The 13 phases, their order, deliverables, exit criteria |
| 9.2 | [`09-delivery/02-environments-ci-deployment.md`](./09-delivery/02-environments-ci-deployment.md) | Normative | Environments, CI pipeline, migrations, release process |
| 9.3 | [`09-delivery/03-runbooks-and-analytics.md`](./09-delivery/03-runbooks-and-analytics.md) | Normative | Operational runbooks, incident playbooks, analytics event schema |
| 9.4 | [`09-delivery/04-codespaces.md`](./09-delivery/04-codespaces.md) | **Normative** | The only environment: GitHub Codespaces on the 2-core machine, the 60-hour budget, and no local install |
| **Decisions** ||||
| 10.1 | [`10-decisions/adr-log.md`](./10-decisions/adr-log.md) | Normative | ADR-0001 … ADR-0018 with context, decision, consequences, alternatives |

---

## 2. Dependency graph

Read in this order; later documents assume the earlier ones.

```
product-definition ──┬── domain-glossary ──┬── domain-model ──┬── schema (05-data)
                     │                     │                  ├── api (06)
                     │                     └── scheduling ────┘
                     ├── research ─────────── design-references ── principles
                     │                                              └── tokens ── components
                     │                                                        └── screen-inventory
                     │                                                              └── ui-screen-specs
                     │                                                                    └── clone-protocol
                     └── tech-stack ── system-overview ── (payments, jobs, sync, security, frontend)
                                                                     └── phases ── codespaces
```

**Hard dependencies** (do not start the dependent before the prerequisite is settled):

| Must exist first | Before starting |
|---|---|
| `product-definition` | everything |
| `domain-glossary` | `04-domain-model`, `05-data/*`, `06-api/*` |
| `design tokens + components` | `08-screen-inventory`, `09-ui-screen-specs`, any UI phase |
| `09-ui-screen-specs` + `10-design-clone-protocol` | A screen's implementation, and its verification row before the phase gate |
| `09-delivery/04-codespaces.md` | **Phase 0** — nothing runs without the environment |
| `05-data/02,03` (schema) | any backend phase |
| `05-data/04` (RLS) | **any phase that reads tenant data**, without exception |
| `08-state-machines` | `07-workflows/*`, appointment and payment code |
| `08-quality/04` (DoD) | Phase 0 sign-off |

---

## 3. How to use this set

**If you are an AI coding agent:** read [`../MASTERPROMPT.md`](../MASTERPROMPT.md). It is the
execution contract. This index is its map.

**If you are a human developer:** read the four documents in the short path
(`product-definition` → `01-principles` → `01-system-overview` → `01-phases`), then read the specific
documents for the phase you are about to work on, as listed in that phase's header.

**If you are a reviewer:** `08-quality/04-definition-of-done.md` is your checklist, and
`03-design/07-accessibility.md` plus `03-design/05-components.md` are the acceptance surface for UI.

---

## 4. Conventions used in these documents

- `MUST` / `MUST NOT` — hard requirement. Violation is a defect.
- `SHOULD` / `SHOULD NOT` — expected; deviation needs a one-line justification in the PR.
- `MAY` — optional.
- `[[TBD: …]]` — an explicit open question. **There are no `TBD`s in normative documents.** Anything
  genuinely undecided is written as an *Open question* with a named owner and deadline, not left
  blank.
- Code identifiers are `mono`. Table names are `snake_case` plural. Route paths are absolute.
- Every numeric budget is a threshold with a measurement method, never an adjective.
- Sources are cited as `[S-n]` and resolved in `02-research/technical-sources.md`.

---

## 5. Change control

These documents are versioned with the code. A change in behaviour that contradicts a normative
document requires **both** the code change and a document change in the same pull request, or an ADR
if the document is being overridden rather than corrected.

| Change type | Required artefact |
|---|---|
| Typo, clarification, added example | Direct edit |
| New field on an existing endpoint (additive) | Edit `06-api`, bump minor |
| New table or column | Edit `05-data`, migration, migration test |
| New component or variant | Edit `03-design/05-components.md` + Storybook story |
| New screen or a changed layout | Edit `03-design/08-screen-inventory.md` **and** `03-design/09-ui-screen-specs.md`, with a capture and a mapping table |
| A new reference product, or a re-measurement | Edit `03-design/09-ui-screen-specs.md`'s mapping table and `02-research/design-references.md`, with the date |
| Reversal of a decision in an ADR | New superseding ADR |
| Change to a locked stack choice | ADR + `04-architecture/02-tech-stack.md` edit |
| Change to the machine type or a prebuild | ADR + `09-delivery/04-codespaces.md` edit; it changes the hours available |
