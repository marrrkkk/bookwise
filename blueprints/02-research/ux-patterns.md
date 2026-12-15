# UX Pattern Research — What Production Booking Products Do

**Status:** Reference; converts to normative rules in `03-design/*` · **Owner:** `02-research`

Each pattern below was observed on live reference products. For each: the pattern, where it is used,
the evidence for why it works, and Bookwise's decision — **adopt**, **adopt and change**, or
**reject**. A pattern marked adopt-and-change states exactly what changes.

---

## 1. The booking funnel

### 1.1 Slot-first vs service-first entry

**Observed.** Cal.com opens on the calendar (`[S-1]`). Booksy and Fresha open on a service list
(`[S-9]`, `[S-10]`). Square's booking site is service-first.

**Why it matters.** A customer who knows what they want (a haircut) is served by service-first. A
customer who knows *when* they are free is served by slot-first. In appointment services, the
service determines the duration, which determines the slots — so slot-first is impossible without
first knowing the service.

**Decision: adopt service-first, with a date-forward second step.** Service → staff (or “any”)
→ date → time → details. The date step always opens on the *next date with availability*, never on
today-with-nothing. This is the single highest-leverage detail in the funnel: an empty today grid is
the most common abandonment point.

### 1.2 “Any available” staff

**Observed.** Cal.com's round-robin and “any” team links (`[S-11]`); Booksy's “any professional”
option; Square's “book with any team member” (`[S-8]`).

**Why it matters.** For a new customer, the staff choice is a decision they cannot make — they have
no basis. Offering “any” converts indecision into availability. Businesses that prefer to control
assignment still get it because “any” can be disabled per tenant.

**Decision: adopt.** “Any available” is the first option, labelled with the aggregate number of
staff who can deliver the service, and it resolves to a concrete staff member at slot selection.

### 1.3 Availability presentation

**Observed.**
- Cal.com: a vertical list of times per day, 12h/24h toggle, timezone shown inline (`[S-1]`).
- Fresha: a horizontal date strip (7–14 days) with a count, then a slot grid in 3 columns.
- Booksy: date strip, then “Morning / Afternoon / Evening” groupings.
- Square: month calendar + slot list, with an explicit “next available” link.

**Evidence for the date strip.** The seven-day strip answers the most common hidden question —
“when could this happen?” — without a page change. It also gives the business a demand signal
unavailable in a month grid.

**Decision: adopt-and-change.** Horizontal date strip of 14 days with an availability dot/count on
each; slots below grouped by Morning (< 12:00), Afternoon (12:00–17:00), Evening (≥ 17:00) in the
location's zone; a 12h/24h toggle persisted per viewer; explicit timezone label whenever the
viewer's zone differs from the location's. **Change:** the group label carries the count
(“Afternoon · 6 times”) so the customer knows whether to scroll.

### 1.4 Slot granularity and empty states

**Observed.** Most products show only free slots; when none are free, several show a bare “No times
available” with no next step.

