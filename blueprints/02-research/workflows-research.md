# Workflows Research — How Service Businesses Actually Operate

**Status:** Reference (feeds normative documents) · **Owner:** `02-research`

This document records what real businesses do, as observed in production booking products and
industry guidance. It exists so that the specification in `07-workflows/*` is derived from practice
rather than invented. Source tags `[S-n]` resolve in `technical-sources.md`.

---

## 1. The shape of the market

Four product archetypes. Each makes a different trade, and Bookwise takes something from each.

| Archetype | Examples | Core trade | What it gets right | What it gets wrong |
|---|---|---|---|---|
| **Scheduling primitives** | Cal.com `[S-1]` | Individual calendars, links, round-robin, routing | Fast, honest availability; excellent public page; workflows and routing | No notion of a client, a service price, a walk-in, or a till |
| **Beauty marketplace** | Booksy `[S-9]`, Fresha `[S-10]` | Discovery + booking for salons | Category taxonomy, per-professional booking, review social proof, deposit norms | Marketplace-first: the business is a listing; heavy UI, dense promo surfaces |
| **Vertical SaaS with booking** | Square Appointments `[S-8]`, Acuity `[S-7]` | Booking as a feature of a payments/ops suite | Real resource assignment (rooms/chairs), card-on-file, packages, no-show policy in the booking flow | Feature sprawl; settings surfaces that a 3-person salon cannot navigate |
| **Enterprise scheduling** | Cal.com Enterprise `[S-11]` | Governance at scale | SSO/SCIM, audit logs, RBAC, sub-teams, per-team insights | Overhead only a 500-person org tolerates |

**Bookwise sits between archetypes 3 and 4 for the workspace and between 1 and 2 for the booking
page**: the public page must be as fast and honest as Cal.com's; the workspace must understand a
business as Square Appointments does; governance must be present from day one but invisible to a
3-person business.

---

## 2. A day in the life: what the software must support

Observed across the reference products and the published operating guidance of booking businesses.
Each row is a workflow that must exist in the product; the phase column says when.

### 2.1 Opening the day (staff, `P2`/`P4`)

| # | What happens | Product requirement | Phase |
|---|---|---|---|
| D1 | Staff opens the day view on a phone and sees only today | Default to *today*, not a month | 6 |
| D2 | They scan for gaps and back-to-backs | Density high enough that 8–14 appointments fit a phone screen without scroll-per-appointment; colour-coded by staff or service (user choice) | 6 |
| D3 | They check for overnight bookings made after close | New bookings since last visit must be visually distinct, not just audible | 6 |
| D4 | They see who has not confirmed | `pending` must be a visible state with a one-tap “confirm” | 6 |
| D5 | They check a client's notes before they arrive | Client notes one tap from the appointment, without leaving the day view (drawer, not page) | 7 |

### 2.2 During the day (`P2`, `P4`)

| # | What happens | Product requirement | Phase |
|---|---|---|---|
| D6 | A client arrives 10 minutes early | Check-in is one tap on the appointment row; sets `in_progress` at arrival time, not start time | 7 |
| D7 | A client is 15 minutes late | Staff must be able to start late, shorten the service, or mark no-show — three distinct choices with distinct outcomes | 7 |
| D8 | Someone walks in with no appointment | Create-and-start in under 90 seconds: pick client (or create by phone), pick service, start now | 7 |
| D9 | A client wants the same slot in four weeks | Repeat-booking from the appointment in one action, defaulting to the same weekday/time | 7 |
| D10 | The next appointment is late; the current one runs over | Dragging an appointment must warn that it now overlaps, and must let the staff decide (the customer is present), never silently block | 6 |
| D11 | A client asks to add a treatment on the spot | Add a service to a running appointment, extending the occupied interval, with conflict warning | 7 |
| D12 | The phone rings mid-service | Front desk can hold a slot for a caller without creating a fake appointment | 6 |
| D13 | Two staff share one room | Booking staff B's service that needs room 1 must fail or warn when staff A holds room 1 | 5, 6 |

### 2.3 Closing the day (`P2`, `P4`)

| # | What happens | Product requirement | Phase |
|---|---|---|---|
| D14 | Every finished appointment gets marked complete | A single “finish day” review listing anything left `confirmed` with a one-tap fix | 7 |
| D15 | Payment is taken at the chair, by card or cash | Checkout reachable from the appointment, one screen, tip and items, records the method | 9 |
| D16 | One client did not turn up | No-show marked from the appointment; the policy decides whether a fee is charged; the charge is a one-tap confirm because the amount was pre-agreed | 7, 9 |
| D17 | Cash needs to match the drawer | End-of-day totals by payment method, no report-building | 10 |
| D18 | Tomorrow morning's gaps should be filled | A short “tomorrow has 3 gaps” prompt with a one-tap “offer to waitlist” | 8 |

