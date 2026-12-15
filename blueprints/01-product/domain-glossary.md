# Domain Glossary

**Status:** Normative · **Owner:** `01-product`

Every UI string, database column, API field and code identifier derives from this list. If a
concept is not here, it does not exist in the product. If two words are used for one concept, that
is a defect.

The canonical noun is listed with: definition, the type in code, the table it lives in, and the
words that are **forbidden** because they collide with it.

---

## 1. Tenancy and people

### Tenant
One business account. The unit of billing, data isolation, and configuration.
Every tenant-scoped table carries `tenant_id`.
Code: `Tenant` · Table: `tenants` · Key: `tenants.slug` (URL-safe, unique, immutable once published).
Forbidden synonyms: *organization*, *company*, *account* (ambiguous with a user account), *workspace*.
`workspace` is reserved for the `/app` UI shell only, never as a data concept.

### Location
A physical place where services happen. A tenant has 1..n. Every appointment happens at exactly
one location. Hours, resources and staff assignment are per location.
Code: `Location` · Table: `locations`.
Forbidden: *branch*, *store*, *site*.

### Member
A person who can sign in to the workspace. Belongs to exactly one tenant in v1.
Code: `Member` · Table: `members` (`member.id` is the tenant-scoped identity) · links `member.user_id → users.id`.
Forbidden: *user* when meaning a staff member (a `User` is a login; a `Member` is a participant in a tenant), *employee*, *admin*.

### User
An authentication identity, global across the platform. One user may be a member of one tenant in
v1 (extension point: `member` is already many-to-one on `user`).
Code: `User` · Table: `users`.

### Role
A member's permission level. Exactly one of: `owner`, `manager`, `staff`, `front_desk`, `readonly`.
Permissions are derived from the role, never stored per member except explicit overrides (v1: none).
Table: `members.role`.

### Staff member
A person whose time is bookable. A staff member is **always** a member, but not every member is a
staff member — a front-desk account has no bookable time.
Code: `StaffProfile` · Table: `staff_profiles` (1:1 with `members`).

## 2. Catalog

### Service category
A one-level grouping of services used for display order on the booking page. No hierarchy beyond one
level.
Code: `ServiceCategory` · Table: `service_categories`.

### Service
A thing a client books: a defined duration, optional buffers, a price, and rules.
Code: `Service` · Table: `services` · Key: `services.id`.
Forbidden: *product*, *item*, *treatment*, *appointment type*, *event type*.
Note: `event` is forbidden throughout — it collides with the calendar-sync concept.

### Variant
A distinct service that shares a group with others and is shown as a choice (“Cut”, “Cut & beard”).
Modelled as a separate `Service` with the same `service_category_id`. **Not** a row-level variation
of a base service.
Forbidden: *option*, *tier*.

### Add-on
An extra bookable increment attached to a service, which extends duration and price.
Code: `Addon` · Table: `addons`, joined by `service_addons`.

### Resource
A non-human thing an appointment occupies: room, chair, equipment, vehicle.
Code: `Resource` · Table: `resources`. Requirement expressed by `service_resources`
(`requirement` ∈ `required` | `optional` | `none`).
Forbidden: *asset*, *seat* (a seat is a capacity unit inside a class, not a resource).

### Staff-service assignment
The statement that staff member S can deliver service V, with optional duration/price override.
Table: `staff_services`.

## 3. Availability and time

### Time zone
An IANA identifier (`Asia/Manila`, `Europe/London`). **A tenant, a location, a member and a booking
each have an explicit zone.** All timestamps are stored as UTC `timestamptz`; every render converts
to a zone. Offsets are never stored as the only information.
Forbidden: *timezone offset*, *GMT+8* as a stored value.

### Working hours
A staff member's recurring weekly availability at a location, as one or more blocks per weekday.
Code: `AvailabilityRule` · Table: `availability_rules`.

### Date override
A date-specific replacement for a day's working hours: closed, different block, different location.
Code: `AvailabilityOverride` · Table: `availability_overrides`.
Forbidden: *exception*, *holiday* (a holiday is a kind of override, not a separate concept).

### Time off
A member-initiated request to be unavailable, which a manager approves or declines.
Code: `TimeOff` · Table: `time_off` · status: `requested` | `approved` | `declined` | `cancelled`.
Forbidden: *leave*, *vacation* (both imply HR features we do not have).

### Block
A calendar entry that reserves a staff member's time without a client: lunch, admin, personal.
Code: `CalendarBlock` · Table: `calendar_blocks`. Distinct from an appointment because it has no
client and no money.

