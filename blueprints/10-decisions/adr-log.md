# Architecture Decision Log

**Status:** Normative · **Owner:** `10-decisions`

An ADR is written when a decision is made, not afterwards. Each has context, decision, consequences, and the
alternatives that were rejected **with the reason**. An ADR is superseded, never edited.

---

## ADR-0001 · One deployable, not microservices

**Status:** Accepted · **Date:** Phase 0

**Context.** A booking commit touches six tables in one transaction: the appointment, its resources, the hold's
removal, the policy agreement, the outbox, and the client. The team is small.

**Decision.** One Next.js application, one Postgres, one job runner process from the same image.

**Consequences.** One transaction boundary, one schema, one deploy. The job runner scales independently by
instance count. A future split would be per *domain* (reporting, sync) and only for measurable needs.

**Rejected.** Microservices: a distributed transaction across a booking is harder than the problem it solves.
Serverless per endpoint: a booking's six statements would be six cold starts.

---

## ADR-0002 · PostgreSQL, not a managed booking backend

**Status:** Accepted · **Date:** Phase 0

**Context.** The domain needs a non-overlap guarantee, a transactional multi-table write, and per-tenant row
isolation.

**Decision.** Postgres 17+, with `btree_gist`, range types, exclusion constraints, and RLS.

**Consequences.** The double-booking guarantee is a database constraint (`[S-2]`, `[S-3]`), not application
code. Tenant isolation is RLS, not a query builder convention. The team must know SQL, which is a cost worth
paying.

**Rejected.** An application-level check: it races. A document store: it cannot express a non-overlap
constraint. A scheduling SaaS as the backend: it owns the data and the pricing.

---

## ADR-0003 · `Temporal`, not `Date`

**Status:** Accepted · **Date:** Phase 0

**Context.** Availability rules are wall-clock; appointments are instants; DST transitions exist.

**Decision.** `Temporal` (native where available, polyfilled otherwise). `Date` is banned in `lib/domain`.

**Consequences.** A lint rule; a polyfill of ~30 KB on the booking page; correct DST behaviour.

**Rejected.** `date-fns-tz` and `luxon` (both are good, both are `Date`-based, both are a second way to do
the same arithmetic and therefore a source of disagreement); `Date` arithmetic (the bug this decision exists to
prevent).

---

## ADR-0004 · RLS, not application-level tenancy

**Status:** Accepted · **Date:** Phase 1

**Context.** A booking product holds a business's client list, revenue, and health-adjacent form answers.

**Decision.** RLS on every tenant table with `tenant_id`, a `private.authz_*` helper set, and one policy per
operation. `withTenant()` is the only connection path.

**Consequences.** Every query is scoped by the database. A missing `WHERE` cannot leak. The cost is that
every table needs a policy and an index on the filtered column, and the team must test deny paths.

**Rejected.** Application-level filtering: one missed `WHERE` in a report, a webhook or an ops script leaks a
business's client list, and the leak is silent.

---

## ADR-0005 · A database exclusion constraint, not an application check

**Status:** Accepted · **Date:** Phase 5

**Context.** Two customers can pick one slot in the same second. A `SELECT` then `INSERT` races.

**Decision.** `EXCLUDE USING GIST (staff_profile_id WITH =, tstzrange(occupied_start_at, occupied_end_at,
'[)') WITH &&)` on `appointments`, plus the same on `appointment_resources` and `class_sessions`.

**Consequences.** The database guarantees non-overlap; the application check becomes a message, not a guarantee.
`23P01` must be mapped to a friendly `slot_taken` with alternatives. Buffers must be inside the constrained
range, which is why they are generated columns.

**Rejected.** A unique index on `start_at` (it misses overlaps that share no start); a Redis lock (it is not
transactional with the write); a serialisable isolation level (it is correct and unnecessarily expensive, and
it needs a retry loop).

---

## ADR-0006 · Wall-clock rules materialised per date; elapsed durations

**Status:** Accepted · **Date:** Phase 5

**Context.** A rule "Tuesday 09:00–17:00" is a statement about the shop's clock. A 60-minute service is 60
elapsed minutes.