### 2.4 Weekly and monthly (`P3`)

| # | What happens | Product requirement | Phase |
|---|---|---|---|
| W1 | Staff availability changes next month | Weekly hours editor that shows the *consequence* (how many slots) before saving | 6 |
| W2 | A staff member is on holiday | Date override that offers to move or cancel their bookings, showing the list | 6 |
| W3 | A price changes | New price applies to new bookings only; existing appointments keep their price | 4 |
| W4 | A cancellation policy is tightened | Applies to new bookings only, because existing bookings recorded a policy version | 8 |
| W5 | Bank statement must be reconciled | Payout report per Stripe payout with a per-payment breakdown | 10 |
| W6 | A client is abusive | Block the client; blocking prevents online booking but does not delete history | 7 |
| W7 | A review comes in | Rating gate: 4–5 stars → public review prompt; 1–3 → private feedback to the business | 12 |

### 2.5 The customer's side (`P1`)

| # | What happens | Product requirement | Phase |
|---|---|---|---|
| C1 | Lands from an Instagram link on a phone | Booking page must render without JavaScript for the first meaningful paint; LCP ≤ 1.8 s | 5 |
| C2 | Wants “a haircut, soon, with whoever” | “Any available” staff option must be first-class, not a hidden toggle | 5 |
| C3 | Cannot decide between two services | Service list shows duration and price; tapping shows detail without losing the date | 5 |
| C4 | Needs a time after work | Date strip defaults to the next available day, not today | 5 |
| C5 | Slot list is empty | Empty state must offer the next available date, not a dead end | 5 |
| C6 | Has to enter details | Four fields maximum at the details step; name + phone + email; nothing else unless the service requires an intake form | 5 |
| C7 | Asked for a card | The amount and its purpose are stated above the field, and the policy in force is linked | 5, 9 |
| C8 | Slot taken while paying | Must never show a raw error: re-offer the nearest slots with the chosen details retained | 5, 6 |
| C9 | Wants to change the time | Magic link from the confirmation email → manage page → reschedule within policy | 8 |
| C10 | Wants to cancel | Same path; shows whether a fee applies *before* confirming | 8 |
| C11 | Cannot find the email | Booking page offers “find my booking” by email + last 4 of phone, rate-limited | 8 |
| C12 | Arrives at the wrong time because of timezone | Every confirmation states the time **and** the timezone explicitly | 5 |

---

## 3. Failure modes the product must survive

Derived from the reference products' documented behaviour and from the standard incident shapes in
scheduling systems.

| # | Failure | Naive behaviour | Required behaviour |
|---|---|---|---|
| F1 | Two customers pick the same slot simultaneously | Both see confirmation; staff sees a conflict | Second request fails atomically; customer is re-offered the nearest slots (ADR-0005) |
| F2 | Customer closes the tab during payment | Slot leaks, permanently lost | Hold expires automatically; slot returns to availability |
| F3 | Payment succeeds but the booking call fails | Money taken, no appointment | Reconciliation job finds paid-but-unbooked intents and either completes or refunds; the webhook is the source of truth (ADR-0009) |
| F4 | Reminder sent twice | Client gets two texts, loses trust, opts out | Outbox + idempotency key per (appointment, template, channel) |
| F5 | Daylight-saving transition | Appointments shift by an hour | Appointments stored as absolute UTC instants + the zone they were booked in; availability computed in wall-clock then converted (ADR-0006) |
| F6 | Staff deletes a service still booked | Orphans history | Services are archived (`archived_at`), never deleted while referenced |
| F7 | Time off approved over existing bookings | Silent conflict | Approval screen lists conflicting appointments and requires an explicit choice per appointment |
| F8 | External calendar has a personal event | Slot offered anyway; double-booking in real life | Synced busy blocks are part of the occupancy query |
| F9 | Client books, then emails asking to move outside policy | Manual work | Self-service reschedule with the exact policy outcome shown before confirmation |
| F10 | Tenant changes timezone | All history shifts | Zone is immutable on the tenant; only location zones may be edited and that requires a confirmation listing affected future appointments |
| F11 | Staff member leaves | Their appointments disappear or orphan | Member is deactivated; their history remains; a “reassign future appointments” flow is mandatory before deactivation completes |
| F12 | Two members with the same display name | Wrong staff booked | Staff are chosen by avatar + name, and the id is always in the URL |
| F13 | A very long service spans a closed period | Availability suggests it | Slot generation rejects any interval that is not fully inside working hours |
| F14 | Bulk reminder job runs during an outage | Everything sent at once on recovery | Jobs are time-windowed; a reminder whose window has passed is skipped, not sent late |

---

## 4. Time zone and DST handling — the rules

Time handling is where booking systems break. These rules are non-negotiable and are implemented
in `04-architecture/05-scheduling-engine.md`.

