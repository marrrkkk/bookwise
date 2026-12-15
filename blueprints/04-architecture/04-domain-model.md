# Domain Model

**Status:** Normative · **Owner:** `04-architecture` · **Vocabulary:** fixed by `01-product/domain-glossary.md`

The model in aggregates, their invariants, and the relationships. It is the contract that both the schema
(`05-data`) and the domain modules (`lib/domain`) implement. Where this document and the schema differ,
this document is right and the schema is a bug.

---

## 1. Aggregate map

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ Tenant  (root)                                                              │
│  ├─ Settings: timezone*, currency*, locale, slot_granularity, notice windows │
│  ├─ Branding: name, slug*, logo, brand_color, display_font                   │
│  ├─ CancellationPolicy (versioned, append-only)                             │
│  ├─ TaxRate, DiscountCode                                                    │
│  └─ locations[]                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
        │
        ├── Member (belongs to Tenant; role)
        │     └── StaffProfile (1:1, when bookable)
        │           ├─ AvailabilityRule[]   (weekly, per location)
        │           ├─ AvailabilityOverride[] (per date)
        │           ├─ TimeOff[]            (approved absence)
        │           ├─ CalendarBlock[]      (personal blocks)
        │           ├─ StaffService[]       (which services, with overrides)
        │           └─ CalendarConnection   (Google / Microsoft)
        │
        ├── ServiceCategory ── Service ── Addon[]
        │                       ├─ service_resources[] ── Resource
        │                       ├─ deposit rule
        │                       ├─ form (intake) reference
        │                       └─ booking rules
        │
        ├── Client ── ClientNote[], FormSubmission[], ClientAccount?
        │
        ├── Appointment  (the central aggregate)
        │     ├─ references: Client, Service, StaffProfile, Location, Resource[]
        │     ├─ occupied interval [start−buffer, end+buffer)
        │     ├─ status machine
        │     ├─ policy_agreement { version_id, accepted_at, ip, terms_hash }
        │     ├─ price snapshot (service price, duration, addons, discount)
        │     └─ Visit? (1:1 when completed and checked out)
        │
        ├─ Visit ── VisitLine[] ── Payment[] ── Refund[] ── Invoice
        │
        ├─ Package / PackagePurchase / PackageLedger
        ├─ Membership / MembershipSubscription
        ├─ GiftCard / GiftCardTransaction
        ├─ WaitlistEntry
        ├─ Review
        ├─ Form / FormField / FormSubmission
        ├─ NotificationTemplate / NotificationDelivery
        ├─ ApiKey / WebhookEndpoint / WebhookDelivery
        └─ AuditLog / OutboxEvent / Job
