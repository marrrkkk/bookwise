# Bookwise Phase 5 — Availability + Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Direct user instruction 15 Dec 2026: no review gates — implement → codespace proof → commit.

**Goal:** Phase 5 (`01-phases.md` Phase 5): availability migrations + the scheduling engine (`getAvailability`/`assertSlotBookable`/`buildOccupiedInterval`, one-SQL busy/rules fetch, GiST indexes), exclusion-constraint double-booking guarantee with 23P01 alternatives, holds, `/app/availability` editor, public `/b/[slug]` steps 1–4 + confirmation + manage token + .ics. Gate: matrix §3 + §7 (scoped below), booking a11y checklist, LCP budget.

**Architecture:** Pure Temporal core first (DST materialisation + candidate generation, unit-tested incl. the DST matrix), then one-SQL fetch + TS generation (≤3 queries/request), then booking transaction (assert → dedupe client → insert → policy snapshot → resources → delete hold), then UI. DB exclusion constraints are the only guarantee; everything else is UX speed.

**Tech Stack:** As before + `temporal-polyfill` 1.0.9 exact pin (locked stack; Node 26 native Temporal not relied on). No other new deps expected.

**Spec:** `MASTERPROMPT.md` §2.3 Phase 5 row; `04-architecture/05-scheduling-engine.md` (ENTIRE); `07-workflows/01-customer-booking.md`; `03-design/09-ui-screen-specs.md` S01–S06 + §5; `05-data/02-schema-core.sql` (availability/appointments sections), `05-data/05-indexes-performance-seed.md` §1–2, `04-rls-policies.sql`, `06-triggers.sql` §5–6; `08-quality/02-test-matrix.md` §3/§7.

## Global Constraints

- Phase 0–4 constraints bind. `Date` banned in `lib/domain` + `lib/format` (lint exists) — Temporal everywhere in scheduling, including tests for domain logic (integration adapters may use Date only outside domain).
- Wall-clock rules live in the LOCATION zone; instants are `timestamptz`; durations are elapsed minutes; `now()` is always the DB's.
- No client-side availability computation; the client submits intent, the server re-derives validity inside the booking transaction.
- Public booking reads go through `security_invoker` views (`tenants_public`, `public_services`); guest writes go through server actions on privileged/withTenant-executor paths per the §3.3 service-role class — no `anon` insert policies anywhere.

## Rulings (research conflicts resolved; doc corrections land with their tasks)

