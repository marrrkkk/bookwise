# Product Definition

**Status:** Normative · **Owner:** `01-product` · **Consumers:** everything

---

## 1. One sentence

Bookwise turns a service business's real capacity — people, rooms, equipment, time — into bookable
inventory that a customer can reserve in under sixty seconds on a phone, and that staff can run a
day from without leaving one screen.

## 2. The problem, stated precisely

Small and mid-sized service businesses lose money in four specific places. Everything in Bookwise
exists to attack one of them.

| # | Leak | Evidence (see `02-research/workflows-research.md`) | Bookwise answer |
|---|---|---|---|
| L1 | **Reachable only during business hours.** Bookings that need a phone call die at 9pm, during a service, or on a Sunday. | Booksy/Fresha/Acuity all lead with "book 24/7"; Square leads with the same. Universal across reference products. | Public booking page, no account, no app install. |
| L2 | **No-shows and late cancellations.** A 2026 survey of booking tooling consistently reports no-show rates of 10–30% without a deposit and 3–8% with one. | Deposit/no-show-fee is a headline feature in Square, Acuity and Cal.com (`[S-7]`). | Policy engine with card-on-file, deposit, prepayment, and automatic fee capture. |
| L3 | **Double-booking and invisible capacity.** Owners run several staff, several rooms, and one shared chair; naive calendars let the same resource be promised twice. | Exclusion-constraint pattern is the established fix (`[S-3]`). | Database-level non-overlap guarantee, not a UI check. |
| L4 | **Admin work is a second job.** Retyping a booking into an invoice, a tax report, a reminder text. | "Calendar, Booking, Marketing and Payments all in one app" is the pitch of every competitor (`[S-9]`). | One record from booking → visit → payment → report; no re-entry. |

## 3. Positioning

**Bookwise is opinionated.** It is not a marketplace (we do not supply demand), not a website
builder, and not a general-purpose form tool. It is the operational core of a business that sells
appointments.

Three consequences that shape every screen:

1. **The customer is a guest, not a user.** They never create an account to book. An account is
   offered only after the first booking, and only to see history and manage appointments.
2. **The workspace is a tool, not a brochure.** Density and keyboard speed beat whitespace and
   imagery inside `/app`. Both surfaces share one design system; they do not share one layout.
3. **Time is the inventory, and it is scarce.** Every screen that shows time must show *whose* time,
   *what else* occupies it, and *what happens* if it is taken.

## 4. Target business profile

Bookwise v1 targets a business that satisfies **all** of:

- sells **time with a person, a resource, or a group** (not products shipped);
- has **1–50 staff** across **1–5 locations**;
- takes **10–1,500 bookings per week**;
- charges for services in **one currency** with optional tax;
- needs **deposits or prepayment** for at least some services, or wants them;
- today runs on **a paper book, a spreadsheet, DMs, or a competitor with a bad calendar**.

Out of target for v1 (see §6): hotels with nightly stays, flights, restaurant table turns,
multi-day tours, medical billing to insurers.

### 4.1 Primary segments, in order of design priority

| Segment | Example | What it stresses |
|---|---|---|
| **Appointment services** | Barbershop, salon, nail studio, tattoo, massage | One staff : one client, short visits, high volume, repeat clients, strict no-show economics |
| **Clinical & wellness** | Physiotherapy, dental, aesthetics, therapy, optometry | Intake forms, consent, privacy, room + equipment constraints, longer visits |
| **Instruction & studios** | Yoga, pilates, music lessons, tutoring, driving school | Classes with capacity, recurring attendance, packages, memberships |
| **Field & on-site** | Mobile massage, home repair, photographer | Travel buffers, service areas, address capture |
| **Professional services** | Consultant, coach, accountant, notary | Buffers, pre-meeting intake, longer durations, invoicing |

Designing for segments 1 and 2 first guarantees the harder problems (resource constraints, privacy,
deposits) are solved; segments 3–5 are then configuration, not new architecture.