```

---

## 2. Aggregates and invariants

Each invariant is stated so that it can be tested. An invariant that is not tested does not exist.

### 2.1 Tenant

| Invariant | Test |
|---|---|
| `slug` matches `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$` and is unique | Unit + DB unique index |
| `timezone` is a valid IANA identifier and **immutable after creation** | Unit; DB trigger |
| `currency` is a valid ISO-4217 code and immutable after the first payment | Unit; DB trigger |
| `slot_granularity_minutes ∈ {5,10,15,20,30,60}` | DB check |
| A tenant without a location, an active staff member and a public service cannot accept a booking | Domain guard `tenant.isBookable()` |

### 2.2 Service

| Invariant | Test |
|---|---|
| `duration_minutes ∈ [5, 1440]` and is a multiple of 5 | DB check |
| `buffer_before_minutes`, `buffer_after_minutes ∈ [0, 240]` | DB check |
| `price_minor >= 0` | DB check |
| `tax_rate_bps ∈ [0, 10000]` | DB check |
| A service with `kind='class'` has `capacity >= 1`; other kinds have `capacity = 1` | DB check |
| Archiving a service does not affect existing appointments; its `archived_at` is set and it disappears from booking but not from history | Domain + query test |
| Changing a service's price affects **future** appointments only; existing appointments carry a price snapshot | Domain test |
| A service that requires a resource cannot be booked unless a resource of that type is free for the interval | Scheduling test |

### 2.3 Appointment — the central invariants

These are the invariants the whole product exists to protect.

| # | Invariant | Enforcement | Test |
|---|---|---|---|
| A1 | **No two live bookings overlap on the same staff member's occupied interval**, except a class session with capacity > 1 where attendees share the session's single occupancy row | DB exclusion constraint `occupancy_staff_no_overlap` on `public.occupancy` | Concurrency test with 2 parallel transactions |
| A2 | **No two live appointments overlap on the same required resource's occupied interval** | DB exclusion constraint `resource_occupancy_no_overlap` on `public.resource_occupancy` | Same |
| A3 | The occupied interval is inside the staff member's working hours for that date at that location, unless `is_override = true` | Domain guard on create/move | Unit + integration |
| A4 | The occupied interval is inside the location's opening hours, unless overridden by a manager | Domain guard | Unit |
| A5 | Status transitions follow `07-workflows/08-state-machines.md`; no transition is possible from a terminal state | DB trigger + domain guard | Exhaustive transition table test |
| A6 | `policy_agreement` is present for every appointment created through a public flow, and its `version_id` refers to the policy in force at `created_at` | DB `not null` for `source='public'` | Integration |
| A7 | The price snapshot is immutable after creation (`service_price_minor`, `duration_minutes`, `addons_total_minor`) | DB trigger rejecting updates to those columns | DB test |
| A8 | `start_at` and `end_at` are `timestamptz` in UTC; `timezone` records the zone in which the appointment was made | DB type + domain constructor | Unit |
| A9 | A class session's attendee count never exceeds `capacity` | DB check via trigger on `class_attendees` | Concurrency test |
| A10 | An appointment cannot be moved to overlap its own hold | Domain guard | Unit |

**A1 and A2 are the only invariants enforced by the database itself.** Everything else is a domain guard,
because it depends on rules that change. That asymmetry is deliberate: the ones the database owns are
the ones where a race would be unrecoverable.

### 2.4 Client

| Invariant | Test |
|---|---|
| `email` is normalised to lowercase and trimmed; `phone` to E.164 | Unit |
| A client with appointments cannot be deleted; it is anonymised (name/contact replaced, appointments retained) | Domain test |
| Merging two clients moves all appointments, notes, forms, packages and payments, then anonymises the loser, and writes one audit row per moved entity count | Integration |
| Dedupe: at booking, an existing client in the tenant with the same normalised email **or** phone is reused, never duplicated | Integration |
| Marketing consent is explicit, timestamped, and has a source | DB check `consent_source` when `consent=true` |

### 2.5 Money

| Invariant | Test |
|---|---|
| Every amount is an integer number of minor units | Type-level (`Money` brand) + DB check `>= 0` |
| A `Visit`'s total equals the sum of its lines minus discounts plus tax plus tip, exactly, with any rounding applied once at the total | Property-based test over random line sets |
| A `Payment` with `status='succeeded'` is never updated except by appending a `Refund` | DB trigger |
| `refunded_amount_minor <= amount_minor` | DB check |
| The sum of applied gift card / package credit / payment never exceeds the visit total | Domain guard |
| Tax rounding uses the tenant's configured mode (`round_half_up` on the total, not per line) | Property-based test |

### 2.6 Availability rules

| Invariant | Test |
|---|---|
| `start_time < end_time` for every rule | DB check |
| Rules for the same member/location/weekday do not overlap | DB exclusion constraint on `(staff_profile_id, weekday, tstzrange-of-time)` or a domain guard + a unique partial index |
| An override either closes a date entirely or replaces that date's rules | Domain |
| Approved time off never overlaps an existing appointment without an explicit resolution | Domain guard on approval; the resolution list is the UI's payload |

---

## 3. Relationships and cardinality

| From | To | Cardinality | Notes |
|---|---|---|---|
| Tenant | Location | 1 : n | ≥ 1 |
| Tenant | Member | 1 : n | ≥ 1 with role owner |
| Member | StaffProfile | 1 : 0..1 | Created when the member becomes bookable |
| StaffProfile | Service | n : m | `staff_services`, with duration/price overrides |
| Service | Resource | n : m | `service_resources`, with `requirement` |
| Service | Form | n : 0..1 | Intake form |
| Client | Appointment | 1 : n | A client exists with 0 appointments |
| Appointment | Visit | 1 : 0..1 | Created at checkout |
| Visit | Payment | 1 : n | Deposit, balance, fee |
| Visit | Invoice | 1 : 0..1 | Numbered per tenant |
| Client | PackagePurchase | 1 : n | Balance tracked in a ledger |
| ClassService | ClassSession | 1 : n | Each session is an appointment-like row with capacity |
| ClassSession | ClassAttendee | 1 : n | ≤ capacity |
| WaitlistEntry | Client | n : 1 | — |
| Appointment | OutboxEvent | 1 : n | Side effects |

### 3.1 Why class sessions are a separate table, not appointments with capacity

A class session has: one staff member, one time, one room, *n* attendees who each have their own client
record, payment and attendance. Modelling attendees as appointments would put *n* rows on one staff-time
interval, which violates A1 and would force an exception into the exclusion constraint. Instead:

- `class_sessions` holds the session itself, with its own exclusion constraint against staff and resource
  occupancy (one row per session, so A1 holds).
- `class_attendees` holds each client's participation, with its own price snapshot and payment linkage.
- A booking of a class therefore creates **one** session row when it is the first attendee, and adds an
  attendee row thereafter.

This is the only structural exception in the model and it is confined to `kind='class'`.

---

## 4. The scheduling model, formally

The parts of the model that compute availability. Full algorithm in `05-scheduling-engine.md`.

### 4.1 Time primitives

```ts
type Instant = Temporal.Instant;          // absolute, UTC
type ZonedDateTime = Temporal.ZonedDateTime;
type Interval = { start: Instant; end: Instant };   // half-open [start, end)
```

### 4.2 The three interval kinds

| Kind | Source | Meaning |
|---|---|---|
| **Free** | Computed from rules | Offered as candidate slots |
| **Busy** | `appointments` + `class_sessions` + `calendar_blocks` + `external_busy_blocks` + live `slot_holds` | Never offered |
| **Closed** | Location hours, overrides, time off | Never offered, and visually hatched in the calendar |

A candidate slot is valid iff `[start, start + occupiedDuration)` lies entirely inside Free and intersects
no Busy interval, for the staff member **and** for every required resource.

### 4.3 Occupied duration vs service duration

```
service_duration       = service.duration_minutes + Σ selected_addons.duration_minutes
occupied_duration      = service.buffer_before_minutes
                       + service_duration
                       + service.buffer_after_minutes
