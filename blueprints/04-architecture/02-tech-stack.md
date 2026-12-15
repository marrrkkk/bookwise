# Technology Stack

**Status:** Normative and **locked** · **Owner:** `04-architecture`

Changing anything in this table requires an ADR (`10-decisions/adr-log.md`) and an edit to this file in
the same pull request. "I prefer X" is not a reason; a measured limitation is.

---

## 1. The stack

| Layer | Choice | Version floor | Why this, and not the alternative |
|---|---|---|---|
| Language | **TypeScript** | 6.0.3 (latest <6.1 — ADR-0022) | One language across the boundary; the domain model is shared between server and client without a schema-translation layer |
| Runtime | **Node.js** | 26 LTS | Native `fetch`, stable test runner, `Temporal` available via polyfill, no cold-start penalty |
| Framework | **Next.js (App Router)** | 16 | Server Components let the availability query and the HTML be produced in one round trip; Server Actions remove the duplicated REST layer for our own UI; route groups and intercepting routes give us the drawer routing the calendar needs `[S-5]` |
| UI library | **React** | 19.3 (via Next) | — |
| Styling | **Tailwind CSS v4** with `@theme` tokens | 4.3 | Tokens compile to CSS variables, so the design system is the source of truth for both utilities and inline values `[S-20]` |
| Components | **shadcn/ui** (open code) + **Radix primitives** | current | We own the component source; Radix supplies correct ARIA behaviour for dialogs, menus, popovers, comboboxes `[S-6]` |
| Forms | **react-hook-form** + **zod** | current | Uncontrolled inputs keep the dense forms fast; one schema validates client and server |
| Database | **PostgreSQL** | 19 | Range types + `EXCLUDE USING GIST` give a real double-booking guarantee `[S-2]`; `btree_gist` allows equality-plus-overlap `[S-3]`; RLS gives per-tenant isolation in the database `[S-4]` |
| Migrations | **Drizzle Kit** (SQL-first, checked-in `.sql`) | current | Migrations are reviewed as SQL. The ORM is a typing convenience, never the schema's owner |
| Query layer | **Drizzle ORM** for typed queries + raw SQL for the scheduling and reporting queries | current | Hand-written SQL wherever the query planner matters; no abstraction over the availability query |
| Validation | **zod** | current | — |
| Auth | **Supabase Auth** (email+password, Google OAuth, magic link) with server-side session verification via `@supabase/ssr` (ADR-0025) | `@supabase/supabase-js` 2.120.0 + `@supabase/ssr` 0.12.7 | Managed, and — decisively — its JWT is what RLS policies read `[S-4]`. Rolling our own auth would mean either bypassing RLS or duplicating identity; `@supabase/ssr` is the standard App Router cookie/refresh plumbing on top of supabase-js |
| Hosting | **Vercel** (app) + **Supabase** (Postgres, auth, storage, realtime) | — | Managed Postgres with PITR and a pooler; no infrastructure to operate |
| Payments | **Stripe Connect** (Express accounts) + Payment Intents, Setup Intents, Checkout/Elements | API `2026-11-18.endive` | The tenant is the merchant of record; Bookwise never holds funds `[S-18]` |
| Email | **Amazon SES** behind an adapter (`lib/comms/email`) | — | Cheap at volume, and the adapter means a swap to Resend costs one file |
| SMS | **Twilio** behind an adapter (`lib/comms/sms`) | — | Widest country coverage for the target markets |
| Files | **Supabase Storage** (S3-compatible) | — | Service images, logos, form attachments |
| Jobs | **Postgres-backed queue** (`jobs` table + `SELECT … FOR UPDATE SKIP LOCKED`), run by a separate process | — | Transactional with the booking, no extra infrastructure (ADR-0007) |
| Date/time | **`Temporal`** (native, or `temporal-polyfill` where absent) | polyfill 1.0 | DST-correct, zone-aware, now standard in ECMAScript 2026 `[S-12]`; `Date` arithmetic is banned in domain code |
| Testing | **Vitest** (unit), **Testcontainers + pgTAP-style SQL assertions** or **Supabase local** (database), **Playwright** (E2E), **Storybook + test-runner** (components) | current | Each layer tests what only it can test |
| Lint/format | **ESLint** (flat config) + **Prettier** + `eslint-plugin-jsx-a11y` + custom rules | — | The design system and a11y are enforced by the build, not by review |
| Observability | **OpenTelemetry** traces → provider of record; structured JSON logs; Sentry for errors | — | — |
| Charts | **Recharts** (composable primitives) | current | We need direct labels and accessible table fallbacks, not a chart DSL |
| Icons | **Lucide** | current | One family, tree-shaken |
| Email templates | **React Email** | current | Real components, previewable, and the same token file feeds them |