### Slot
A candidate start time offered on the booking page. **A slot is never a stored row** — it is
computed. Two slots never overlap in a way that would allow a double booking.
Forbidden: *availability* when meaning a slot (availability is the set of slots plus the rules that
produced it).

### Slot granularity
The step in minutes between candidate start times (5, 10, 15, 20, 30, 60). Tenant setting.
Code: `tenants.slot_granularity_minutes`.

### Buffer
Padding around a service that is not worked but is occupied: setup/cleanup. Stored per service as
`buffer_before_minutes` and `buffer_after_minutes`. Buffers are part of the occupied interval and
must therefore be part of the overlap constraint.

### Occupied interval
The half-open range an appointment reserves for a resource:
`[start_at - buffer_before, end_at + buffer_after)`.
This exact definition is what the exclusion constraint and every availability query use.
Forbidden: any looser phrasing such as *appointment length*.

### Hold
A temporary claim on a slot, created when a customer reaches the payment step, released on timeout
(default 10 minutes) or on completion. Code: `SlotHold` · Table: `slot_holds`.

## 4. Booking

### Appointment
A booked commitment of one client's time with one staff member (and optionally resources) at a
location, for a service, over an occupied interval.
Code: `Appointment` · Table: `appointments` · Primary key: `appointments.id` (UUIDv7).
Forbidden: *booking* as a noun for the record. **“Booking” is the act** (the customer's journey); the
record is an *appointment*. This distinction is enforced in all copy and code.
Forbidden: *session* (reserved for a class occurrence), *reservation*, *event*.

### Appointment status
Exactly one of:
`pending` (awaiting confirmation or payment) · `confirmed` · `in_progress` · `completed` ·
`no_show` · `cancelled` · `rescheduled` (terminal — a pointer to its successor).
Transitions are specified in `07-workflows/08-state-machines.md`; any other transition is invalid.

### Class session
One occurrence of a class service: a capacity-limited appointment with a roster.
Code: `ClassSession` · Table: `class_sessions`; attendance rows in `class_attendees`.
The class service itself is a `Service` with `kind = 'class'`.

### Walk-in
A client present without a prior appointment. The front desk creates an appointment at the current
time; there is no separate entity.

### Waitlist entry
A client's request to be offered a slot that matches criteria when one frees up.
Code: `WaitlistEntry` · Table: `waitlist_entries`.

### Reschedule
Moving an appointment to a new occupied interval. Implemented as: old row → `rescheduled` with
`rescheduled_to_id`, new row created. History is never mutated.

### No-show
An appointment whose start time has passed, the client did not arrive, and a staff member marked it.
Distinct from *late cancellation* (client cancelled inside the window) — the fee logic and the client
flag differ.
Forbidden: *missed*, *absent*.

## 5. Clients

### Client
A person who receives services from one tenant. Tenant-scoped: the same human at two tenants is two
clients.
Code: `Client` · Table: `clients`.
Forbidden: *customer* in code; permitted in customer-facing copy only. *Contact*, *patient*
(the latter only in copy for clinical tenants).

### Client account
An optional sign-in for a client to view their own appointments via magic link.
Code: `ClientAccount` · Table: `client_accounts`. A client exists with or without one.
Forbidden: *user account* (that is a `User`).

### Guest
A client created through the public booking flow, with no client account. Not a different entity.

### Client note
Free text on a client, with visibility `internal` or `client_visible`.
Table: `client_notes`.

### Intake form
A set of questions attached to a service, answered by the client before the appointment.
Code: `Form`, `FormField`, `FormSubmission` · Tables: `forms`, `form_fields`, `form_submissions`.
Answers may contain health data → field-level encryption (ADR-0012).

## 6. Money

### Money
An integer amount in the currency's **minor unit** (cents), plus an ISO-4217 currency code taken from
the tenant. Never a float, never a string, never implicitly rounded.
Code: `Money { amount_minor: number; currency: string }` · Columns: `amount_minor bigint`,
currency implied by `tenants.currency` or by `payments.currency` where a processor is involved.

### Deposit
A partial amount collected at booking to secure the appointment.
### Prepayment
The full service price collected at booking.
Both are stored as an `PaymentIntent` with `kind` ∈ `deposit` | `prepayment` | `balance` | `fee` | `no_show_fee`.

### Payment
A record of money moved through a processor or recorded manually.
Code: `Payment` · Table: `payments` · never updated after `succeeded` except for `refunded_amount_minor`
via a separate `Refund` row.

### Refund
A distinct record linked to a payment. Table: `refunds`.

### Visit (checkout)
The commercial event that closes an appointment: line items, discounts, tax, tip, payment,
invoice. One visit per completed appointment, created at checkout.
Code: `Visit` · Table: `visits`, lines in `visit_lines`.
Forbidden: *order*, *sale*, *transaction* (transaction is reserved for database transactions).

### Invoice
The rendered, numbered document produced by a visit, with an immutable number from a per-tenant
sequence. Table: `invoices`.

### Package
A prepaid entitlement to N visits of a service (or set of services), with a balance.
Code: `Package`, `PackagePurchase` · Tables: `packages`, `package_purchases`, `package_ledger`.

### Membership
A recurring plan granting periodic credits or a standing discount.
Code: `Membership`, `MembershipSubscription` · Tables: `memberships`, `membership_subscriptions`.

### Gift card
A stored-value code issued by the tenant, redeemable against visits. Table: `gift_cards`,
`gift_card_transactions`.

### Tax
A rate applied to a service price, either **inclusive** (price contains tax) or **exclusive**
(tax added). Stored per service as `tax_rate_bps` (basis points) and `tax_inclusive boolean`, with a
tenant-level default.

### Discount code
A redeemable code that reduces a visit total under stated rules. Table: `discount_codes`.

### Fee
A charge not for a service: late-cancellation fee, no-show fee. Always a `Payment` of kind `fee`
or `no_show_fee`, never a negative line item on a visit.

## 7. Policy

### Cancellation policy
The tenant's rule set governing when a cancellation is free and when it costs money.
Code: `CancellationPolicy` · Table: `cancellation_policies` (versioned, never edited in place;
`appointments.policy_version_id` records which version was agreed).
Fields: `free_cancellation_hours`, `late_cancellation_fee_type` (`none` | `fixed` | `percent` |
`full`), `late_cancellation_fee_value`, `no_show_fee_type`, `no_show_fee_value`,
`reschedule_limit`, `reschedule_min_notice_hours`.

### Policy version
An immutable snapshot of a policy. **A booking is always governed by the version in force at the
moment of booking.** Changing the policy must not retroactively change the terms of existing
bookings — this is a legal and trust requirement, not a nicety.

### Agreement
The client's recorded acceptance of a specific policy version at booking time (timestamp, IP,
policy version id). Table: `appointments.policy_agreement` (jsonb) — required for every appointment
created through the public flow.