slot_step              = tenant.slot_granularity_minutes
```

The customer is shown `service_duration` and the times `start–end`; the *system* reserves
`occupied_duration`. Both are in the appointment: `duration_minutes` (shown) and the derived occupied
range (constraint). Confusing the two is the single most common bug in booking systems; the schema makes
it impossible by storing both explicitly.

### 4.4 Where each rule lives

| Rule | Storage | Evaluated |
|---|---|---|
| Weekly hours | `availability_rules` | Per date, in the location's zone |
| Date override | `availability_overrides` | Replaces the day |
| Time off | `time_off` (approved) | Subtract |
| Location hours | `locations.hours` (jsonb) | Intersect |
| Buffers | `services` | Extend the occupied interval |
| Slot granularity | `tenants` | Candidate generation step |
| Notice window | `services.min_notice_minutes` + `tenants` default | Filter candidates |
| Max advance | `services.max_advance_days` | Filter candidates |
| Per-client limit | `services.max_per_client_per_day` (and active-appointment limit) | Filter candidates |
| Resource requirement | `service_resources` | Intersect resource free intervals |
| Class capacity | `class_sessions.capacity` | Attendee count |

---

## 5. Domain events

Named for the fact that happened, past tense. Emitted to the outbox in the same transaction as the state
change (ADR-0007).

| Event | Payload (minimum) | Consumers |
|---|---|---|
| `appointment.created` | appointment_id, tenant_id, client_id, staff_profile_id, start_at, source | Confirmation email/SMS, calendar sync push, webhook, analytics |
| `appointment.confirmed` | appointment_id, by (member/client/system) | Notification, webhook |
| `appointment.rescheduled` | old_id, new_id, moved_by | Notification to both, sync update, webhook |
| `appointment.cancelled` | appointment_id, reason, cancelled_by, fee_applied | Notification, policy fee, waitlist offer, webhook |
| `appointment.completed` | appointment_id, completed_at | Review request job, packaging of credits, analytics |
| `appointment.no_show` | appointment_id, marked_by | Policy fee, client flag, analytics |
| `visit.finalised` | visit_id, total_minor, payments | Receipt, report refresh, webhook |
| `payment.succeeded` | payment_id, kind, amount_minor, provider_ref | Receipt, appointment confirmation gate, webhook |
| `payment.failed` | payment_id, reason | Customer notification, ops alert if repeated |
| `refund.created` | refund_id, payment_id, amount_minor | Receipt, report refresh |
| `package.purchased` / `package.redeemed` | purchase_id, delta | Balance display, notification |
| `membership.renewed` / `membership.cancelled` | subscription_id | Credits, notification |
| `client.created` / `client.merged` | client_id | Analytics |
| `slot.released` | staff_profile_id, interval, reason | Waitlist offer |
| `sync.conflict` | member_id, external_event_id, appointment_id | Staff notification |
| `form.submitted` | submission_id, client_id, form_id | Pre-visit checklist update |
| `review.received` | review_id, rating, appointment_id | Public page, owner notification |

Events are the only way modules communicate side effects. A domain function never sends an email
directly; it emits an event, and a job handler sends it. This is what makes a booking atomic and a
notification retryable.

---

## 6. Status machines (summary)

Full tables in `07-workflows/08-state-machines.md`. Here, only the shape.

```
Appointment:
  pending ──▶ confirmed ──▶ in_progress ──▶ completed
     │            │              │
     ├────────────┼──────────────┼──▶ cancelled
     │            │              └──▶ no_show
     └────────────┴──────────────────▶ rescheduled (terminal, → successor id)