## 5. Personas

Each persona has one primary job and one primary screen. Screens are specified in
`03-design/08-screen-inventory.md`; journeys in `07-workflows/*`.

### P1 · Nadia — the customer
32, books on her phone between tasks. Found the business on Instagram. Wants: a slot that works,
confirmation she can trust, and the ability to move it without a phone call.
**Fears:** being charged invisibly, arriving to a wrong time, filling a form twice.
**Success:** booked in under 60 seconds, first attempt, no account created.
**Primary screens:** `/b/[org]`, `/b/[org]/confirmation`, `/me`.

### P2 · Marco — the practitioner
28, barber, three chairs, works off a phone. Wants: the next hour, not the next month. Sees
today's column, checks a client in, marks no-shows, takes payment, moves on.
**Fears:** the calendar lying to him; a booking he did not see; double work at close.
**Success:** a whole day run from the calendar screen with no page changes except detail drawers.
**Primary screens:** `/app/calendar/day`, `/app/checkout`.

### P3 · Aisha — the owner-manager
41, runs two locations. Sets the rules: who works when, what a service costs, what the cancellation
policy is, who can see revenue. Wants to know whether the week went well and where the gaps are.
**Fears:** staff sharing credentials, policy set wrong and unenforceable, month-end reconciliation.
**Success:** changes a policy in under 2 minutes and can prove the change took effect.
**Primary screens:** `/app/settings/*`, `/app/availability`, `/app/reports`.

### P4 · Dan — the front desk
24, part-time, high turnover. Answers the phone, walks in clients, takes cash. Needs to be
productive on day one.
**Fears:** booking the wrong slot, deleting something, taking a payment incorrectly.
**Success:** completes a walk-in booking and a payment in under 90 seconds after a 10-minute tour.
**Primary screens:** `/app/calendar`, `/app/booking/new`.

### P5 · Priya — the platform operator (internal)
Runs Bookwise itself. Needs to support tenants, investigate incidents, and never see client health
data by accident.
**Success:** every support action is audited; no cross-tenant query exists outside an explicit,
logged impersonation.
**Primary screens:** `/ops` (internal, separate deployment scope).

## 6. Non-goals for v1

Explicitly out of scope. Each is a real product decision, not an omission.

| Non-goal | Why |
|---|---|
| Being a consumer marketplace | Requires demand supply and ad economics; not our differentiator |
| Website builder / landing pages | Competitors bundle it poorly; a business already has a site or an Instagram |
| Inventory of physical goods, shipping, POS hardware | Square owns this; we integrate via API instead |
| Hotel/flight/table inventory | Different primitives (nights, seats, turns); would distort the data model |
| Insurance claim submission, e-prescribing | Regulatory surface far beyond v1 |
| Native mobile apps for staff | PWA-quality responsive web covers it; native is a Phase 14+ decision |
| Multi-currency per tenant | One currency per tenant in v1; multi-currency is a documented extension point |
| Custom code / arbitrary scripting by tenants | Security and support cost |
| AI scheduling agent writing to the calendar | Research is done (`02-research/`); deliberately deferred — see ADR-0016 |

## 7. Capability inventory

Every capability has an ID. Phases in `09-delivery/01-phases.md` claim capabilities; a phase is not
done until its claimed capabilities pass `08-quality/04-definition-of-done.md`. **No implementation
work may begin on a capability not listed here** — if it is needed, it is added here first.

### 7.1 Tenant & identity

| ID | Capability |
|---|---|
| `CAP-ID-01` | Sign up, sign in, sign out; email + password and Google OAuth |
| `CAP-ID-02` | Email verification and password reset |
| `CAP-ID-03` | Create a tenant (business) with name, slug, timezone, currency, locale |
| `CAP-ID-04` | Invite staff by email; roles owner / manager / staff / front-desk / readonly |
| `CAP-ID-05` | Multiple locations per tenant |
| `CAP-ID-06` | Per-user profile (display name, photo, bio, colour) |
| `CAP-ID-07` | Session management, “sign out other devices”, audit of sign-ins |
| `CAP-ID-08` | Optional TOTP two-factor for tenant members with role ≥ manager |

