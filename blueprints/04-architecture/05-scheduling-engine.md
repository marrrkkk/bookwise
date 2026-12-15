# The Scheduling Engine

**Status:** Normative · **Owner:** `04-architecture` · **Evidence:** `[S-2]` `[S-3]` `[S-12]` `[S-16]` · **ADR:** 0005, 0006

This is the most important module in the product. Read it before writing any code that touches time.

---

## 1. Contract

```ts
// lib/domain/scheduling
export function getAvailability(input: AvailabilityQuery): Promise<AvailableDay[]>;
export function assertSlotBookable(tx: Tx, input: BookableSlot): Promise<void>;
export function buildOccupiedInterval(a: AppointmentTimeInput): Interval;
```

`getAvailability` is pure with respect to the database (it reads, never writes) and is deterministic for a
given input and a given database state. `assertSlotBookable` is the **only** gate before an insert, and it
still does not replace the exclusion constraint.

---

## 2. Time handling — the rules, with reasons

### 2.1 Storage and representation

| Data | Type at rest | Type in memory | Rendered as |
|---|---|---|---|
| A moment | `timestamptz` | `Temporal.Instant` | The viewer's zone |
| A wall-clock rule (`09:00–17:00`) | `time` in the location's zone | `Temporal.PlainTime` | In the location's zone |
| A date-only (`birthday`, `holiday`) | `date` | `Temporal.PlainDate` | Unchanged, never zoned |
| A recurring weekly window | `(weekday smallint, start time, end time)` | — | — |
| A zone | `text` IANA id | — | — |

`Date` is banned in `lib/domain/**` and in `lib/format/**` by a lint rule
(`no-restricted-globals: Date`). `Date` may appear only inside an integration adapter that receives one
from a third party, and must convert at the boundary.

### 2.2 Why wall-clock first

A staff member's rule "Tuesday 09:00–17:00" is a statement about the *clock on the wall in the shop*, not
about a UTC instant. If it were stored as UTC, every DST transition would silently shift everyone's hours
by an hour — which is exactly the bug that makes booking systems lose trust. So:

1. Rules are stored as **local times** plus a weekday.
2. For a given date, they are materialised into instants using the **location's** zone rules for that date
   (`Temporal.ZonedDateTime.from({ timeZone, plainTime, plainDate })`).
3. Only then do intervals become comparable with stored appointments.

### 2.3 DST rules (non-negotiable)

