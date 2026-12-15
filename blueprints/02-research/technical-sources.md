# Technical Sources & Research Register

**Status:** Reference · **Owner:** `02-research`

Every claim in these blueprints that is not a design decision is traceable here. Sources were
checked in December 2026. Each entry records what was taken from it and where it is used, so that a
future reader can re-verify rather than trust.

Format: `[S-n]` · title · URL · accessed · what it establishes · used in.

---

## Scheduling & time

### [S-1] Cal.com — product and public booking
**URL:** https://cal.com · accessed Dec 2026
**Establishes:** the public booking page pattern (one page, 12h/24h toggle, inline timezone,
availability markers), the feature vocabulary of modern scheduling (round-robin, collective events,
routing forms, workflows, buffers & limits, date overrides, travel schedule, restriction schedules,
booking limits).
**Used in:** `02-research/ux-patterns.md` §1.1–1.5; `04-architecture/05-scheduling-engine.md`
(buffer/limit vocabulary); `03-design/08-screen-inventory.md` (availability editor features).

### [S-2] PostgreSQL 19 — Range Types (current docs)
**URL:** https://www.postgresql.org/docs/current/rangetypes.html · accessed Dec 2026
**Establishes:** `tstzrange`, half-open `[)` bounds as the canonical form, `EXCLUDE USING GIST`,
and the `btree_gist` combination that allows equality on a scalar together with overlap on a range.
Quoted rule used verbatim in the schema: with `btree_gist` installed,
`EXCLUDE USING GIST (room WITH =, during WITH &&)` rejects overlapping ranges only when the room is
equal.
**Used in:** `04-architecture/05-scheduling-engine.md` §4; `05-data/02-schema-core.sql`;
ADR-0005.

### [S-3] PostgreSQL exclusion constraints for double-booking prevention (secondary confirmation)
**URLs:** survey of current practitioner write-ups returned by search, Dec 2026 — including
sqlfmt.app (Oct 2026), amitavroy.com (Mar 2026), jusdb.com (Mar 2026), monpg.app (Mar 2026).
**Establishes:** that the `btree_gist` + `tstzrange` + `EXCLUDE` pattern is the current, consensus
answer for scheduling overlap, and that the app-level check-then-insert is the failure mode it
replaces (SQLSTATE `23P01` is the error to catch).
**Used in:** `04-architecture/05-scheduling-engine.md` §4.2; `06-api/01-conventions.md` §5 (error
mapping).

### [S-12] TC39 Temporal, Stage 4 — ECMAScript 2026
**URLs:** https://tc39.es/proposal-temporal/ ; reporting on the March 2026 TC39 meeting (socket.dev,
daily.dev, Mar 2026) confirming Temporal advanced to Stage 4 and is part of ECMAScript 2026, with
native shipping in current Chrome/Firefox versions.
**Establishes:** that a first-class, DST-correct, zone-aware date/time API is now standard, so the
architecture must use it (with a polyfill for older runtimes) and must not hand-roll offset math.
**Used in:** `02-research/workflows-research.md` §4.8; `04-architecture/05-scheduling-engine.md` §2;
`04-architecture/02-tech-stack.md`.

### [S-16] IANA Time Zone Database
**URL:** https://www.iana.org/time-zones
**Establishes:** the source of zone rules, updated several times a year; the reason zone data must be
a deployable dependency rather than a hard-coded table.
**Used in:** `04-architecture/05-scheduling-engine.md` §2.3.

---

## Payments

### [S-13] Stripe — Place a hold on a payment method
**URL:** https://docs.stripe.com/payments/place-a-hold-on-a-payment-method · accessed Dec 2026
**Establishes, with numbers, the constraint that shapes the whole deposit design:**
- card-not-present authorization validity: Visa 5 days (4 d 18 h); Mastercard / Amex / Discover 7 days;
- separate authorization and capture requires `capture_method: manual`;
- only *some* payment methods support separate auth/capture (cards, Affirm, Afterpay, Cash App Pay,
  Klarna, PayPal); ACH and iDEAL do not;