**Versions checked 15 December 2026** (npm registry `latest`, nodejs.org, postgresql.org, Stripe docs; ADR-0021):
Node 26.15 LTS · PostgreSQL 19.0 · Stripe API `2026-11-18.endive` (stripe-node 23.3.0) · Drizzle ORM 0.45.4 / Drizzle Kit 0.31.11 ·
zod 4.6.7 · react-hook-form 7.93.0 · `@supabase/supabase-js` 2.120.0 · temporal-polyfill 1.0.9 · Vitest 5.1.2 ·
Playwright 1.66.0 · Storybook 11.0.5 · ESLint 9.39.5 (latest 9.x — ADR-0023) · Prettier 3.10.3 · `eslint-plugin-jsx-a11y` 6.10.2 ·
Recharts 3.11.3 · `lucide-react` 1.91.0 · React Email 6.11.20 (`@react-email/components` 1.0.12) ·
`@sentry/nextjs` 11.27.0 · `@opentelemetry/api` 1.10.0 · Radix primitives at their latest per-package versions
(e.g. dialog/popover 1.3.4, dropdown-menu 2.2.4, select 2.4.4). shadcn/ui is open code copied into the repo, so it has no
pinned version. These are the floors above, not the pins: exact versions live in `package.json`/`package-lock.json` (§3).

---

## 2. Deliberate exclusions

Each of these is a decision, and a reviewer should ask about it rather than assume it was forgotten.

| Excluded | Why | What would change our mind |
|---|---|---|
| A separate REST service for our own UI | Duplicates validation and auth; every endpoint is two code paths to keep in sync | A native mobile app needing a stable contract — and then `/api/v1` already exists |
| GraphQL | The data shapes are shallow and few; the one query that matters (availability) is not expressible efficiently in a resolver-per-field model | Never, at this domain shape |
| Redis | Correctness uses Postgres; caching is HTTP and short-lived in-process | A measured cache need above 10× the design point, or a rate limiter that outgrows a table |
| A message broker | Outbox + jobs gives at-least-once with ordering per aggregate | Cross-service fan-out, which we do not have |
| Microservices | One team, one transaction boundary | Organisation growth, not technical need |
| A client-side data library as the primary source (SWR/React Query everywhere) | Server Components already fetch; client state is small and local | Rich interactive surfaces that need a normalised cache (the calendar is server-rendered + realtime-invalidated instead) |
| A design-token build step (Style Dictionary) | Tokens live in one CSS file and one TS file generated from it; two artefacts is cheaper than a pipeline | Multi-platform design (iOS/Android native) |
| A component library of our own from scratch | Radix + shadcn gives correct behaviour; our value is the system, not the primitive | Never |
| ORM-managed schema (`drizzle-kit push` in production) | Schema changes must be reviewed SQL, applied forward-only | Never |
| Multi-currency per tenant | `tenant.currency` keeps money unambiguous (open question Q1) | A concrete market requirement |
| A separate auth service | Supabase Auth's JWT is what RLS reads | A hard requirement for SAML/SCIM at scale — then evaluate WorkOS |
| Native apps | Responsive web meets the personas | Push notifications in the practitioner's pocket, which is Phase 14 |

---

## 3. Version pinning and upgrade policy

1. **Every dependency is pinned exactly** in `package.json` (no `^`), and `package-lock.json` is
   committed. Reproducible builds are a prerequisite for debugging a scheduling bug.
2. **Node major** upgrades are scheduled quarterly, never mid-phase.
3. **Next.js major** upgrades get their own phase-like checklist and a full E2E run before merging.
4. **Postgres minor** upgrades are applied by the provider; major upgrades are planned with a read
   replica promotion and a migration rehearsal on staging.