| Situation | Rule | Why |
|---|---|---|
| **Spring forward** — the wall time does not exist (`02:30` on a day that jumps 02:00→03:00) | The slot is **not offered**. A rule starting at 02:00 starts at 03:00 (the transition's edge); a slot that would *begin* inside the gap is skipped | Offering a time that does not exist breaks a promise before it is made |
| **Fall back** — the wall time occurs twice | The **earlier** occurrence is used, and `dst_ambiguous = true` is stored on the appointment | Deterministic; the UI can annotate "*occurs twice; this is the first*" |
| A rule spans a transition | The rule's *duration in wall-clock terms* is preserved: `09:00–17:00` is 9 hours of wall time, which is 8 or 10 elapsed hours across a transition | Staff agreed to work until 5 pm, not for 9 hours |
| An appointment spans a transition | Its **elapsed duration is preserved** (`duration_minutes`), because a 60-minute service is 60 minutes | A massage does not become 120 minutes |
| Displaying a time in a third zone | Always with a zone label when the zone differs from the location's | Prevents the "arrived at the wrong time" failure |

These two rules conflict in principle (rule duration is wall-clock, appointment duration is elapsed).
The conflict is resolved by converting the rule to an instant range first, then fitting elapsed-duration
appointments inside it. A 60-minute appointment starting at 01:30 on a fall-back day therefore ends at
02:30 in the *first* occurrence — 60 elapsed minutes — and the availability engine will not offer a slot
that would run past the rule's end instant.

### 2.4 The zone data

Zone rules come from the runtime's IANA data (`[S-16]`). A container image is pinned to a date-stamped
ICU/tzdata version and the value is exposed on `/api/health` (`tzdata: 2026b`). A scheduled job alerts
if the running tzdata is more than two releases behind, because a government changing its DST rules
must not silently break bookings.

---

## 3. The availability algorithm

### 3.1 Inputs

```ts
type AvailabilityQuery = {
  tenantId: string;
  locationId: string;
  serviceId: string;
  staffIds: string[] | 'any';     // 'any' = all staff who can deliver it
  addonIds?: string[];
  dateFrom: PlainDate;            // inclusive
  dateTo: PlainDate;              // inclusive
  viewerTimeZone: string;         // for display only; computation uses the location's zone
  ignoreLimits?: boolean;         // admin booking
};
```

### 3.2 Steps

```
S0  Resolve
    - location (zone, opening hours)
    - service (duration, buffers, rules, deposit)
    - eligible staff (staff_services join), each with their own duration override
    - required/optional resources (service_resources)
    - tenant slot granularity, notice window, max advance

S1  Build the closed set per staff per date
    for each date in range:
      dayRules    = location.hours for weekday   (or closed)
      staffRules  = availability_rules for weekday, for this staff+location
      override    = availability_overrides for this staff+date  (replaces staffRules)
      timeOff     = approved time_off overlapping this date       (subtract)
      closed      = dayRules ∩ (override ?? staffRules) \ timeOff
      → materialise each block to [Instant, Instant) in the LOCATION's zone
      → apply DST rules (§2.3)

S2  Build the busy set per staff per date
    appointments        (status in pending, confirmed, in_progress)
    class_sessions      (same set, capacity-independent: the session occupies the staff)
    calendar_blocks
    external_busy_blocks  (from synced calendars; stale ones included with a marker)
    slot_holds          (live, not belonging to this session)
    → union of occupied intervals  (§4.3 for the buffer expansion)

S3  Build the busy set per resource per date (same sources, restricted to appointments that use it)

S4  Generate candidates per staff per date
    for each closed block:
      for t = ceil(block.start, granularity) .. block.end - occupiedDuration, step granularity:
        candidate = [t, t + occupiedDuration)
        accept if:
          candidate ⊆ block
          candidate ∩ staffBusy = ∅
          ∀ requiredResource: candidate ∩ resourceBusy = ∅
          notice window satisfied (unless ignoreLimits)
          max advance satisfied
          per-client limit satisfied
    → also compute for 'any' by unioning across staff, then collapsing duplicates
      (same start instant) into one option that reports how many staff are free

S5  Group and shape
    group by date in the LOCATION's zone
    drop dates with 0 candidates
    attach counts, first/last times, and the "next available" date
```

### 3.3 One query, not N

S1–S3 are a single SQL statement with CTEs (§`05-data/05-indexes-performance-seed.md` §4 contains the
query). The result is at most a few hundred rows. S4–S5 run in TypeScript over that result.

**Forbidden:** a loop that queries per slot, per day, or per staff member. The N+1 shape is the reason
booking pages are slow in most products, and it is caught by a query-count assertion in the integration
tests (`expectQueryCount(≤ 3)`).

### 3.4 The `'any'` staff case

For "any available", the candidate set is the union across eligible staff. Two details matter:

1. **A candidate at the same instant from two staff is one option** in the UI, labelled with the count
   (`3:15 pm · 2 staff free`), and the staff member is chosen at commit time — server-side, deterministically
   (the least-loaded staff member, so that a single practitioner does not absorb all work).
2. **The staff is never chosen on the client.** The client submits "any"; the server resolves it inside the
   transaction, then the conflict constraint decides.

### 3.5 Performance shape

| Range queried | Typical rows | Budget |
|---|---|---|
| One day, one staff | ≤ 200 intervals | 15–40 ms |
| One day, any staff (≤ 12 staff) | ≤ 1,500 intervals | 40–90 ms |
| 14 days, one staff (the date strip) | ≤ 2,000 intervals | 60–150 ms |
| 14 days, any staff | ≤ 12,000 intervals | 150–350 ms |

The date strip's counts are computed by the same query over 14 days but only need **whether** a date has
≥ 1 candidate and how many, so it uses an early-exit variant that stops generating after 20 candidates per
day. This is what keeps the strip under 100 ms.

---

## 4. Concurrency and the double-booking guarantee

### 4.1 Layers

| Layer | What it guarantees |
|---|---|
| Application pre-check (`assertSlotBookable`) | A good error message and a fast rejection |
| Per-staff row lock (`select … for update` on `staff_profiles`) | Serialises competing bookings for the same person within a transaction; makes the common case cheap |
| **Database exclusion constraint** | The actual guarantee. Nothing can be inserted that overlaps. Period |
| Hold (`slot_holds`) | Prevents a slot from being *offered* to two customers during a long checkout |

Only the third is a guarantee. The first two are performance and messaging.

### 4.2 The constraint

PostgreSQL does not support a **partial** exclusion constraint: `EXCLUDE` has no `WHERE` clause. A cancelled
appointment must free its slot without being deleted, so the constraint cannot live on the booking table itself.

The guarantee therefore lives in an **occupancy table** that holds one row per *live* booking. A cancelled,
completed, no-show or rescheduled booking has no row there, so its slot is free immediately — the constraint is
partial by construction, not by syntax.

```sql
create extension if not exists btree_gist;

-- One row per live booking: an appointment or a class session.
create table public.occupancy (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  staff_profile_id uuid not null references public.staff_profiles(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete set null,
  appointment_id   uuid unique references public.appointments(id) on delete cascade,
  class_session_id uuid unique references public.class_sessions(id) on delete cascade,
  occupancy        tstzrange not null,
  constraint ck_occupancy__owner check (num_nonnulls(appointment_id, class_session_id) = 1),
  constraint occupancy_staff_no_overlap
    exclude using gist (staff_profile_id with =, occupancy with &&)
);

create index idx_occupancy__staff on public.occupancy using gist (staff_profile_id, occupancy);

-- One row per live appointment and resource, same guarantee.
create table public.resource_occupancy (
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  resource_id    uuid not null references public.resources(id) on delete restrict,
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  occupancy      tstzrange not null,
  primary key (appointment_id, resource_id),
  constraint resource_occupancy_no_overlap
    exclude using gist (resource_id with =, occupancy with &&)
);
```

- **`btree_gist`** is what allows `staff_profile_id with =` alongside a range `with &&` in one GiST index
  (`[S-2]`, `[S-3]`). Without it, the constraint cannot be declared.
- **The range is the *occupied* interval**, generated from the appointment's columns
  (`occupied_start_at`, `occupied_end_at`), so it cannot drift from the times the customer was told.
- **The rows are maintained by `security definer` triggers** (`05-data/06-triggers.sql`), never by application
  code: an application that forgot to maintain them would forget the guarantee, and a member cannot write one
  (RLS grants `select` only).
- **A class session occupies one row**, so a session with 8 attendees is not 8 overlapping appointments.
- **A resource gets its own row** through `resource_occupancy`, and the room is freed the same way a person is.

### 4.3 Error handling

```
SQLSTATE 23P01 (exclusion_violation)
  constraint = occupancy_staff_no_overlap
  → domain throws SlotUnavailable { staffProfileId, requestedInterval }
  → the action returns { ok: false, code: 'SLOT_TAKEN', alternatives: [...] }
  → the UI shows: "That time was just taken. Here are the closest times." with the alternatives
     and every entered detail preserved
```

The alternatives are computed by re-running availability for ±3 days around the requested date and picking
the 3 nearest candidates by absolute time difference. This must complete in under 300 ms, so it queries a
narrow window, not the whole month.

### 4.4 Holds

| Property | Value |
|---|---|
| Created | When the customer reaches the payment step, or immediately on the details step if no payment is required |
| Duration | 10 minutes (tenant-configurable 5–30) |
| Scope | One staff member, one interval, bound to a random session cookie |
| Visible in availability | As busy **for other sessions**; the owning session sees its hold as "yours" |
| Released | On commit (converted into the appointment), on explicit abandon, on expiry (a job), or on session change |
| Enforcement | A `slot_holds` row is a busy interval; the appointment insert also deletes the matched hold in the same transaction |
| Cleanup | A job every 60 s deletes `expires_at < now()` holds |

A hold does **not** make the slot guaranteed — the exclusion constraint does. A hold makes the experience
honest: two people cannot both fill in their details and then race.

---

## 5. Reschedule, cancel and the freed slot

| Operation | Rule |
|---|---|
| Reschedule | Old row → `status='rescheduled'`, `rescheduled_to_id` set. New row inserted **in the same transaction** with the new interval. If the insert violates the constraint, the whole transaction rolls back and the old appointment is untouched. Never "cancel then create" in two transactions |
| Cancel | `status='cancelled'`, `cancelled_at`, `cancelled_by`, `cancellation_reason`. The partial index no longer includes it, so the slot is immediately free |
| Freed slot | Emit `slot.released` → waitlist offers, and `revalidateTag` the availability cache key for that (staff, date) |
| Class attendee cancel | Delete the attendance row (or mark `cancelled`); if it was the last attendee, either keep the session with 0 attendees for a configured grace period or cancel it — tenant setting `cancel_orphan_sessions` (default: cancel immediately and notify the staff member) |

---

## 6. Recurring appointments

| Aspect | Rule |
|---|---|
| Creation | `repeat: { everyWeeks: n, count: m }`, up to 52 occurrences |
| Placement | All occurrences are computed first, then **all** are checked for conflicts before any is inserted. If any conflicts, none are inserted and the conflicting dates are returned |
| Partial acceptance | The UI offers "book the 9 available and skip the 3 conflicting" as an explicit choice, listing the skipped dates |
| Linkage | Occurrences share `series_id`; each is an independent appointment (independent status, payment, notification) |
| Moving one occurrence | Does not move the series. "Move the whole series" is a separate, explicit action |
| Cancelling the series | Cancels future occurrences, keeps past ones; requires a confirmation listing the count and any fees |

---

## 7. Calendar sync and availability

External calendars contribute **busy blocks**, never free ones.

| Rule | Reason |
|---|---|
| A busy block only *removes* availability | We cannot know whether a personal calendar's free time means the shop is open |
| Blocks are stored with `stale_since`; blocks older than 6 h are still applied but flagged | Applying stale busy data is safe (it under-offers). Ignoring stale data is not (it over-offers) |
| A sync conflict with an existing appointment never deletes the appointment | The appointment is the commitment we made to a customer |
| Sync runs on a 5-minute incremental cycle plus webhook-triggered pull | Google's push carries no body `[S-21]`, so every notification costs one pull |
| Watch channels are renewed at 80% of their lifetime, with a new channel id (`[S-21]`: there is no auto-renew, and ids must be unique) | A lapsed channel means silently stale busy data |

Full detail in `08-calendar-sync.md`.

---

## 8. Testing the engine

The engine's test suite is the highest-value suite in the repository. Required cases
(`08-quality/02-test-matrix.md` §3 expands them):

| Case | Expected |
|---|---|
| Simple day: 09:00–17:00, 45 min, granularity 15 | Starts at 09:00, 09:15, …, last fitting start |
| Buffer before 15, after 15, 45 min, back-to-back bookings | Second booking starts 75 min after the first's start; no overlap in the buffer |
| Existing appointment in the middle | Candidates split around it, respecting both buffers |
| Required room occupied by another staff member | Candidates removed |
| Optional resource occupied | Candidates kept |
| Spring-forward day | No slot in the gap; hours start at the transition edge |
| Fall-back day | Earlier occurrence chosen; `dst_ambiguous = true` |
| Rule 09:00–17:00 across fall-back | The block ends at the correct instant for the location's zone |
| Appointment crossing midnight | Offered only if the whole interval is inside working hours |
| Time off approved | Removed |
| Live hold by another session | Removed; the owning session sees it |
| Notice window 120 min, now 09:00 | No slot before 11:00 |
| Max advance 60 days | Nothing beyond |
| Per-client limit 1/day, client already booked | No further slots for that client |
| Two parallel transactions on the same slot | Exactly one succeeds; the other gets `SLOT_TAken` with alternatives |
| Reschedule into a taken slot | Transaction rolls back; the original appointment is unchanged |
| Tenant in `Asia/Manila`, viewer in `America/New_York` | Same instant; the display differs; the confirmation states the location's zone |

---

## 9. What the engine must never do

- Never offer a slot that a buffer would make overlap.
- Never treat a class session as N overlapping appointments.
- Never compute availability on the client.
- Never trust a client-supplied `start_at` without re-deriving its validity inside the transaction.
- Never assume the tenant's zone for a location's rules — a tenant may run locations in two zones.
- Never use the application server's clock; `now()` comes from the database so a drifting container cannot
  offer a slot in the past.
- Never cache a "slot is free" decision across a write.