- only one capture is possible on most authorized payments, so a partial capture forfeits the rest;
- cancelling an authorization releases the funds.
**Consequence:** an appointment booked weeks ahead cannot hold an authorization until the visit.
Bookwise therefore uses **save-then-charge** or **charge-now (deposit/prepay)**, never "we hold your
card until your appointment". This is documented as a hard rule in `04-architecture/06-payments.md`.
**Used in:** `02-research/ux-patterns.md` §1.6; `04-architecture/06-payments.md` §3; ADR-0009.

### [S-17] Stripe — Accept a payment / Checkout
**URL:** https://docs.stripe.com/payments/accept-a-payment?platform=web · accessed Dec 2026
**Establishes:** Checkout Session creation server-side, `success_url`, session expiry of 24 hours,
and the recommended split between a prebuilt hosted page and embedded Elements.
**Used in:** `04-architecture/06-payments.md` §5; `06-api/02-rest-endpoints.md` (payment intents).

### [S-18] Stripe Connect — design an integration
**URL:** https://docs.stripe.com/connect/design-an-integration · accessed Dec 2026
**Establishes:** the connected-account model our marketplace-free tenancy still needs (each tenant is
a merchant of record), the direct-charge pattern with an application fee, payout scheduling, and the
"dashboard type is immutable" constraint that must be decided at account creation, not later.
**Used in:** `04-architecture/06-payments.md` §2; `07-workflows/03-payments-and-policies.md`.

### [S-19] No-show and cancellation policy practice
**URLs:** current domain write-ups returned in search, Dec 2026 — Vagaro's policy guidance,
instantbookingpro.com (Oct 2026), clsbooking.com (2026), merkora.app (Jun 2026) on tools that claim
to enforce policies.
**Establishes:** the industry norms used as defaults (24–48 h free cancellation; partial charge
inside the window; a deposit to secure a booking; the observation that most tools *write* a policy
but few *enforce* it automatically).
**Used in:** `02-research/workflows-research.md` §5; `04-architecture/06-payments.md` §7;
`07-workflows/03-payments-and-policies.md`.

---

## Data, tenancy and security

### [S-4] Supabase — Row Level Security
**URL:** https://supabase.com/docs/guides/database/postgres/row-level-security · accessed Dec 2026
**Establishes the rules the schema follows, quoted as obligations:**
- enable RLS on every table in an exposed schema — policies alone do not remove the default grants;
- `revoke all` then grant only what each role needs (`42501` is raised before any policy when a grant
  is missing);
- write one policy **per operation**; `for all` hides which operation a rule covers;
- wrap helper calls as `(select auth.uid())` so the plan caches them per statement;
- name the role in every policy with `to authenticated` — a policy without `to` applies to `public`,
  which includes `anon`;
- a policy with `or auth.uid() is null` gives every anonymous request the whole table — never do it;
- views bypass RLS unless `security_invoker = true` (Postgres 15+);
- `security definer` functions break policy recursion but must pin `set search_path = ''` and live
  outside exposed schemas;
- index every column a policy filters on; a composite primary key does not index its non-leading
  columns;
- assert allow **and** deny, per role, with pgTAP; `lives_ok` passes on zero rows, so prove allowed
  writes with `returning`.
**Used in:** `04-architecture/03-multi-tenancy-and-authz.md`; `05-data/04-rls-policies.sql`;
`08-quality/01-testing-strategy.md` §4.

### [S-5] Next.js — Project structure and App Router conventions
**URL:** https://nextjs.org/docs/app/getting-started/project-structure · accessed Dec 2026
**Establishes:** route groups `(group)` that do not affect the URL, private folders `_folder`,
intercepting routes `(.)`/`(..)`/`(...)` for drawer and modal routing, `loading`/`error`/`not-found`
conventions, `route.ts` handlers, and multiple root layouts via per-group `layout.tsx`.
**Used in:** `04-architecture/10-frontend-architecture.md` §3; `06-api/03-server-actions.md`;
the route table in `03-design/08-screen-inventory.md`.