### 7.2 Catalog

| ID | Capability |
|---|---|
| `CAP-CAT-01` | Service categories (grouping only, one level) |
| `CAP-CAT-02` | Service with name, description, duration, buffer before/after, price, tax, colour, image |
| `CAP-CAT-03` | Service variants (e.g. “Cut — 30m”, “Cut & beard — 45m”) as separate services sharing a group |
| `CAP-CAT-04` | Add-ons attached to services (extra 15m scalp massage) |
| `CAP-CAT-05` | Per-location service availability and per-service price override |
| `CAP-CAT-06` | Service visibility: public / link-only / hidden |
| `CAP-CAT-07` | Service booking rules: min/max notice, max advance window, per-client limit |
| `CAP-CAT-08` | Deposit/prepayment rule per service (none / fixed / percent / full) |
| `CAP-CAT-09` | Intake form attachment per service |
| `CAP-CAT-10` | Staff ↔ service assignment with per-staff duration and price override |
| `CAP-CAT-11` | Resources: rooms, chairs, equipment; service ↔ resource requirement (required / optional / none) |
| `CAP-CAT-12` | Class/session services: capacity, recurring series, waitlist |

### 7.3 Availability & scheduling

| ID | Capability |
|---|---|
| `CAP-SCH-01` | Per-staff weekly working hours per location, multiple blocks per day |
| `CAP-SCH-02` | Date overrides (holiday, extra hours, different location) |
| `CAP-SCH-03` | Time off requests and approvals (staff-initiated, manager-approved) |
| `CAP-SCH-04` | Location opening hours used as an outer bound |
| `CAP-SCH-05` | Slot generation honouring duration, buffers, resource availability, existing bookings, and calendar-sync blocks |
| `CAP-SCH-06` | Slot granularity and “show slots that leave ≥ N minutes buffer” settings |
| `CAP-SCH-07` | Admin booking (any time, override conflicts with a warning) |
| `CAP-SCH-08` | Short-lived holds so a slot cannot be taken twice during checkout |
| `CAP-SCH-09` | Recurring appointments (fixed interval, N occurrences) |
| `CAP-SCH-10` | Personal calendar blocks for staff (lunch, school run) |
| `CAP-SCH-11` | Waitlist with automatic offer when a slot frees |
| `CAP-SCH-12` | Timezone-correct display: every timestamp shown in the viewer's zone, stored as UTC |

### 7.4 Appointments

| ID | Capability |
|---|---|
| `CAP-APT-01` | Create, reschedule, cancel an appointment; immutable appointment history |
| `CAP-APT-02` | Guest booking without an account, keyed by email + phone |
| `CAP-APT-03` | Status lifecycle: pending → confirmed → in-progress → completed / no-show / cancelled |
| `CAP-APT-04` | Reschedule request from customer with tenant-configurable approval requirement |
| `CAP-APT-05` | Cancellation with policy evaluation (free / fee / forfeit deposit) |
| `CAP-APT-06` | Late-arrival and partial-completion handling |
| `CAP-APT-07` | Appointment notes (internal and client-visible, separated) |
| `CAP-APT-08` | Group/class appointments with attendee roster and capacity |
| `CAP-APT-09` | Calendar feed (`.ics`) per staff member, plus Google/Apple subscribe link |
| `CAP-APT-10` | Two-way Google Calendar and Microsoft 365 sync per staff member |

### 7.5 Clients