1. **Migration numbering:** literals 0006–0009 collide with shipped files (0006 staff_services_delete, 0013, 0022). New files continue the sequence with blueprint labels in headers: `0023_availability.sql`, `0024_clients.sql`, `0025_appointments.sql`, `0026_class_sessions.sql`, `0027_public_views.sql`. Conventions §6.1 annotated in the M1 commit.
2. **Clients land minimally in Phase 5** (`0024`): schema-core clients DDL (full) so `appointments.client_id` FK exists at booking time; `client_accounts` (features) stays Phase 7 — `authz_client_ids`/`authz_tenant_ids` client unions activate then via `CREATE OR REPLACE` (Phase 1 evolution comments already mark the seams).
3. **Payments deferred:** deposit modes `fixed|percent|full` and save-card flows return the catalogue `payment_required` outcome (honest, no charge attempted) until Phase 9 Stripe. `none` mode books fully (status `confirmed`). Declined-card/abandon paths (B9–B11) defer with it. Appointment created only when no payment is required this phase — never a pending-then-stuck row.
4. **Manage/reschedule/cancel (B12–B14 legs):** Phase 5 ships token page + read card + cancel/reschedule execution (single-tx reschedule; exclusion-violation → nothing changes) with fee evaluation LIMITED to the stored policy row's fields when a version exists (free-window check from `free_cancellation_hours`); fee *charging* is Phase 9 (cancel still cancels; copy never claims a charge that won't happen — preview text comes from the policy row or the honest no-fee-yet wording recorded in the M5 report). Full policy engine/preview matrix is Phase 8 (Ruling in gate doc).
5. **Outbox/jobs deferred:** no outbox table this phase; hold expiry handled by query-time filtering (`expires_at > now()`) plus opportunistic delete of expired holds inside hold-creation transactions. Email sending is Phase 8 — confirmation copy uses the spec's not-yet-sent variant where delivery is unproven.
6. **Policy version at booking:** latest `cancellation_policies` version effective for the tenant (max version with `effective_from <= now()`); if none exists, the booking transaction creates v1 with DDL defaults via the privileged executor (append-only insert path) and snapshots it. `policy_agreement` JSON: `{policyVersionId, termsHash, acceptedAt (DB now via SQL), ip?}` — IP only if the actions layer passes it (omit rather than invent headers plumbing; document).
7. **Materialisation authority = TS Temporal.** The §2 SQL shape is adapted: one statement returns RAW wall-clock rule rows (location hours jsonb exploded in SQL, staff rules, override blocks), busy instant ranges (appointments via occupancy, class sessions, calendar_blocks, slot_holds; external_busy_blocks CTE omitted until Phase 8 with seam comment; resource busy via `resource_occupancy` join per required resources), time-off ranges. TS materialises windows per date in the location zone (`ZonedDateTime.from` with `disambiguation:'earlier'` for fall-back; gap starts clamp forward to the transition edge; empty if end ≤ start after clamping). Candidate starts step in ELAPSED granularity minutes from each block's start instant (displayed start = candidate + buffer_before). Add-on durations extend service duration before buffers (occupied = bufferBefore + serviceDuration + Σaddons + bufferAfter). Per-staff duration overrides change occupied duration per staff.
8. **`'any'` resolution:** least-loaded = fewest occupied minutes that local date (from busy data), tiebreak staff position then id; resolved server-side at hold/booking time, never client-chosen.
9. **Per-client daily limit** enforced in `assertSlotBookable` only (client known post-dedupe); public availability does not apply it. `max_daily_appointments` enforced in generation + assert (count from busy_bookings that date; class sessions count 1).
10. **Service limit overrides win** over tenant defaults (`min_notice`/`max_advance` nullable on services). Granularity is tenant-only.
11. **Class booking:** step 3 lists sessions (seeded/crafted in Phase 5; admin creation UI is Phase 6 calendar composer — a domain `createClassSession` fn + seed fixtures land now). Seat booking inserts appointment + `class_attendees` in the booking tx; capacity trigger 23514 → `conflict` code with "That class is now full" + next sessions as alternatives data. No holds on sessions; no waitlist (Phase 12).
12. **Recurring (CAP-SCH-09) deferred:** no repeat picker exists in S01–S06; series columns exist for Phase 6+ calendar work. Recorded descope (capabilities SCH-09 not claimed this phase).
13. **Cache:** availability cached in-process 30s keyed `avail:{tenant}:{service}:{staffKey}:{dateFrom}:{dateTo}:{tz}` (range-key deviation documented); bust on booking commit + hold create/release for that tenant+service. Booking shell `revalidate: 60` with tag `tenant:{id}`.
14. **`.ics`:** confirmation download (single appointment, `text/calendar` route) + per-staff feed route `/api/calendar/[staffId].ics` gated by HMAC token (secret from `SUPABASE_SERVICE_ROLE_KEY` via getServerEnv().SUPABASE_SERVICE_ROLE_KEY? No — separate `CALENDAR_FEED_SECRET` env optional with dev fallback derived from service key presence; implementer designs minimal signed-token (exp + staffId), tests format/content. Feed lists confirmed appointments for staff (RLS-bypassing privileged read).
15. **Tenants-immutable trigger attach:** stays deferred (references visits, Phase 9) — slug-lock trigger analogously attaches in 0025 with appointments present for the slug check (slug lock uses appointments count; tz/currency checks via to_regclass seams in domain until Phase 9 attaches the DB trigger). Documented in migration headers.

## Review Focus

- DST edge semantics drifting between SQL-shifted times and Temporal materialisation (Ruling 7 exists precisely to pin one authority).
- `assertSlotBookable` and generation disagreeing (offered-but-unbookable or the inverse) — both must share the pure candidate predicate.
- Hold expiry races: two sessions passing assert, one losing at occupancy insert → 23P01 alternatives path, never a 500.
- Idempotency: double-submit returns the SAME appointment (key stored on appointment row `idempotency_key` unique per tenant — column from schema-core if present, else add in 0025 with comment).
- Public views leaking non-public services (link/hidden/archived must never appear in S01 except link via direct slug resolution in Phase 5 booking page load — link services reachable by direct service deep-link only, design in M5/M6).

---

### Task M1: Migrations 0023–0027 (availability, clients, appointments, class, views)

**Files:**
- Create: `supabase/migrations/0023_availability.sql` — `timerange` + `private.time_subtype_diff`, availability_rules (+overlap exclusion), availability_overrides, time_off, calendar_blocks; RLS via generator per 04 (read exact calls; §4.3 own-write narrowing for rules); touch triggers.
- Create: `supabase/migrations/0024_clients.sql` — clients verbatim schema-core DDL + RLS generator call per 04 + touch.
- Create: `supabase/migrations/0025_appointments.sql` — enums (appointment_status, appointment_source), appointments (+generated occupied cols, agreement check, idempotency_key unique-partial if schema-core has it — check), appointment_resources, slot_holds, occupancy + resource_occupancy (+exclusions, GiST indexes per 05 §1.1), FKs (policy_version_id→cancellation_policies, class_session_id FK deferred to 0026 ALTER), occupancy sync triggers (06 §5 verbatim-adapted), transition guard + immutable-snapshot triggers (06 §6/§2 verbatim from 06-triggers + schema-core), slug-lock trigger on tenants (appointments-count guard), touch triggers, RLS (generator + §4.1 appointments narrowing + occupancy select-only).
- Create: `supabase/migrations/0026_class_sessions.sql` — class_sessions + class_attendees, capacity trigger (06 §4 verbatim-adapted), class occupancy sync trigger, FK appointments.class_session_id, RLS generator calls.
- Create: `supabase/migrations/0027_public_views.sql` — `tenants_public` + `public_services` security_invoker views verbatim from 04 §4.5 (columns/exclusions exactly as spec'd there).
- Modify: `scripts/seed.ts` — extend fixtures: availability_rules for seeded staff (from location hours), class sessions for Acme (class service), clients minimal rows for dedupe tests? (seed.ts tenants only today — add rules/sessions/clients only if tests need them; keep seed idempotent).
- Test: `tests/db/schema-scheduling.test.ts` — exclusion rejects overlapping occupancy insert (real insert, exit criterion verbatim), generated occupied cols math, agreement check (public without policy fails), slug lock trigger (after appointment exists, slug update refused — insert via superuser), transition guard rejects illegal status jump, class capacity trigger (attendee beyond capacity 23514), FK cascades/restricts spot checks, RLS enabled everywhere (runner assert covers).
- Doc edits (controller at commit): conventions §6.1 numbering annotation.

### Task M2: Scheduling pure domain (Temporal core)

**Files:**
- Modify: `package.json` — add `temporal-polyfill` 1.0.9 exact.
- Create: `lib/domain/scheduling/index.ts` (barrel for scheduling only), `time.ts` (materialiseWindow with DST rules, instant<->plain conversions, addMinutes elapsed), `occupied.ts` (`buildOccupiedInterval`), `candidates.ts` (pure generation: blocks+busy+resources+caps+limits → candidates with the shared predicate also used by assert), `types.ts`.
- Test: `tests/unit/scheduling.test.ts` — sched-01…18 base cases as pure tests where DB-free (simple day, buffers back-to-back 75min, split by existing appointment, DST gap/overlap edges, notice/advance filters, midnight-crossing wholly-inside rule) + `sched-dst-01…05` incl. generated 2024–2027 × 6 zones matrix (sched-dst-04) with zone list fixed in test.

### Task M3: Availability query + assertSlotBookable (DB layer)

**Files:**
- Create: `lib/domain/scheduling/availability.ts` — `getAvailability(input, executor)`: resolve service/tenant/staff (S0) inside ONE main query (raw wall-clock rules incl. location hours exploded from jsonb via SQL, overrides, busy unions incl. resource_occupancy for required resources, holds with session_key param, approved time_off) + TS materialisation/generation (Ruling 7); `assertSlotBookable(tx, input)` re-derives via candidates predicate + per-client limit + staff lock ordering documented (caller holds staff row lock in booking tx); `resolveAnyStaff` least-loaded; 30s in-memory cache (Ruling 13).
- Modify: `lib/domain/scheduling/index.ts` exports.
- Test: `tests/integration/scheduling.test.ts` — sched-tz-01/02, sched-res-01/02, sched-any-01/02, sched-hold-01/02/03, sched-limit-01 (assert leg), sched-q-01 (query count ≤3 via counting wrapper), sched-q-02 (enable_seqscan=off still fast/correct), sched-perf-01 (seeded 12 staff × 14d < 400ms — timed with generous ceiling + reported ms), parallel-tx race (two concurrent asserts+inserts via occupancy constraint → exactly one succeeds, other 23P01 mapped).

### Task M4: Booking domain (hold → submit tx → manage)

**Files:**
- Create: `lib/domain/booking/{createHold,submitBooking,manageBooking,clients}.ts`:
  - `dedupeClient(tx, tenantId, {email, phoneE164, firstName})`: select by email (citext) then phone, under `SELECT … FOR UPDATE` on matching row; insert new otherwise (unique violation → re-select, race-safe).
  - `createHold(ctx-privileged-executor, {tenantId, serviceId, staffId|'any' resolved, startAt, sessionKey})`: assertSlotBookable first, delete expired holds for staff, insert hold (occupancy = occupied interval, expires now()+hold_minutes via SQL), return {holdId, expiresAt} (expires computed by DB: `returning expires_at`).
  - `submitBooking(executor, payload incl idempotencyKey, client{idempotency dedupe first: existing appointment by (tenant,idempotency_key) → return it})`: staff lock `select for update` on staff_profiles row → assertSlotBookable with client limit → dedupe client → policy version resolve-or-create-default (Ruling 6) → insert appointment (status confirmed when deposit none; deposit-required services → payment_required outcome BEFORE insert — Ruling 3: no row created) → appointment_resources for required → delete matching hold → COMMIT → return {appointmentId, reference (short id? confirmation ref = appointment id slug? Confirmation URL uses booking reference — use id (uuid) path segment; manage token separate)}.
  - Manage: `getManageBooking(tokenHash)` privileged read (token sha256, expiry end+30d), `cancelAppointment(executor, id, by)` status transition via domain rules (already-cancelled → conflict), `rescheduleAppointment(executor, id, newStart, staffResolution)` single tx (old→rescheduled+rescheduled_to_id, insert new w/ snapshots copied, same client/service; 23P01 → slot_taken outcome, tx rollback leaves old untouched).
  - Seams: slot_taken alternatives fn (re-run availability ±3d, 3 nearest by abs diff, <300ms budget assert in test).
- Test: `tests/integration/booking.test.ts` — book-27/28/29/30/32 legs, double-submit idempotent (same key → same id, one row), parallel submit race (one confirmed, other slot_taken + alternatives ≥1 when near slots exist), reschedule-into-taken rollback, cancel frees slot (occupancy row gone → rebookable), class seat booking + full-session conflict, guest-disabled tenant refusal (book-31 domain leg).

### Task M5: Booking actions + availability editor actions

**Files:**
- Create: `lib/actions/booking.ts` ('use server' thin wrappers + handler cores in handlers.ts): createHoldAction, submitBookingAction (idempotency key from client payload field, validated uuid), getAvailabilityAction (read, for step-3 refresh: tenant+service+staff+range params revalidated server-side, NEVER trusts client-computed slots), cancelAppointmentAction, rescheduleAppointmentAction (manage token auth: token → appointment via privileged read, then withTenant tx for writes), previewManageAction (read-only preview outcome {freeUntil, feeState:'none-this-phase'|…} per Ruling 4).
- Create: `lib/actions/availability.ts`: saveAvailabilityRulesAction (replace week rules for staff+location), upsertOverrideAction, deleteOverrideAction, requestTimeOffAction (self), decideTimeOffAction (manager/owner), previewAvailabilityChangeAction (count appointments outside new hours via real query → {affectedCount, firstFew}).
- Modify: `lib/domain/tenancy/errors.ts` additions if needed (slot-taken error type in scheduling domain instead — implementer decides, note it).

### Task M6: Public booking UI (S01–S06) + availability editor UI

**Files:**
- Create: `app/(booking)/b/[slug]/layout.tsx` (tenant brand theme injection: five var overrides per frontend-arch §3 from tenant.brand_color converted oklch — domain helper `brandVars(tenant)` in lib/domain/tenancy/brandColor.ts extension), `page.tsx` (steps 1–2 server-rendered initial HTML: services+staff+first-date slots in ONE round trip via getAvailability(14d) + counts), `steps-client.tsx` (step state in URL searchParams, silent 15s refresh on step 3 via getAvailabilityAction, hold creation at details-step entry when no payment required), `confirmation/[reference]/page.tsx` (from committed row only, .ics download link, policy deadline line), `manage/[token]/page.tsx` (read card + reschedule/cancel flows per S06 copy incl fee-preview honest Phase-5 wording), `calendar.ics/route.ts` (single-appointment ICS) + `app/api/calendar/[staffId]/route.ts` (feed, HMAC token).
- Modify: `lib/ui/nav.ts` — availability destination available:true.
- Create: `app/(app)/app/availability/page.tsx` (+ client editor: staff picker, weekly grid with drag ranges + time-input fallback, overrides list, time-off request/approve lists) + `app/(app)/app/availability/actions.ts` re-export wrappers?? Actions live in lib/actions/availability.ts (M5) — page imports loaders from handlers pattern (loadAvailabilityEditorData loader in handlers.ts, M5).
- Tests: `tests/e2e/booking.spec.ts` — B1 any-available, B2 specific staff, B4 refresh keeps state, B5 back keeps selection, B6 ?service= deep link, B7 full-day empty state + next-available jump, B8 single-staff skip, B15 keyboard-only (Tab/Enter path), B17 320px, B19 reduced-motion (emulated), B21 NY viewer books Manila-labelled times, B22 double-submit (double-click submit → one appointment), book-24 (no client fetch before slots: assert slots present in initial HTML response), book-26 (initial HTML contains first-date slots). B3 race leg in Playwright via two contexts (submit same slot sequentially → second sees slot_taken banner + alternatives, details retained) — include if stable, else integration-level (already M4) + note.
- LCP budget: book-25 Lighthouse leg deferred to Phase 13 hardening (CI lighthouse step exists in pipeline §2 list but not yet wired — record).

### Task M7: Gate

- `docs/phases/5.md` + booking-loss a11y checklist (`docs/a11y/phase-5.md`: B15/B16/B19 legs, slot_lost live announcements, focus management step changes).
- Full codespace verify + CI green; slot race test evidence quoted.

## Self-review notes

- Capability scoping per Rulings 3/4/5/12 recorded here and in gate doc; `01-phases.md` Phase 5 gate line gets a scoped annotation in M1's commit (matrix §3/§7 legs as ruled).
- sched-perf-01 <400ms on codespace 2-core with seeded 12×14 — test asserts with ceiling + prints ms; CI runner may differ (same 2-core class) — keep ceiling at 400ms per spec, tune seed size if codespace infeasible and record.
- The §2 SQL gaps (location hours, resources, date filtering) are fixed in M3's query by design (Ruling 7); blueprint §2 text annotation lands with M3 commit (controller).
