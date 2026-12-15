# Bookwise

**A complete service booking and management platform — customer booking through business administration.**

> This repository currently contains **blueprints only**. Nothing is implemented yet.
> Start at [`MASTERPROMPT.md`](./MASTERPROMPT.md). It is the single entry point for an AI coding agent
> or a human team, and it links every other document.

---

## What Bookwise is

Bookwise lets a service business — a salon, clinic, studio, workshop, consultancy, training
provider, repair shop — publish real availability and take bookings online, then run the
day-to-day operation from one consistent product: calendar, staff and resource scheduling,
client records, intake forms, deposits and payments, reminders, packages and memberships,
waitlists, reviews and reporting.

Two surfaces, one system:

| Surface | Audience | Lives at |
|---|---|---|
| **Booking** | The end customer, on a phone, in a hurry, possibly at 11pm | `/b/[org]` — public, fast, no account required |
| **Workspace** | Owner, manager, front desk, practitioner | `/app` — dense, keyboard-first, multi-location |
| **Client area** | Returning customer | `/me` — appointments, receipts, packages |

## Repository layout

```
.
├── MASTERPROMPT.md          ← START HERE. Execution contract for the build.
├── blueprints/
│   ├── 00-index.md          ← Map of every document, reading order, dependency graph
│   ├── 01-product/          ← What we are building and why
│   ├── 02-research/         ← Evidence: workflows, UX patterns, references, sources
│   ├── 03-design/           ← The design system and the screen specs. Binding.
│   ├── 04-architecture/     ← System design, algorithms, decisions
│   ├── 05-data/             ← Postgres schema, RLS policies, triggers, indexes
│   ├── 06-api/              ← HTTP surface, server actions, webhooks, embed
│   ├── 07-workflows/        ← Screen-by-screen flows and state machines
│   ├── 08-quality/          ← Testing, performance budgets, definition of done
│   ├── 09-delivery/         ← Phases, Codespaces, environments, deployment, runbooks
│   └── 10-decisions/        ← Architecture decision log
```

**Everything runs in GitHub Codespaces on the 2-core machine** — 60 active hours a month from a free account's
120 core-hours. There is no local install: see [`blueprints/09-delivery/04-codespaces.md`](./blueprints/09-delivery/04-codespaces.md).

## Reading order (short version)

1. [`MASTERPROMPT.md`](./MASTERPROMPT.md)
2. [`blueprints/00-index.md`](./blueprints/00-index.md)
3. [`blueprints/01-product/product-definition.md`](./blueprints/01-product/product-definition.md)
4. [`blueprints/03-design/01-principles.md`](./blueprints/03-design/01-principles.md)
5. [`blueprints/09-delivery/04-codespaces.md`](./blueprints/09-delivery/04-codespaces.md) — the only environment
6. [`blueprints/03-design/09-ui-screen-specs.md`](./blueprints/03-design/09-ui-screen-specs.md) — the copy sheet
7. [`blueprints/09-delivery/01-phases.md`](./blueprints/09-delivery/01-phases.md) → begin Phase 0

## Status

| Area | State |
|---|---|
| Research | Complete |
| Design system | Complete (tokens, components, interaction, accessibility) |
| Screen specs | Complete — 15 screens with measurements, trees and copy |
| Architecture | Complete |
| Database schema | Complete (SQL, DDL-ready) |
| API specification | Complete |
| Workflows | Complete |
| Environment | Complete — Codespaces only, 2-core, 60 hours a month |
| Implementation | **Not started — by design** |

## Licence

Proprietary. All rights reserved unless a `LICENSE` file says otherwise.