5. **Stripe API version** is pinned in the SDK initialisation; upgrading it is a task, not an accident.
6. **Floors are re-checked** against registry `latest` at the Phase 0 scaffold and with each quarterly Node upgrade.
   If a hosted provider (Supabase, Vercel) does not yet offer a floor's major version, the phase report records the
   deviation and uses the provider's latest offered major — the floor is never silently downgraded in code.

---

## 4. Repository layout

```
bookwise/
├── app/
│   ├── (marketing)/                 # /, /pricing, /accessibility
│   ├── (auth)/                      # /login, /signup, /forgot-password, /verify-email
│   ├── (booking)/b/[slug]/          # the public flow + confirmation + manage + policy
│   ├── (client)/me/                 # client area
│   ├── (app)/app/                   # workspace; layout with sidebar
│   │   ├── calendar/
│   │   ├── sales/
│   │   ├── clients/
│   │   ├── services/
│   │   ├── team/
│   │   ├── availability/
│   │   ├── insights/
│   │   └── settings/
│   ├── (ops)/ops/                   # internal console
│   ├── (embed)/embed/[slug]/        # widget surface
│   └── api/
│       ├── v1/                      # partner REST API
│       ├── webhooks/                # inbound provider webhooks
│       └── availability/            # widget reads
├── components/
│   ├── ui/                          # the design system primitives (§05-components)
│   ├── booking/                     # flow composition
│   ├── calendar/                    # calendar composition
│   ├── sales/                       # checkout composition
│   ├── clients/
│   ├── insights/
│   └── app-shell/
├── lib/
│   ├── db/                          # drizzle schema, client, migrations runner
│   ├── domain/                      # ← the core. No React, no HTTP.
│   │   ├── scheduling/              # availability, slots, occupancy
│   │   ├── booking/                 # create/move/cancel, state machine
│   │   ├── money/                   # Money type, tax, discounts, totals
│   │   ├── policy/                  # cancellation evaluation, versioning
│   │   ├── clients/                 # dedupe, merge
│   │   ├── comms/                   # template rendering, delivery
│   │   ├── reporting/               # metric definitions
│   │   └── tenancy/                 # context, roles
│   ├── actions/                     # server actions, thin: parse → domain → return
│   ├── format/                      # money/time/duration formatters (the only ones)
│   ├── auth/                        # session, guards
│   ├── jobs/                        # runner, handlers, outbox dispatcher
│   ├── integrations/                # stripe, google, microsoft, email, sms
│   └── config/                      # env validation (zod), constants
├── styles/
│   ├── tokens.css                   # the design system's source
│   └── globals.css
├── scripts/
│   ├── verify-contrast.ts
│   └── seed.ts
├── supabase/
│   ├── migrations/                  # 0001_*.sql … reviewed SQL
│   └── tests/                       # pgTAP-style RLS assertion suites
├── tests/
│   ├── unit/
│   ├── db/
│   └── e2e/
└── docs/                            # phase a11y checklists, runbooks
```

**The rule that keeps this maintainable:** `lib/domain/**` imports nothing from `next`, `react`,
`components/**` or `app/**`. It is plain TypeScript over a database transaction handle. That is what
makes the scheduling and money logic unit-testable without a browser or an HTTP server.

---

## 5. Environment variables

Validated at boot by `lib/config/env.ts` (zod). The application refuses to start with a missing or
malformed value; it never fails later at request time.

| Key | Scope | Notes |
|---|---|---|
| `DATABASE_URL` | server | Pooled connection string |
| `DATABASE_URL_DIRECT` | server, jobs | Direct connection for migrations |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | client | Publishable only |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Never in a client bundle; guarded by a lint rule |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | server only | |
| `STRIPE_CONNECT_CLIENT_ID` | server | |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM_DOMAIN` | server | Adapter selection |
| `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_FROM_NUMBER` | server | |
| `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `GOOGLE_WEBHOOK_URL` | server | Calendar sync |
| `MICROSOFT_OAUTH_*` | server | Calendar sync |
| `APP_URL`, `APP_ENV` | server+client | Canonical origin, environment name |
| `ENCRYPTION_KEY` | server only | Field-level encryption for intake answers (ADR-0012) |
| `CRON_SECRET` | server | Protects job-trigger endpoints |
| `SENTRY_DSN`, `OTEL_EXPORTER_OTLP_ENDPOINT` | server | Observability |