**Decision.** Store rules as `(weekday, time, time)`; materialise to instants per date in the **location's**
zone at query time. Spring-forward times that do not exist are not offered. Fall-back times use the earlier
occurrence and are flagged `dst_ambiguous`. A rule's span is wall-clock; an appointment's duration is elapsed.

**Consequences.** The conflict is explicit and resolved in favour of the customer's expectation (they see
09:00 to 17:00; they experience 8 or 10 elapsed hours). A zone is required on tenant, location, member, and
appointment.

**Rejected.** Storing UTC (every DST change silently shifts every business's hours); storing offsets
(they change).

---

## ADR-0007 · The Postgres outbox and job table, not a message broker

**Status:** Accepted · **Date:** Phase 5

**Context.** A booking must enqueue a confirmation email, a calendar push, and a webhook atomically with the
write.

**Decision.** `outbox_events` and `jobs` tables, written in the transaction, dispatched by a separate process
with `SKIP LOCKED` and `dedupe_key`.

**Consequences.** At-least-once delivery with ordering per aggregate; no new infrastructure; the queue is
queryable by SQL (which is what makes `/ops` possible). The cost is polling latency (mitigated by
`LISTEN/NOTIFY`) and table growth (mitigated by archival).

**Rejected.** Redis/BullMQ (an external enqueue is not transactional with the write, so a booking can exist
with no email or the reverse); SQS (same, plus a cloud dependency); direct sends inside the request (a slow
provider makes the booking slow, and a failure loses the message).

---

## ADR-0008 · Server Actions for our UI, REST for partners

**Status:** Accepted · **Date:** Phase 3

**Context.** The workspace UI needs mutations. Partners need an API.

**Decision.** Server Actions for our own UI, `/api/v1` for partners, both calling the same domain functions.
Duplication of a handler and an action is forbidden.

**Consequences.** One validation schema, no auth token in the browser, one round trip. The API exists anyway
because it is a product surface (`CAP-PLT-03`), and the domain functions are the single source of behaviour.

**Rejected.** REST for everything (a client-side auth token, a duplicate validation layer, a second round trip
for every mutation); tRPC (a good fit, but it would be a fourth surface and a public contract nobody asked for).

---

## ADR-0009 · Stripe Connect direct charges; save-then-charge or charge-now

**Status:** Accepted · **Date:** Phase 9 · **Evidence:** `[S-13]`, `[S-18]`

**Context.** A card authorization for an online customer-initiated payment is valid for about 7 days (Visa
4 days 18 hours); only some methods support separate capture; only one capture is possible on most authorized
payments.

**Decision.** Each tenant is a Stripe Express connected account and the merchant of record for a **direct
charge**. Bookwise never holds funds. At booking, exactly two modes exist: `save_card` (a SetupIntent, no
charge) or `charge_now` (a deposit or a prepay). A third mode — "hold the authorization until the visit" — is
impossible and is not offered or implied.

**Consequences.** The policy can only be enforced when a card is saved or a deposit is taken; when neither
exists, the outcome is `manual` and the copy must not claim enforcement. Off-session charges can fail, which is a
normal outcome, not an exception. A fee needs a per-attempt cap (a repeated charge attempt is never automatic
beyond one retry).

**Rejected.** A single "we'll charge your card at the appointment" model: it is impossible with card networks
and would be a promise the product breaks. A platform-held balance: it makes Bookwise a money transmitter.

---

## ADR-0010 · One design system, shadcn/ui + Radix + Tailwind `@theme`

**Status:** Accepted · **Date:** Phase 0 · **Evidence:** `[S-6]`, `[S-15]`, `[S-20]`

**Context.** Two surfaces (booking and workspace) with opposite density needs and one vocabulary.

**Decision.** shadcn/ui's open-code model over Radix primitives, Tailwind v4 with a reset palette and semantic
`@theme` tokens, one token file as the single source, and Radix Colors' 12-step semantics as the colour model.

**Consequences.** Tokens are enforced by lint (no arbitrary values, no literal colours). Dark mode is a
re-mapping, not a re-design. Contrast is a property of the token set, verified by a script. The team owns the
component source, which is the cost.

**Rejected.** A component library (a version upgrade would break every screen and the design would be the
library's); MUI/Ant (a different aesthetic and a heavier runtime); two design systems for the two surfaces (two
consistencies to maintain, and the vocabulary would drift).

---

## ADR-0011 · Keyset pagination over lists

**Status:** Accepted · **Date:** Phase 3

**Context.** Client lists, appointment lists, and audit logs grow to thousands of rows for a busy tenant.

**Decision.** Cursor-based pagination with an opaque base64 cursor; a `total_estimated` only where it is cheap.

**Consequences.** Stable pages under concurrent writes; index-friendly queries. The cost is that "page 4" is not
addressable, which no user has ever needed.

**Rejected.** Offset: it skips and duplicates rows under concurrent writes, and it degrades linearly.

---

## ADR-0012 · Field-level encryption for sensitive form answers

**Status:** Accepted · **Date:** Phase 7

**Context.** Clinical and wellness tenants ask health-adjacent questions in intake forms; storing them in plain
text is a liability disproportionate to the value.

**Decision.** A `form_fields.is_sensitive` flag; answers encrypted with `ENCRYPTION_KEY` using AES-256-GCM at
rest, encrypted in the application before the insert; decrypted only inside a request for that tenant, only
for a permitted role, and every reveal writes an audit row.

**Consequences.** Sensitive answers cannot be queried or searched (a deliberate cost: they are not reportable
anyway). Key rotation is a documented procedure. The `answers` jsonb holds ciphertext for those fields, with
`form_submissions.encrypted = true`.

**Rejected.** Storing in plain text (a breach becomes a health data breach); not asking the questions (the
business would ask them on paper, which is worse for the client).

---

## ADR-0013 · 60-day cap on availability ranges; no unbounded queries

**Status:** Accepted · **Date:** Phase 5

**Context.** The availability query is the most expensive in the product, and a public endpoint must not be
abused.

**Decision.** Every availability query is capped at 60 days, validated at the route and in the domain. A wider
range is `400 invalid_request`. The booking page's 14-day strip is well inside the cap.

**Consequences.** A predictable cost bound; a trivial rate-limit story; the "next available" search uses an
early exit rather than a wide range.

**Rejected.** Unbounded: one request could scan a year of intervals across all staff.

---

## ADR-0014 · Calendar sync imports busy blocks only, never free time

**Status:** Accepted · **Date:** Phase 8 · **Evidence:** `[S-21]`

**Context.** A staff member's personal calendar has both busy and free events. A free event does not mean the
shop is open.

**Decision.** Only busy (non-`transparent`) external events subtract from availability. A synced block can never
add one. External content is visible to the staff member only; a manager sees "Busy".

**Consequences.** Under-offering (safe) rather than over-offering (a double booking). The tenant's own working
hours remain the only source of availability.

**Rejected.** Two-way availability merge: it would need the external calendar to be a truthful representation of
capacity, which it is not.

---

## ADR-0015 · The embed is an iframe of the same booking flow

**Status:** Accepted · **Date:** Phase 8

**Context.** Tenants want the booking flow on their own sites, inside pages we do not control.

**Decision.** A ~6 KB loader script that mounts an iframe of the same components, with height negotiation over
`postMessage` and no data crossing the boundary.

**Consequences.** One flow to maintain; the embed cannot break the host page; the host page cannot influence the
flow. The cost is a second document, a height contract, and a CSP exception on `/embed/*`.

**Rejected.** A JS SDK rendering into the host's DOM (its CSS breaks ours, our tokens break their page); a
separate widget implementation (it would drift from the flow within a month).

---

## ADR-0016 · No AI scheduling agent in v1

**Status:** Accepted · **Date:** Phase 13 review point

**Context.** Cal.com's agentic booking and Cal.ai are a real feature with real value; the domain has the right
primitives (structured availability, typed services, a policy model).

**Decision.** Not in v1.

**Consequences.** The API is documented and the domain is typed, so an agent could be built on `/api/v1`
without changing the core. The risk of an agent booking the wrong thing for a customer is not worth the
unfinished correctness of v1.

**Rejected for now, not forever.** Revisit after Phase 13 with a plan that keeps a human in the confirmation loop
for the first agentic bookings.

---

## ADR-0017 · pgTAP for RLS, generated isolation tests

**Status:** Accepted · **Date:** Phase 1 · **Evidence:** `[S-4]`

**Context.** RLS is the tenant isolation guarantee, and a policy that is never tested for a deny case is a policy
that might not deny.

**Decision.** One pgTAP file per table, generated for the boilerplate, asserting allow **and** deny per role, with
`returning` for allowed writes (because `lives_ok` passes on zero rows).

**Consequences.** A table without a test file fails the phase gate. The generated role×capability tests catch a
matrix drift. The cost is that every table needs a fixture.

**Rejected.** Testing RLS through the API (slow, and it does not prove the policy, only the endpoint).

---

## ADR-0018 · Expand / migrate / contract; no down migrations

**Status:** Accepted · **Date:** Phase 0

**Context.** Two instances run during a rollout; a migration that is not backward-compatible is an outage.

**Decision.** Forward-only migrations, applied as a separate step before the new image serves traffic, with the
expand/migrate/contract sequence for any destructive change. A rollback is an image rollback, and a forward fix
for data.

**Consequences.** Every migration must work with the previous image. A dropped column is a separate, later
release. A mistake is fixed forward with a scripted, audited correction.

**Rejected.** Down migrations: they are untested, they lose data, and they encourage a rollback that does not
actually restore the state.

---

## ADR-0019 · GitHub Codespaces on the 2-core machine, and no local development

**Status:** Accepted, superseded **in part** by ADR-0021 · **Date:** Phase 0 · **Evidence:** `[S-23]`, `[S-24]`, `[S-25]`

**Context.** The build runs from a phone. There is no laptop to install Node, Postgres or Docker on, and no
continuous connection. A GitHub Free personal account includes 120 core-hours and 15 GB-month of Codespaces
storage a month, and compute is charged in core-hours where a machine's multiplier is its core count.

**Decision.** Every phase is built, run and previewed in **one GitHub Codespaces instance on the 2-core machine**
(`standardLinux32gb`: 2 cores, 8 GB RAM, 32 GB storage), pinned with `hostRequirements`. Postgres 17 runs
**inside the container** (apt, not Docker-in-Docker). Automated checks — the full test suite, the build,
Storybook, axe, the budgets — run in **GitHub Actions**, which is free for this public repository. **No
prebuilds**; Chromium only; one codespace at a time, stopped when not working.

**Consequences.**
- 120 ÷ 2 = **60 active hours a month**, which demands the loop in `09-delivery/04-codespaces.md` §10: plan
  before opening, work in two batches, verify in CI.
- A custom Dockerfile image adds storage and a rebuild cost, so the default image plus features is the rule
  (`[S-24]`); a pinned Node version comes from `.nvmrc` and `engines`, not from the image.
- A 4-core machine halves the hours; it is an escape hatch for a measured need only (`CS` tests, §11).
- No local environment means no "works on my machine": a failure that only reproduces locally is not a failure
  anyone can act on, which is a benefit.

**Rejected.**
- A local install: there is no machine, and the request excludes it.
- Docker-in-Docker for Postgres: ~450 MB of memory and 60–120 s of image pulls on a 2-core machine, for no
  benefit over an apt-installed Postgres.
- Prebuilds: storage per prebuild plus Actions minutes, for a 40-second saving.
- A larger machine: it buys minutes at the price of hours, and the hours are the scarce resource.

---

## ADR-0020 · A screen is copied from a measured reference, and never cloned wholesale

**Status:** Accepted · **Date:** Phase 2 · **Evidence:** `[S-6]`, `02-research/design-references.md`

**Context.** The product's screens need the quality of the reference booking products without their identity, and
the team needs a repeatable way to reach that quality rather than a series of opinions. The request asks for a
plan detailed enough to copy a UI from a reference and then tweak it, with an agent skill if one helps.

**Decision.** Every screen is specified in `03-design/09-ui-screen-specs.md` with numbers, a component tree and
copy, and is reproduced by the loop in `03-design/10-design-clone-protocol.md`: **capture → measure → map →
build → diff → record**. Structure, metrics and behaviour are copied (they are facts about an interface);
expression — brand, colour, typeface, imagery, copy — is not. No screenshot, image, font or CSS file of a
reference is committed, and no more than ten consecutive words of a reference's copy appears in our UI.

**Consequences.**
- A screen's numbers are traceable to a measurement with a date, and each deliberate difference has a reason.
- An agent skill may supply the capture and the computed styles; its component, colour and code output is
  discarded, because a reverse-engineered replica is the reference's expression.
- The verification register replaces screenshots as the record, because a screenshot rots and a number can be
  re-checked.
- The 20 checks in `09-ui-screen-specs.md` §5 are the gate; a screen whose register row is empty is not built.

**Rejected.**
- Copying a reference's HTML and CSS: it is someone else's code, it drags their brand, and it cannot carry our
  tokens or dark mode.
- A design system of our own invention with no reference: it produces the mediocre screens that this decision
  exists to avoid, and it has no way to tell whether it is right.
- Screenshots as the design record: they stale within a release and cannot be re-verified.

---

## ADR-0021 · Editor-only low-resource laptop, and stack floors at the latest versions

**Status:** Accepted, superseded **in part** by ADR-0022 and ADR-0023 (TypeScript and ESLint floors) · **Date:** 15 December 2026 · **Evidence:** npm registry `latest`, nodejs.org, postgresql.org,
Stripe docs (checked 15 December 2026); `[S-23]`, `[S-24]`

**Context.** ADR-0019 assumed the build runs from a phone with no laptop at all. The working machine is now a
laptop with limited resources: running Node, Postgres, Docker or a dev server locally can slow it or crash it,
while creating/editing text files costs almost nothing. Separately, the floors in `02-tech-stack.md` had gone stale
(TypeScript 5.6, Node 22, Next.js 15, PostgreSQL 17) while newer majors are current.

**Decision.**
- **Runtime unchanged, editing split (supersedes ADR-0019 in part).** The laptop is editor+git only: a clone and a
  lightweight editor create/edit files locally, committed and pushed in small commits; the Codespace pulls
  (`git pull --ff-only`) before every run. Nothing is installed or run locally (`09-delivery/04-codespaces.md` §2.1).
  Work needing many feedback rounds is edited inside the Codespace (`github.dev`) instead of round-tripping.
- **Version floors are the latest checked 15 December 2026** (`04-architecture/02-tech-stack.md` §1): Node 26 LTS,
  PostgreSQL 19, TypeScript 7.0, Next.js 16, React 19.3, Tailwind CSS 4.3, zod 4, Drizzle ORM 0.45 / Kit 0.31,
  Stripe API `2026-11-18.endive`, temporal-polyfill 1.0, Vitest 5, Playwright 1.66, Storybook 11, ESLint 10,
  Prettier 3.10, Recharts 3, `lucide-react` 1.91, React Email 6, Sentry 11. Exact pins remain in
  `package.json`/`package-lock.json` (`02-tech-stack.md` §3).

**Consequences.**
- The laptop never carries the stack's resource load, and editing with the Codespace stopped spends none of the
  60-hour budget (`04-codespaces.md` §1).
- Sync discipline is now load-bearing: pull before editing, push before running, LF discipline on Windows. A stale
  or unpushed run is the new failure mode the phone-only loop did not have.
- The major-version jumps (TypeScript 7, Next.js 16, zod 4, Vitest 5, Storybook 11, ESLint 10) must be verified
  together at the Phase 0 scaffold; the floors do not guarantee the template defaults compose.
- If a hosted provider does not yet offer PostgreSQL 19, the deviation is recorded in the phase report
  (`02-tech-stack.md` §3 rule 6), not silently coded around.

**Rejected.**
- A full local development install: the resource problem that prompted this ADR.
- Editing only inside the Codespace, always: it spends compute hours on text work; kept for many-round debugging.
- Staying on the old floors (Node 22 / Next.js 15 / PostgreSQL 17): stale at scaffold time for no measured reason.
- Node 27 (Current/alpha): not an LTS line; the latest LTS is the floor.

---

## ADR-0022 · TypeScript pinned at 6.0.3 until the lint parser supports 7.x

**Status:** Accepted · **Date:** 15 December 2026 · **Evidence:** npm registry (checked 15 December 2026)

**Context.** ADR-0021 set the TypeScript floor at the then-latest 7.0.2. Phase 0 Task 1 found a measured
incompatibility: the latest `typescript-eslint` (8.76.0) declares peer `typescript >=4.8.4 <6.1.0`, so pinning
TypeScript 7.0.2 makes `npm ci` fail peer resolution — and the exact-pin/lockfile policy (`02-tech-stack.md` §3)
forbids working around that with `--legacy-peer-deps`. Without a TypeScript parser, Espree parse-errors on typed
code, making `found-04` (lint+typecheck, zero warnings) impossible from Task 4 onward.

**Decision.** TypeScript is pinned at **6.0.3** (latest <6.1.0 in the registry on 15 December 2026) and
`typescript-eslint` 8.76.0 provides syntax parsing for `.ts`/`.tsx` in the flat config. Every other ADR-0021
floor is unchanged; Next.js 16.5 and Storybook 11 declare TypeScript ^6-compatible peers. Revisit at each
quarterly floor re-check (`02-tech-stack.md` §3 rules 2 and 6): when `typescript-eslint` (or its successor)
supports 7.x, the floor returns to the latest 7.x.

**Consequences.** TypeScript 7-only language features are unavailable until the revisit; nothing else in the
stack is affected. The deviation is a peer-range fact, not a preference, and is re-checked on the same cadence
as Node majors.

**Rejected.**
- TypeScript 7.0.2 with no TS parser: breaks lint on all typed code.
- TypeScript 7.0.2 with `--legacy-peer-deps`: breaks reproducible exact installs, which the §3 policy exists for.
- TypeScript 5.9.3: inside the same peer window but older than 6.0.3 for no benefit.

---

## ADR-0023 · ESLint pinned at 9.39.5 until jsx-a11y supports ESLint 10

**Status:** Accepted · **Date:** 15 December 2026 · **Evidence:** npm registry + Codespace `npm install` ERESOLVE log (15 December 2026)

**Context.** ADR-0021 set ESLint at the then-latest 10.17.0. In the Phase 0 codespace, `npm install` failed peer
resolution: `eslint-plugin-jsx-a11y` 6.10.2 — a named part of the locked lint row (`02-tech-stack.md` §1) —
peers `eslint ^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9`. Registry check the same day: jsx-a11y's `latest` is
still 6.10.2; no ESLint-10-compatible release exists.

**Decision.** ESLint is pinned at **9.39.5** (latest 9.x). `typescript-eslint` 8.76.0 peers `eslint ^9`, so the
ADR-0022 toolchain is unaffected. Revisit at each quarterly floor re-check: move to ESLint 10.x when jsx-a11y
(or its successor) supports it.

**Consequences.** ESLint 10-only features are unavailable until the revisit; the flat config used is native to
both majors, so the upgrade later is a pin change plus a fixture re-run.

**Rejected.**
- Dropping `eslint-plugin-jsx-a11y` to keep ESLint 10: it is named in the locked stack; removing it to chase a
  major number inverts the priority ADR-0021 set (locked choices first, latest within them).
- `--legacy-peer-deps`: same reproducibility break rejected in ADR-0022.

---

## ADR-0024 · Token values corrected to script-measured contrast (neutral-8 step, border-focus remap)

**Status:** Accepted · **Date:** 15 December 2026 · **Evidence:** `scripts/verify-contrast.ts` run in Codespace
(all 19 §8 pairs + §8.1 pass); independent controller cross-check of the WCAG math

**Context.** Phase 0 Task 2 built `styles/tokens.css` verbatim from `03-design/02` and ran the §8.2 script
method. The blueprint's printed §8 ratios were irreproducible from its own §3/§4 palette (18 of 19 rows) —
hand-estimates, mostly *understating* real contrast. Three requirements genuinely failed with verbatim tokens:
`text-disabled` on `bg-surface` (2.4 light / 2.8 dark < 3.0), `border-focus` vs `bg-canvas` light (2.8 < 3.0),
and `border-focus` vs `bg-input` (§8.1, 2.6/2.8 < 3.0).

**Decision.** (1) `border-focus` remapped `brand-8` → `brand-9` in §4.3 and `tokens.css` (measured 5.1/5.2 vs
canvas, 4.9/4.6 vs input). (2) `neutral-8` step adjusted 73.0%→64.0% light and 47.5%→55.0% dark in §3.2 and
`tokens.css` (text-disabled now 3.3/3.8; still weaker than `text-tertiary`/`neutral-9` in both modes;
`border-strong` inherits the stronger step). (3) §8 and §4.2 printed ratios replaced with script-measured
values; `docs/contrast-matrix.md` is the generated copy asserted in CI. (4) Dark `bg-scrim` follows §5's
"alpha black 60%" wording.

**Consequences.** §8 is now reproducible end-to-end (script → matrix → doc). `brand-8` has no semantic mapping
left (the palette step remains defined). Any future token change must land with a regenerated matrix in the
same commit, or CI's diff check fails.

**Rejected.**
- Keeping the printed §8 numbers and loosening the script to match: the script is the §8.2 authority.
- A WCAG inactive-component exemption for `text-disabled` instead of the step adjustment: disabled labels at
  2.4:1 are a legibility problem regardless of the exemption's letter.

---

## ADR-0025 · `@supabase/ssr` for Next.js App Router auth plumbing

**Status:** Accepted · **Date:** 15 December 2026

**Context.** Only `@supabase/supabase-js` was pinned for the locked stack
(2.120.0), and it carries no App Router session plumbing: reading/writing
the auth cookies correctly across Server Components, the proxy, and the
browser — including cookie chunking and refresh rotation — is left to the
caller. Hand-rolling that is security-critical surface (a missed refresh or
a mis-chunked cookie silently breaks sessions or, worse, trusts stale
state).

**Decision.** Add `@supabase/ssr` 0.12.7 (exact pin) alongside
`@supabase/supabase-js` 2.120.0. Its `createServerClient` /
`createBrowserClient` helpers are the standard Supabase integration for
Next.js App Router: `lib/auth/supabase/server.ts` (next/headers
getAll/setAll), `client.ts` (browser singleton), and `middleware.ts`
(proxy `updateSession`, verified with `auth.getUser()`). The ssr package's
peer floor on supabase-js (`^2.114`) is satisfied by the pinned 2.120.0.

**Consequences.** `package-lock.json` regenerates in the codespace install
and is committed by the controller. ssr upgrades track the supabase-js
peer range. The proxy owns copying rotated cookies from the updateSession
response onto its final response, so refresh survives composition. Domain
code still depends only on the `SupabaseAuthPort` interface
(`lib/auth/supabase/auth-port.ts`), never on supabase-js directly.

**Rejected.** Hand-rolled cookie/JWT handling: error-prone precisely where
correctness is a security property. Using supabase-js directly in the
proxy: no cookie chunking or refresh plumbing for App Router. Another auth
library (next-auth et al.): the JWT RLS policies read must be Supabase's.

---

## ADR-0026 · TenantContext lives in lib/domain as a leaf type module

**Status:** Accepted · **Date:** 15 December 2026 · **Evidence:** Phase 1 Task P5 review

**Context.** `withTenant` (in `lib/db`) produces the session context; domain functions consume it as a
parameter. `10-frontend-architecture.md` §1 says `lib/db` may import nothing above it, while `lib/domain`
may import `lib/db` types — which sanctions the domain importing a context type defined in `lib/db`.

**Decision.** `TenantContext` (and its drizzle `Tx` derivation) lives in
`lib/domain/tenancy/context.ts` as a **leaf module**: it may import only `lib/domain/tenancy/permissions`
types and drizzle/postgres-js *type* utilities. It must never import `lib/db`, `lib/auth`, `next`, `react`,
or `components`. `lib/db/withTenant.ts` imports the context type from there (type-only), and the ESLint
carve-out permits exactly that one subpath (`lib/db → lib/domain/tenancy/context`) and nothing broader.
The dependency direction is ports-and-adapters: the domain defines the session shape it needs; the
infrastructure layer produces it. §1's "lib/db imports nothing" is read as nothing *above* the domain
(app/components/actions), not as a ban on domain leaf types.

**Consequences.** Growing `context.ts` upward (any runtime import from infrastructure) breaks the leaf
contract and needs a new ADR; the lint carve-out makes accidental growth a build failure instead. If the
drizzle schema generic is ever introduced in `lib/db/client.ts`, the `Tx` derivation in `context.ts` must
be updated in the same commit (flagged in-code).

**Rejected.**
- Context defined in `lib/db` with domain type-importing it: follows §1's letter for the domain side but
  makes the domain session shape an infrastructure-owned type, and every domain consumer would pull the
  db module graph type-only at best.
- Duplicating context shapes per layer: drift between what `withTenant` sets and what domain reads.

---

## ADR-0027 · Stripe JavaScript SDKs pinned; vanilla Elements; one platform webhook endpoint

**Status:** Accepted · **Date:** 16 December 2026 · **Evidence:** Phase 9 Task M1 (plan Rulings 1, 2; `04-architecture/06-payments.md` locked stack names "Stripe" without JS packages)

**Context.** The locked stack (`02-tech-stack.md`) lists Stripe but no JavaScript packages, so Phase 9 commerce
needs an ADR before adding any. Payments also need an integration-testing strategy that never calls live
Stripe, and a webhook shape that serves both platform and connected-account events.

**Decision.** Add exact-pinned `stripe` (server SDK) and `@stripe/stripe-js` (loader only, dynamically
imported when a payment UI mounts) to `package.json`. Elements are driven with the vanilla `stripe-js`
API — no `react-stripe-js`. All payment behaviour sits behind a `StripePort` (real SDK implementation plus a
scriptable fake); tests use the fake port and HMAC-signed fixture payloads, never live Stripe. Webhooks
arrive at ONE platform endpoint, `POST /api/webhooks/stripe`: connected-account events carry the
`Stripe-Account` header and are verified against the platform webhook secret on the raw body; dedupe is the
`stripe_events` table (insert-first wins, duplicates ack 200 as no-ops). Bookwise never holds funds: charges
are direct on the tenant's Express account and `application_fee_amount` is NOT set in v1.

**Consequences.** Exact pins mean SDK upgrades are deliberate, reviewed changes (and the API version string is
pinned in the client constructor). Skipping `react-stripe-js` keeps Elements out of the first-load bundle
(perf-02 budget) at the cost of hand-managed mount/unmount lifecycle in the payment components. The fake port
must be kept honest against the real SDK's shapes — live test-mode Stripe smoke remains a credential-gated
follow-up, not a CI gate. One webhook endpoint means one signature secret and one dedupe table to operate;
per-tenant webhook endpoints are explicitly not offered.

**Rejected.**
- `react-stripe-js`: a React wrapper around a lazy-loaded, rarely-mounted widget — bundle cost on pages that
  never take a card, for lifecycle conveniences vanilla `stripe-js` already provides.
- Per-tenant (connected-account) webhook endpoints: N secrets and N signatures to verify, router/dedupe
  duplicated per tenant, for no v1 benefit — the platform endpoint receives connected events via
  `Stripe-Account` already.
- `application_fee_amount` in v1: Bookwise charges no platform fee yet; setting it would misstate the
  money flow and the tenant's payout expectations.
- Testing against live Stripe (test mode): network- and credential-dependent, flaky, and able to mask
  failures behind Stripe-side state — the fake port plus signed fixtures cover the contract deterministically.

---

## The log's rules

| Rule | Detail |
|---|---|
| Written at decision time | Not retrospectively |
| An edit to a decision is a new ADR | The old one is marked `Superseded by ADR-n` |
| The rejected alternatives are required | An ADR with no alternatives records a preference, not a decision |
| The consequences are required | Including the costs |
| A change to `02-tech-stack.md` needs an ADR | The stack is locked |
| An ADR that contradicts a normative document names it | And the document is updated in the same PR |