### [S-6] shadcn/ui — open-code component distribution
**URL:** https://ui.shadcn.com/docs · accessed Dec 2026
**Establishes:** the component-distribution model we build on (code in the repo, one composable
interface, a CLI schema, an AI-readable surface) and the component inventory our design system
extends (`Calendar`, `Combobox`, `Data Table`, `Drawer`, `Field`, `Sheet`, `Sidebar`, `Sonner/Toast`,
`Command`).
**Used in:** `03-design/05-components.md` §2; `04-architecture/02-tech-stack.md`.

### [S-20] Tailwind CSS — Theme variables (`@theme`)
**URL:** https://tailwindcss.com/docs/theme · accessed Dec 2026
**Establishes:** that design tokens are declared as theme variables under namespaces
(`--color-*`, `--spacing-*`, `--radius-*`, `--text-*`, `--ease-*`, `--breakpoint-*`), that
`--*: initial` can hard-reset a namespace so only our tokens exist, that `@theme inline` is required
when a token references another variable, and that `:root` is for variables that must *not* generate
utilities.
**Used in:** `03-design/02-tokens-color.md` §2; `04-architecture/10-frontend-architecture.md` §4.

### [S-15] Radix Colors — the 12-step scale system
**URL:** https://www.radix-ui.com/colors · accessed Dec 2026
**Establishes:** the 12-step semantic scale (backgrounds 1–2, component 3–5, borders 6–8, solid 9–10,
text 11–12), guaranteed contrast for step-11 text on step-2 backgrounds, automatic dark mode by
class, alpha variants for overlays, APCA-based contrast targets, and P3 gamut support.
**Used in:** `02-research/design-references.md` R4; `03-design/02-tokens-color.md` §3.

### [S-21] Google Calendar API — Push notifications
**URL:** https://developers.google.com/workspace/calendar/api/guides/push · accessed Dec 2026
**Establishes:** the watch-channel model for two-way sync: `events/watch` with `id`, `type:
web_hook`, `address` (HTTPS, valid certificate), optional `token` and `expiration`; the `sync`
message with `X-Goog-Message-Number: 1`; the fact that notifications carry **headers only, no body**,
so the app must fetch the change; channel IDs must be unique on renewal because there is no
auto-renew; and success is `200/201/202/204/102` while `5xx` triggers backoff.
**Used in:** `04-architecture/08-calendar-sync.md` §4.

---

## Accessibility

### [S-22] W3C — How to Meet WCAG 2.2
**URL:** https://www.w3.org/WAI/WCAG22/quickref/ · accessed Dec 2026
**Establishes:** the success criteria we commit to at Level AA, specifically the ones that bind the
booking flow and the calendar: 1.4.1 (colour not the only means), 1.4.3 (4.5:1 text / 3:1 large),
1.4.4 (200% text resize), 1.3.5 (identify input purpose, `autocomplete`), 1.3.4 (no orientation lock),
2.5.x target size, 2.4.x focus order and visible focus, 3.3.x error identification and suggestions.
**Used in:** `03-design/07-accessibility.md`.

---

## Product landscape

### [S-7] Acuity Scheduling — product surface
**URL:** https://www.acuityscheduling.com · accessed Dec 2026
**Establishes:** the feature set expected by a 250k-business installed base: branded booking page,
deposits, reminders, cancellation policies, custom intake forms, calendar sync, staff and resource
availability, packages/subscriptions/gift certificates/add-ons/coupons, payments, reporting.
**Used in:** `01-product/product-definition.md` §7 (capability inventory completeness check).