| ID | Capability |
|---|---|
| `CAP-CLI-01` | Client record: name, email, phone, birthday, address, tags, notes, marketing consent |
| `CAP-CLI-02` | Automatic dedupe on email/phone at booking |
| `CAP-CLI-03` | Client merge with a full audit trail |
| `CAP-CLI-04` | Appointment history and lifetime value per client |
| `CAP-CLI-05` | Intake form submissions stored per client per service |
| `CAP-CLI-06` | Client flags: no-show count, blocked, requires deposit |
| `CAP-CLI-07` | GDPR-style export and delete of a client |
| `CAP-CLI-08` | Client self-service portal `/me` (magic-link sign-in only) |

### 7.6 Commerce

| ID | Capability |
|---|---|
| `CAP-PAY-01` | Stripe Connect Express onboarding per tenant |
| `CAP-PAY-02` | Deposit, full prepayment, or card on file at booking |
| `CAP-PAY-03` | Save payment method for future use; charge on cancellation/no-show |
| `CAP-PAY-04` | In-person payment recording (card terminal, cash, manual) |
| `CAP-PAY-05` | Checkout that produces an invoice with line items, tax, discounts, tips |
| `CAP-PAY-06` | Refund (full or partial) from a visit |
| `CAP-PAY-07` | Packages (prepaid bundle of N of a service) with balance tracking |
| `CAP-PAY-08` | Memberships (recurring plan granting periodic credits) |
| `CAP-PAY-09` | Gift cards: issue, redeem, partial redemption, balance |
| `CAP-PAY-10` | Discount codes and manual discounts |
| `CAP-PAY-11` | Tax: per-service rate, inclusive or exclusive, per-tenant rounding rule |
| `CAP-PAY-12` | Daily payout/settlement reconciliation report |
| `CAP-PAY-13` | Financial immutability: no edit to a finalised payment; corrections are new rows |

### 7.7 Communication

| ID | Capability |
|---|---|
| `CAP-COM-01` | Templates for confirmation, reminder, reschedule, cancellation, receipt, review request |
| `CAP-COM-02` | Email delivery with per-tenant sender name and reply-to |
| `CAP-COM-03` | SMS delivery with per-tenant sender, country-aware opt-in |
| `CAP-COM-04` | Reminder schedule relative to appointment (e.g. 24h and 2h), per tenant |
| `CAP-COM-05` | Delivery log with status per channel and per attempt |
| `CAP-COM-06` | Opt-out handling and quiet hours |
| `CAP-COM-07` | Tenant-branded message variables, preview, test send |
| `CAP-COM-08` | Tenant-wide announcement / marketing blast to segmented client list (opt-in only) |

### 7.8 Engagement

| ID | Capability |
|---|---|
| `CAP-ENG-01` | Post-visit review request with rating gate (public review vs private feedback) |
| `CAP-ENG-02` | Public review display on the booking page |
| `CAP-ENG-03` | Rebooking prompt (“book again in 4 weeks”) |
| `CAP-ENG-04` | Waitlist join from the booking page and auto-offer |
| `CAP-ENG-05` | Referral/source tracking on bookings (UTM, referral code) |

### 7.9 Reporting

| ID | Capability |
|---|---|
| `CAP-REP-01` | Calendar occupancy and utilisation per staff, service, location, period |
| `CAP-REP-02` | Revenue, tax, tips, discounts, refunds, net payout |
| `CAP-REP-03` | Booking funnel: impressions → booking started → confirmed → attended |
| `CAP-REP-04` | No-show and cancellation rate, by policy and by client |
| `CAP-REP-05` | Client retention, new vs returning, average visit interval |
| `CAP-REP-06` | Staff commission / payout report |
| `CAP-REP-07` | CSV export for every report |

### 7.10 Platform

| ID | Capability |
|---|---|
| `CAP-PLT-01` | Public booking site per tenant at `/b/[slug]` with services, staff, reviews, hours, map |
| `CAP-PLT-02` | Embeddable widget (`<script>` + inline iframe) with theme passthrough |
| `CAP-PLT-03` | Public REST API with API keys scoped to a tenant |
| `CAP-PLT-04` | Outbound webhooks (booking created/rescheduled/cancelled, payment succeeded) |
| `CAP-PLT-05` | Audit log of every privileged action |
| `CAP-PLT-06` | Internal ops console for support with audited impersonation |
| `CAP-PLT-07` | Tenant data export (full JSON + CSV) and account deletion |
| `CAP-PLT-08` | Feature flags per tenant |