1. **Storage:** every instant is `timestamptz` in UTC. There is no other representation at rest.
2. **Zone ownership:** `tenants.timezone` (immutable), `locations.timezone`, `members.timezone`
   (display default), `appointments.timezone` (the zone in which the booking was made — recorded so
   the confirmation can be re-rendered exactly as agreed).
3. **Availability is wall-clock first.** Rules are `(weekday, start_time, end_time)` in the
   location's zone. They are materialised to absolute instants per date, using the zone's rules for
   that date. A rule “09:00–17:00” on a DST-spring-forward day still starts at 09:00 local.
4. **Ambiguous times** (fall-back: 01:30 occurs twice): choose the **earlier** occurrence, and record
   `dst_ambiguous = true` on the resulting appointment so the UI can annotate it.
5. **Non-existent times** (spring-forward: 02:30 does not occur): the slot is **not offered**.
6. **Duration is elapsed time, not wall time** for appointments that cross a transition, except for
   services whose definition is explicitly wall-clock (an “overnight” service). v1: elapsed time.
7. **Rendering:** every timestamp in the UI is rendered in the viewer's zone with an explicit zone
   label when it differs from the business's zone.
8. **Client library:** `Temporal` (ECMAScript 2026, Stage 4 in March 2026 `[S-12]`) via
   `temporal-polyfill` where the runtime lacks it. No `Date` arithmetic anywhere in domain code.

---

## 5. Policy economics

What the reference products converge on, and therefore what Bookwise defaults to.

| Setting | Industry norm | Bookwise default | Notes |
|---|---|---|---|
| Free cancellation window | 24 h (salons), 48 h (clinics), 2 h (professional services) | 24 h | Configurable; shown at booking and on the confirmation |
| Late-cancellation fee | 50% of service, capped | 50% | Only enforceable if a card is on file or a deposit was taken |
| No-show fee | 100% of service, capped | 100% | Requires a saved payment method; charged manually or automatically after a configurable grace period |
| Deposit | 20–30% or a fixed amount (e.g. $25) | 20% | Configurable per service |
| Reschedule limit | 1–2 free reschedules | 2 | Beyond the limit, treated as late cancellation |
| Reminder timing | 24 h and 2 h before | 24 h email, 2 h SMS | Per-tenant; quiet hours respected |
| Card on file | Standard in beauty and clinical | Optional, on by default for services ≥ 60 min | A hold, not a charge |

**Enforcement reality:** a policy the software does not enforce is a wish. Enforceable only when
one of: deposit taken, prepayment taken, card saved. Every UI that shows a policy to a customer
must therefore also state *how* it is enforced (“we hold your card, we don't charge it now”).

---

## 6. Operational realities that constrain the UX

| Reality | Consequence |
|---|---|
| Staff work one-handed, on a phone, sometimes with wet hands | Primary actions in the bottom third of the screen; no swipe gestures that need precision; tap targets ≥ 44 px |
| The front desk has a queue | Any modal that blocks the calendar must be dismissible with one tap and must not lose entered data |
| Clients book at night, on mobile data, in a hurry | The booking page must work at 3G speed and never show a spinner longer than 400 ms without a skeleton |
| Owners are not designers | Every settings change must state its consequence in plain words before it is saved |
| Businesses have irregular vocabulary | Service and category names are fully user-defined; the product's fixed vocabulary appears only in chrome, never in the tenant's content |
| Nobody reads a manual | Onboarding is progressive: the workspace shows what to do next, in place |
| Trust is fragile | Confirmation must be concrete: exact date, time, zone, address, staff name, price, policy, and a way to change it |

---

## 7. What we deliberately do differently

Evidence-based departures from the reference products, with the reason.

| Departure | Reference behaviour | Why we differ |
|---|---|---|
| No marketplace in v1 | Booksy/Fresha are discovery-first | Discovery is a demand-acquisition problem; a business using Bookwise already has its own clients. The booking page is a tool for *their* traffic |
| No account required to book | Some products require an account | Every field is a drop-off. Verification happens by email link after confirmation |
| Policy versioning on every appointment | Most products apply the *current* policy retroactively | Retroactive terms are a trust and legal failure. A client must be governed by what they agreed to |
| Buffers are part of the occupied interval | Many products treat buffers as cosmetic | Otherwise a 30-minute service with 15-minute cleanup can be sold twice in the same room |
| Resources are first-class | Most tools model only staff | A room or a chair is as scarce as a person; ignoring it produces real-world double bookings |
| Public availability rendered server-side | Many are client-rendered SPAs | LCP on a mid-tier phone; also honest: availability is a server fact, not a client guess |
| One calendar screen, no month view as default | Several default to a month grid | A service business plans hours, not months. Month is a lens, not the home |
| No SMS by default | Several push SMS hard | SMS costs money and can be marked as spam. Email is on by default; SMS is opt-in per tenant and per client |