Payment:
  requires_payment ──▶ processing ──▶ succeeded ──▶ (refunded | partially_refunded)
                            └──▶ failed ──▶ (voided)

Visit:
  open ──▶ finalised ──▶ (refunded | partially_refunded)

WaitlistEntry:
  waiting ──▶ offered ──▶ (accepted | expired | declined)  ; waiting ──▶ cancelled

TimeOff:
  requested ──▶ (approved | declined) ──▶ cancelled
```

---

## 7. Anti-corruption boundaries

| Boundary | Why | Shape |
|---|---|---|
| Stripe | Money objects, statuses and webhooks are Stripe's vocabulary | `lib/integrations/stripe` translates to `Payment`/`Refund`; nothing outside it knows a `PaymentIntent` exists |
| Google/Microsoft Calendar | Events, sync tokens and watch channels | `lib/integrations/calendar` produces `ExternalBusyBlock`; nothing outside it knows a "sync token" exists |
| Email/SMS providers | Delivery semantics, templates | `lib/comms` produces `NotificationDelivery` |
| The design system | Visual vocabulary must not leak into domains | Domains produce data shapes, never class names or variants |

A domain module importing from `lib/integrations/**` is a defect; it imports an *interface* declared in
`lib/domain/ports.ts` and the integration implements it.

---

## 8. What the model deliberately does not have

| Absent | Reason |
|---|---|
| A `Booking` entity | The act, not a record. The record is `appointment` |
| A generic `Event` or `Entry` table with a `type` column | Everything would become a nullable column; the appointment, block and session are different enough |
| Stored slot rows | Slots are computed; storing them makes them stale and doubles the write load |
| A `Customer` table distinct from `Client` | One entity; the same human at two tenants is two rows, correctly |
| A soft-delete flag on appointments | Status is the truth; a deleted appointment is a cancelled one with `deleted_at` only for GDPR erasure |
| A single `transaction`/`sale` table | `Visit` (what happened) and `Payment` (money moved) are different facts with different lifecycles |
| A `settings` key-value blob per tenant | Typed columns and typed tables; a blob is where invariants go to die |