## 8. Success metrics

Measured on the product itself (`09-delivery/03-runbooks-and-analytics.md` defines the events).

### 8.1 Customer-facing (the booking surface)

| Metric | Target | Measured as |
|---|---|---|
| Median time from booking page load to confirmed | **≤ 60 s** | `booking_started` → `booking_confirmed` |
| Step-1 abandonment (service not chosen) | **≤ 25%** | `booking_started` without `service_selected` |
| Confirmation-screen reach rate per session | **≥ 35%** | `booking_confirmed` / sessions on `/b/*` |
| Booking page LCP on a mid-tier phone, 4G | **≤ 1.8 s** | Real-user metric, p75 |
| Bookings created without an account | **≥ 95%** | `booking_confirmed` where `client_account_id is null` |
| Reschedules done self-service (not by phone) | **≥ 60%** | reschedule events with `actor = client` |

### 8.2 Business-facing (the workspace)

| Metric | Target |
|---|---|
| Time for a new tenant to publish a bookable service | **≤ 10 min**, unassisted |
| Week-4 staff retention of the calendar screen (daily active use) | **≥ 80%** of tenants |
| No-show rate for tenants using deposits | **≤ 8%** |
| Double bookings created by the system | **0** — enforced by constraint; any occurrence is a P1 incident |
| Payment reconciliation mismatch rate | **≤ 0.1%** of transactions per month |
| Median time to check in + complete a visit | **≤ 45 s** |

### 8.3 Engineering health

| Metric | Target |
|---|---|
| p95 API latency, workspace read endpoints | ≤ 300 ms |
| p95 API latency, availability endpoint | ≤ 400 ms |
| Error rate (5xx) | ≤ 0.1% of requests |
| Test coverage on scheduling, money and policy modules | ≥ 90% branches |
| Migrations applied without manual step | 100% |

## 9. Constraints

| Constraint | Consequence for the build |
|---|---|
| Must run on a phone first, as a web app | No native-only APIs, no heavy client bundle on `/b/*`, tap targets ≥ 44 px |
| Single currency per tenant | `currency` on `tenant`; money stored as integer minor units + currency |
| Tenant data must be isolated in the database, not just in application code | RLS on every tenant table (ADR-0004) |
| Payments are the tenant's, not ours | Stripe Connect; Bookwise never holds funds (ADR-0009) |
| A booking must never be double-sold | Postgres exclusion constraint on resource-time (ADR-0005) |
| Emails and SMS cost money and can be marked as spam | Deduplicated sends, per-channel opt-in, quiet hours |
| Health-adjacent tenants exist | No health data leaves the tenant; field-level encryption for intake answers; audit on read of intake forms |
| Must be operable by a small team | One deployable, managed Postgres, managed email/SMS, no self-run infrastructure |

## 10. Open questions

Tracked here rather than left vague. Each has an owner and a decision deadline tied to a phase.

| # | Question | Owner | Deadline | Current leaning |
|---|---|---|---|---|
| Q1 | Do we support a **second currency** on a per-location basis? | Product | Before Phase 9 | No; `tenant.currency` only |
| Q2 | **Marketplace discovery** (`/explore`) — ever? | Product | After Phase 13 | No for v1; schema leaves `tenant.is_discoverable` |
| Q3 | **Payments in Africa/SEA** without Stripe Connect coverage | Product | Before Phase 11 | Phase 11 ships Stripe only; adapter boundary in `06-payments.md` |
| Q4 | Native push for staff instead of SMS | Product | Phase 14 | Web Push after PWA manifest lands |
| Q5 | Do we allow **staff to set their own** working hours without approval? | Product | Before Phase 6 | Configurable per tenant, default off |