**Decision: adopt-and-change.** An empty day always offers three concrete moves: the nearest date
that *does* have availability (linked, with the date), “join the waitlist” (if enabled), and “call
the business” (tel: link from the tenant's phone). Never a dead end. This is a hard requirement in
`08-quality/02-test-matrix.md`.

### 1.5 Form length at the details step

**Observed.** Cal.com asks name/email/notes; Booksy asks name/email/phone plus marketing consent;
clinical tools add intake forms inline, which is where abandonment spikes.

**Decision: adopt-and-change.** Details step asks **first name, email, phone** — three fields — and
nothing else. Intake forms are moved **after confirmation**, delivered by the confirmation email as
an optional pre-visit step, and only required before the appointment starts (the workspace blocks
check-in until a required form is complete, with a “send again” action). Rationale: every field
before confirmation is a drop-off; a form after confirmation is a convenience.

### 1.6 Payment at booking

**Observed.** Square and Cal.com (no-show fees) support card-on-file at booking (`[S-7]`, `[S-13]`).
Stripe documents the exact constraint that shapes the design: a card authorization is valid for
about 7 days for online customer-initiated payments and 5 days for merchant-initiated (`[S-13]`).

**Consequence — this is a design constraint, not a preference.** An appointment booked 3 weeks ahead
*cannot* hold an authorization until the visit. Therefore the only durable instruments are:
(a) **save the payment method** and charge later, (b) **charge a deposit/prepayment now**, or (c)
record the intent and charge on a card the processor can reuse. Bookwise implements (a) and (b) as
the two modes, and never pretends an authorization will survive to the appointment date.

**Decision: adopt.** The booking flow states plainly which of the two is happening: “We'll save your
card. Nothing is charged now.” or “A $20 deposit is charged now, and taken off your final bill.”

---

## 2. The workspace

### 2.1 Calendar as the home screen

**Observed.** Cal.com, Square Appointments, Acuity, Booksy Biz and Fresha all open the workspace on
a schedule. Booksy Biz and Square both default to *day* on small screens.

**Decision: adopt.** `/app/calendar` redirects to `?view=day` on viewports < 1024 px and
`?view=week` above. The staff column layout is the same component in both.

### 2.2 Drag-to-move with conflict semantics

**Observed.** Every calendar allows dragging an appointment. Products differ in what happens on
collision: some snap back, some silently allow (dangerous), some warn.

**Decision: adopt-and-change.** Dragging onto an occupied interval is **allowed to drop but not
committed**: the appointment renders in the target position with a conflict outline and an
inline bar offering “Move anyway (manager)”, “Find another time”, “Cancel”. A collision is never
silently prevented, because the real world sometimes requires an overlap (two staff, one client,
or a deliberate double). A non-manager sees “Move anyway” disabled with the reason.

### 2.3 Detail as a drawer, not a page

**Observed.** Products that navigate away from the calendar on tap lose the staff member's context
and cost a back-navigation per appointment.

**Decision: adopt.** Appointment detail is a right-side drawer on desktop, a bottom sheet on mobile,
routed as an intercepting route (`@drawer` slot) so it is still deep-linkable and back-dismissible.

### 2.4 Client record as a tab strip, not a page stack

**Observed.** Square and Fresha client profiles use tabs: Details / History / Notes / Files /
Payments. Each tab is a deep link.

**Decision: adopt.** Tabs are URL segments (`/app/clients/[id]/history`), so the front desk can keep
one client's history open in a second tab while working the calendar.

### 2.5 Setup wizards

**Observed.** Square and Acuity both use a checklist-style onboarding (locations → services →
team → hours → payments) that persists as a progress rail until complete.

**Decision: adopt-and-change.** A five-step setup with a persistent rail, where each step shows the
**consequence** of the choice (“Your booking page will show 6 services in this order”). The rail is
dismissible but reappears in Settings until every step is complete. Target: first bookable state in
≤ 10 minutes.

---

## 3. Information architecture

**Observed nav structures.**

| Product | Primary nav (desktop) | Notes |
|---|---|---|
| Cal.com (`/app`) | Event types · Bookings · Availability · Teams · Workflows · Insights | Verbose labels; 7 items |
| Square Appointments | Calendar · Customers · Payments · Items & services · Staff · Reports · Settings | 7 items; grouped under “more” on mobile |
| Acuity | Appointments · Calendar · Clients · Products · Content · Reports | Dated grouping |
| Booksy Biz | Calendar · Book · Clients · Business | 4 items; mobile-first |
| Fresha | Calendar · Sales · Clients · Team · Marketing · Reports | 6 items |

**Decision.** Six primary destinations, chosen so that nothing a practitioner does daily is behind a
menu:

| Position | Label | Route |
|---|---|---|
| 1 | Calendar | `/app/calendar` |
| 2 | Sales | `/app/sales` |
| 3 | Clients | `/app/clients` |
| 4 | Services | `/app/services` |
| 5 | Team | `/app/team` |
| 6 | Insights | `/app/insights` |

Everything else (settings, availability, payments, forms, webhooks, API keys, billing) lives in a
Settings destination reachable from the account menu at the bottom of the sidebar. Six + Settings
mirrors Booksy Biz's four-item clarity while leaving room for the five core surfaces. Front-desk
roles see Calendar, Sales, Clients only; practitioners see Calendar, Clients, Services; the nav is
role-filtered from one table (`03-design/08-screen-inventory.md` §3).

---

## 4. Booking-page visual language (what the references converge on)

| Element | Reference behaviour | Bookwise rule |
|---|---|---|
| Business header | Logo, name, rating, address, hours, phone | Logo, name, rating + count, address, “open now” chip. No hero image above the fold on mobile — it pushes the first service below 660 px |
| Service list | Cards with name, duration, price; photo optional | Rows, not cards: name / duration · price, with the price right-aligned and tabular. A photo slot exists but is never required |
| Date strip | 7–14 pills, horizontal scroll | 14 days, scroll-snapped, selected pill inverts, availability dot |
| Slots | Grid or chips | Chips in a 3-column grid, ≥ 44 px tall, disabled chips hidden (not greyed) unless the tenant enables “show booked” |
| Sticky summary | Square and Fresha show a running total | A bottom bar that appears from step 3 onwards with the chosen service, time, price, and the primary action |
| Progress | Cal.com: none (single page). Fresha: none. Square: step dots | Four dots labelled at the top of the flow, tappable backwards only |
| Confirmation | Large check, appointment card, add-to-calendar | Check + a single card (date, time + zone, staff, address, price, policy) + “Add to calendar” + “Email me” + “Manage booking” |

---

## 5. Patterns we reject, and why

| Rejected pattern | Seen in | Why rejected |
|---|---|---|
| Requiring an account before booking | Several salon apps | Costs conversions; the email verification link is sufficient |
| Inline intake forms before confirmation | Clinical booking flows | Highest-friction step in the funnel; move it after confirmation |
| Modal that blocks the calendar | Older scheduling tools | Front desk is on the phone; the modal must be a non-blocking drawer or a sheet with the calendar still visible behind |
| Month grid as the workspace default | Some desktop-first tools | Wrong unit of planning for a practitioner; day/week first, month as a lens |
| Infinite scroll on long lists | Some client lists | Pagination with saved filters is faster to return to and cheaper to cache |
| Colour-only status | Widespread | Fails WCAG 1.4.1; every status carries a label and, where it matters, an icon |
| Confirmation by toast only | Common | A booking is a commitment; it gets a page, an email, and a calendar link |
| Auto-carousel / autoplay media on the booking page | Marketplace listings | Costs LCP and is hostile to reduced-motion users |
| “Cancel” as a red filled button next to the primary action | Several | Destructive actions are outline/text with a confirm step stating the consequence |
| Free-text time entry | Some admin tools | Untestable against time zones; use a picker |

---

## 6. Micro-copy rules derived from the references

These are patterns, not taste. Each is normative once adopted.

1. **State the consequence, not the mechanism.** “This moves the appointment to 3:15 pm and texts
   Marco” beats “Update start_at”.
2. **Money is never ambiguous.** Amounts show currency symbol, minor-unit precision only when
   non-zero, and the words “now” or “at the visit” next to the amount.
3. **Times always carry their zone when they could be misread**, once, near the first time shown —
   not repeated on every row.
4. **Empty states are instructions.** They name the next action and link it.
5. **Errors name the fix.** “That slot was just taken — here are the three closest times” not
   “Conflict (409)”.
6. **Destructive confirmations state what survives.** “Cancel this appointment — the client is
   notified and the slot reopens. Nothing is charged.” or, when it is otherwise, “50% of $60 will
   be charged.”
7. **Never say “success” alone.** A confirmation names the thing that succeeded.

---

## 7. Density and touch

| Surface | Base row height | Control height | Body size | Notes |
|---|---|---|---|---|
| `/b/*` (customer) | 56 px | 44 px | 16 px | Generous; one primary action per screen |
| `/app` (workspace) desktop | 36 px | 32 px | 14 px | Dense; keyboard-operable |
| `/app` (workspace) mobile | 48 px | 44 px | 15 px | Never below 44 px targets, even at the cost of density |
| `/ops` (internal) | 32 px | 28 px | 13 px | Dense tables; mouse-primary |

The workspace must be usable at 380 px width. The booking page must be usable at 320 px width (iPhone
SE class). Both are tested at 200% text zoom (`08-quality/02-test-matrix.md`).