## 8. Platform

### Booking page
The public, per-tenant surface: `/b/[slug]`. Not a “microsite”.

### Widget
The embeddable booking flow loaded on a tenant's own website. `/embed/[slug]`.

### API key
A tenant-scoped credential for the public REST API. Table: `api_keys` (hashed secret, prefix,
scopes, last used).

### Webhook
An outbound HTTP notification to a tenant-registered endpoint. Table: `webhook_endpoints`,
`webhook_deliveries`.

### Outbox
The durable, ordered table of domain events committed in the same transaction as the state change,
then dispatched by the job runner. Table: `outbox_events`. This is how we never lose a side effect
and never double-send one (ADR-0007).

### Job
A scheduled unit of work: reminder to send, hold to expire, sync to run. Table: `jobs`.
Idempotency key is mandatory; every job is safe to run twice.

### Audit entry
An append-only record of a privileged action: who, what, before, after, when.
Table: `audit_log`.

### Impersonation
An operator acting as a tenant member, always time-boxed and always audited. Table: `impersonations`.

### Feature flag
A per-tenant boolean gate on unfinished or priced capabilities. Table: `feature_flags`.

## 9. Words we do not use, and why

| Forbidden word | Use instead | Reason |
|---|---|---|
| event | appointment, block, class session | Collides with calendar-provider “events” |
| booking (as a noun) | appointment | `booking` is the act; the record is an appointment |
| user, when a person in a business is meant | member | `User` is the auth identity |
| customer, in code | client | `customer` only in marketing copy |
| order / sale | visit | A visit is what happened; an order is what was bought |
| product | service | We sell time, not stock |
| store | tenant | `store` collides with the client's own shop |
| availability, when a single option is meant | slot | Availability is a set |
| calendar, when our calendar screen is meant | schedule view | `calendar` means an external Google/Microsoft calendar |
| admin (as a person) | owner, manager | Admins are a role, not a persona |
| transaction | visit (business) / database transaction (technical) | One word, two meanings, guaranteed bugs |