### [S-8] Square Appointments — product surface
**URL:** https://squareup.com/us/en/appointments · accessed Dec 2026
**Establishes:** resource assignment as a normal requirement ("assign rooms, stations, or chairs to
services so they get booked"), class bookings with recurring sessions, card-on-file for no-show
protection, waitlists that fill cancellations, customer profiles with forms and documents, packages,
loyalty, and a marketplace (Square Go) we deliberately exclude.
**Used in:** `01-product/product-definition.md` §7; `02-research/ux-patterns.md` §2.1.

### [S-9] Booksy — taxonomy and consumer expectations
**URL:** https://www.booksy.com/en-us/ · accessed Dec 2026
**Establishes:** the breadth of real service categories, the "330,000+ professionals" positioning, and
the consumer-facing content set (staff, service, duration, price, address, rating, hours).
**Used in:** `02-research/design-references.md` R6; `02-research/ux-patterns.md` §4.

### [S-10] Fresha — consumer booking surface
**URL:** https://www.fresha.com · accessed Dec 2026
**Establishes:** the treatment/location/time triple search, the emphasis on consultation forms and
free SMS reminders as retention features, and the review-led trust model.
**Used in:** `02-research/design-references.md` R6; `02-research/ux-patterns.md` §1.3.

### [S-11] Cal.com Enterprise — governance expectations
**URL:** https://cal.com/enterprise · accessed Dec 2026
**Establishes:** what a business-grade scheduling product must offer once it has teams: SAML SSO,
SCIM, audit log for every admin change, RBAC, sub-teams, an insights dashboard per team, and an
explicit uptime SLA. Also documents round-robin weighted routing and owned-account routing.
**Used in:** `01-product/product-definition.md` `CAP-ID-08`; `04-architecture/09-security-and-observability.md`.

### [S-14] Linear Method — practices for building
**URL:** https://linear.app/method · accessed Dec 2026
**Establishes:** the working practices mirrored in `09-delivery/01-phases.md`: set product direction
and goals before building, prioritise enablers and blockers, scope projects down, write issues rather
than user stories, launch and keep launching.
**Used in:** `09-delivery/01-phases.md` §1.

---

## Development environment

### [S-23] GitHub Codespaces billing
**URL:** https://docs.github.com/en/billing/concepts/product-billing/github-codespaces · accessed Dec 2026
**Establishes the numbers the whole build depends on:**
- a GitHub **Free** personal account includes **120 core-hours** and **15 GB-month** of storage per month;
  Pro includes 180 core-hours and 20 GB-month;
- compute is charged in **core-hours**, and a machine's multiplier is **its core count** (a 2-core machine costs
  2 per active hour; 4/8/16/32-core machines cost 4/8/16/32);
- storage is charged in **GB-month**, measured hourly, at $0.07 per GB-month beyond the quota;
- usage is **blocked** when the quota is exhausted and no payment method is on file;
- **prebuilds** consume storage and their generation consumes GitHub Actions runner compute.
**Consequence:** 120 ÷ 2 = **60 active hours a month on the 2-core machine** — the arithmetic in
`09-delivery/04-codespaces.md` §1.
**Used in:** `09-delivery/04-codespaces.md` §1, §7; ADR-0019.

### [S-24] GitHub Docs — Introduction to dev containers
**URL:** https://docs.github.com/en/codespaces/setting-up-your-project-for-codespaces/adding-a-dev-container-configuration/introduction-to-dev-containers · accessed Dec 2026
**Establishes:** `.devcontainer/devcontainer.json` and `.devcontainer.json` are the two locations, alternative
configurations live in `.devcontainer/SUBDIRECTORY/devcontainer.json`, and the file is JSONC;
`hostRequirements` can pin a machine specification; **containers based on the default image are not counted** toward
storage, while a **custom base image** adds its own storage volume; features added to a default-image container do
not add storage.
**Used in:** `09-delivery/04-codespaces.md` §4; ADR-0019.

### [S-25] GitHub Docs — machine types for a codespace
**URL:** https://docs.github.com/en/codespaces/customizing-your-codespace/changing-the-machine-type-for-your-codespace · accessed Dec 2026
**Establishes:** the machine tier names used in `gh codespace edit --machine` (for example `standardLinux32gb`),
that the tier with the lowest valid resources is chosen by default, and that changing to a different storage size
stops and restarts the codespace.
**Used in:** `09-delivery/04-codespaces.md` §1, §11.

---

## Register integrity

| Rule | Reason |
|---|---|
| Every source records an access date | Behaviour changes; an undated claim is a rumour |
| Every source records what it *establishes*, in one sentence | Prevents a source being cited for something it does not say |
| Every source lists where it is used | Makes it possible to find and re-check the consumer |
| Secondary sources are marked as such | `[S-3]` and `[S-19]` are practitioner consensus, not primary documentation |
| Numbers are copied, not paraphrased | `[S-13]`'s authorization windows are the design constraint; a remembered approximation would break the design |
| A source that cannot be re-verified is retired | See `design-references.md` §9 |
