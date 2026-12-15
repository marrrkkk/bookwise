# Owner Setup and Administration

**Status:** Normative · **Owner:** `07-workflows` · **Screens:** `/app/onboarding`, `/app/settings/*`

The measure of this workflow: **a new business is bookable, unassisted, in ten minutes.** That is a product
metric (`01-product/product-definition.md` §8.2) and therefore a specification, not an aspiration.

---

## 1. Onboarding: five steps, ten minutes

### 1.1 The rail

A persistent rail on the left (a top progress strip on mobile) listing five steps. Each step names its
**consequence**, not its fields, because the consequence is what the owner cares about.

```
① Your business      ✓   Acme Barbers · acme.bookwise.app
② Where you work     ✓   12 High St, Mon–Sat 9–6
③ What you offer     →   Add your first service
④ Who works          ·   You, so far
⑤ Get paid           ·   Optional
```

The rail is dismissible but returns on every `/app` visit until all five steps are complete. Steps 4 and 5
can be skipped with a stated consequence: "You can book clients either way; taking deposits needs step 5."

### 1.2 Step 1 — Your business

| Field | Required | Default | Note |
|---|---|---|---|
| Business name | ✓ | — | Becomes the booking page title; editable later |
| Booking link | ✓ | derived from the name | `bookwise.app/b/{slug}`, editable until the first booking, then locked (with an explanation: "Changing this would break links your clients already have") |
| Time zone | ✓ | from the browser, confirmed | Immutable after the first appointment — and the UI says so before saving |
| Currency | ✓ | from the browser's locale | Immutable after the first payment |
| Country | ✓ | from the time zone | Drives the phone picker, the address format, and the tax guidance |
| Logo | — | none | Upload, 1:1, re-encoded |

The two immutability warnings appear as inline helper text **before** the field is filled, not as an error
after saving. An owner must never be surprised by a value they cannot change.

### 1.3 Step 2 — Where you work

| Field | Required | Note |
|---|---|---|
| Address | ✓ | Search with a map pin; free text fallback |
| Phone | ✓ | Shown on the booking page for the "closed / no slots" fallback |
| Opening hours | ✓ | A 7-row editor with a "same every day" shortcut and a "copy Monday" action |

If the address search fails or is unavailable, the free-text path is always visible. A business in a market
without good address data must not be blocked.

### 1.4 Step 3 — What you offer

```
Add your first service        [or]  Start from a template ▾
```

| Path | Behaviour |
|---|---|
| **Template** | Six templates by segment (barber, salon, nails, massage, clinic, class). Each pre-fills 3–6 services with sensible durations, prices in the tenant's currency, and buffers |
| **Manual** | One form: name, duration, price, buffer after, and "show on my booking page" |

The template path exists because the empty form is where onboarding dies. It creates real, editable rows —
not a wizard that must be completed — so the owner can accept all of them and be bookable immediately.

After the first service: `You can take bookings now.` with a link to the booking page in a new tab. **This
is the ten-minute mark**, and the product says so explicitly.

### 1.5 Step 4 — Who works

Skippable. The owner is already a staff member with the location's hours. This step is for adding others:
email, role, and which services.

An invited staff member gets an email; no account is created until they accept. Invitations expire in 7 days
and can be resent.

### 1.6 Step 5 — Get paid

Skippable with a stated consequence. Three choices:

| Choice | What it enables |
|---|---|
| **In person only** | Checkout records cash/terminal payments; no online charges |
| **Card on file + deposits** | Stripe Connect onboarding |
| **Later** | Nothing; the settings page keeps a persistent hint |

### 1.7 What onboarding must never do

| Forbidden | Why |
|---|---|
| Ask for a credit card to start | The trial is real; asking for a card at step 1 costs sign-ups |
| Require a service photo, a description, or social links | None of it is needed to be bookable |
| Require a second staff member | A solo operator is the most common case |
| Block on email verification | Verification is sent, but the workspace is usable immediately, because the business is empty and the risk is nil |
| Present a dashboard before the business can take a booking | The first screen is the calendar with an empty state that says what to do |
| Show a product tour | The rail is the tour |

---

## 2. Settings surfaces

Every settings page follows the same rules:

1. **Consequence on save.** A change that affects existing data shows a preview (§2.6).
2. **Save is explicit**, with a sticky bar that appears only when the form is dirty: `Unsaved changes`
   plus `Save` and `Discard`.
3. **Inline validation**, on blur.
4. **A success signal that names the change**: "Booking hours updated. Your page now shows 6 days a week."
5. **Read-only for a `readonly` role**, with one notice at the top of the page, not a disabled control per
   field.

### 2.1 Business

Name, logo, cover, brand colour, display font, phone, email, website, about. The brand colour picker shows
the resulting booking-page accent with a live contrast check; an unreadable colour is refused with the reason
("White text on this colour is 2.1:1 — choose a darker shade").

### 2.2 Locations

A list; each with address, hours, time zone, phone, and the staff assigned. Deleting a location is blocked
while it has future appointments, and the block names the count.

### 2.3 Booking page settings

| Setting | Default | Consequence shown |
|---|---|---|
| Visibility (`public` / `link only` / `hidden`) | `public` | "Your page won't appear in search engines" for link-only |
| "Any available" staff option | on | — |
| Show booked slots as unavailable | off | "Clients see which times are taken" |
| Slot granularity | 15 min | "Your page will offer 32 times a day instead of 16" |
| Minimum notice | 2 h | "Clients can't book within 2 hours" |
| Maximum advance | 120 days | — |
| Guest booking allowed | on | Turning it off requires an account, which most of the reference products do and we recommend against; the warning says so |
| Hold duration | 10 min | — |

### 2.4 Policies

Versioned (§`04-architecture/06-payments.md` §7.1). The page shows:

```
Current policy · v4 · since 3 Dec 2026
  Free cancellation until 24 hours before.
  Late cancellation: 50% of the service.
  No-show: 100% of the service.
  Up to 2 free reschedules.
  [Edit → creates v5]
```

Editing opens a form that includes a **preview**: "This will apply to new bookings only. 34 existing
appointments keep v4." The policy's rendered terms text is shown exactly as the client will see it, and the
hash that will be stored is displayed in a muted line for auditability.

**A policy is never editable in place.** The word "Edit" always means "create the next version", and the UI
says so.

### 2.5 Payments

```
●Payments
  Status: Connected · payouts enabled · Visa/Mastercard
  Currency: PHP
  [Open Stripe dashboard ↗]  [Refresh status]

●Defaults
  ☑ Require a card to hold appointments of 30 minutes or more
  ☐ Charge the no-show fee automatically
  ☑ Require checkout before completing an appointment
```

If onboarding is incomplete, the page names **exactly** what Stripe is waiting for, from
`account.updated.requirements` — not "action required".

### 2.6 The consequence-preview pattern

Every settings save that touches existing data goes through the same three-part sheet:

```
┌──────────────────────────────────────────────────────┐
│ Save these changes?                                  │
├──────────────────────────────────────────────────────┤
│ Before → After                                       │
│ 6 days a week → 5 days a week (Sunday closed)        │
│ 32 slots/week → 28 slots/week                        │
│                                                      │
│ ⚠ 2 future appointments fall outside the new hours.  │
│   Nadia Cruz · Sun 21 Dec, 10:00 am        [Keep]    │
│   Tom B.    · Sun 21 Dec, 2:00 pm          [Move]    │
│                                                      │
│ [Cancel]                              [Save anyway]  │
└──────────────────────────────────────────────────────┘
```

`Keep` creates an `is_override` appointment (it stays, flagged); `Move` opens the reschedule for that one.
`Save anyway` is enabled only once every affected item has a decision.

This one pattern is used by: hours, service duration/price, location hours, staff deactivation, policy
change, and service archival. It is the product's answer to "why did my calendar change?"

### 2.7 Notifications

A matrix: rows are events, columns are Email and SMS. Each cell toggles and opens the template.

```
                    Email            SMS
Booking confirmed   ● on   [edit]    ○ off  [edit]  +$0.04/msg
Reminder            ● on   24h ▾     ● on   2h ▾
Cancelled           ● on   [edit]    ● on   [edit]
…
Quiet hours  ☑ 9 pm – 8 am (SMS only)
[Send a test to myself]
```

The SMS column is off by default, and enabling it shows the estimated monthly cost based on the tenant's
booking volume: "About 240 messages a month — roughly $9.60." A surprise bill is a lost customer.

### 2.8 Team

A list with role, services, next availability, and utilisation. Changing a role explains what changes:

```
Make Lena a manager?
Managers can see all appointments, all clients and revenue,
and change settings. They can't access billing or delete the business.
```

Deactivating a member is blocked while they have future appointments, with the list and a bulk
`Reassign to…` action.

### 2.9 Developers

API keys (created with a visible-once secret, scopes, last used) and webhooks (endpoints, events, the delivery
log, replay). Both pages state their consequence: "Any key you create can read and change your bookings."

### 2.10 Danger zone

Export everything, and delete the business. Deletion requires typing the business name, states the retention
window (30 days), and is followed by an email confirmation. The export is offered first and is queued, with
an email when it is ready.

---

## 3. Role management

| Change | Guard |
|---|---|
| Promote to manager | `team:role`; the UI explains the capability delta |
| Promote to owner | `team:role` **and** an existing owner; a confirmation that states irreversibility's scope ("Owners can delete the business") |
| Demote the last owner | Refused by the DB trigger and by the UI, with the same reason |
| Deactivate self | Allowed; the session ends; if the user is the last owner, refused |
| Change own role | Refused (an owner cannot demote themselves without another owner) |

---

## 4. Data lifecycle operations

| Operation | Path | Behaviour |
|---|---|---|
| Export all tenant data | Settings → Danger → `Export everything` | Queued; JSON + CSV per table; emailed link valid 1 hour; audited |
| Export one client | Client → `Export` | Immediate download of that client's appointments, visits, forms, payments |
| Anonymise a client | Client → `Delete` | Contact fields nulled, notes removed, financial rows kept with a surrogate; audited |
| Delete the business | Settings → Danger | Typed confirmation, 30-day window, all members notified, then a hard delete with cascades |
| Restore a booking reference | — | Not offered. A reference past retention is gone; the customer must rebook |

---

## 5. First-week support design

The product must answer the five questions a new owner asks, without a support ticket:

| Question | Where it is answered in the product |
|---|---|
| "Why isn't my booking page showing?" | The calendar's empty state links to it, and Booking settings states the visibility |
| "Why can't I take deposits?" | Settings → Payments names what Stripe needs |
| "Why is a time greyed out?" | `/app/availability` → the preview's `blocking` reasons, and the calendar's "why?" on a slot |
| "Did the text go out?" | Settings → Notifications → Deliveries, with the status |
| "How much did I make?" | Insights → the summary, and the closing review |

Each of these is a screen, not a help article. A help centre is still built (Phase 13), but it is the second
line of defence.

---

## 6. Test cases

| # | Case | Expected |
|---|---|---|
| S1 | Onboarding from zero with a template | Bookable in ≤ 10 min; the booking page works first try |
| S2 | Onboarding skipping steps 4 and 5 | Bookable; the consequences stated; the rail persists |
| S3 | Business name with an emoji | Slug is derived safely; the display name keeps the emoji |
| S4 | Change the time zone after the first appointment | Refused with the reason |
| S5 | Change the slug after the first booking | Refused with the reason |
| S6 | Brand colour with poor contrast | Refused with the measured ratio |
| S7 | Shorten all services' durations with 5 bookings affected | The consequence sheet lists all 5; saving requires a decision each |
| S8 | Policy edit with 34 existing appointments | The preview states "new bookings only"; the existing ones still render v4 |
| S9 | Deactivate a member with future appointments | Blocked; reassignment offered; after reassignment, deactivates |
| S10 | Promote to owner | Two confirmations; the capability delta stated; the last owner cannot be demoted |
| S11 | Enable SMS | The cost estimate appears before the toggle is confirmed |
| S12 | Delete the business | Typed confirmation; the export is offered; the 30-day window stated |
| S13 | Invite a staff member who never accepts | The invitation expires in 7 days; resend works |
| S14 | Enable read-only for an accountant | The nav collapses; one notice at the top; no disabled controls |
| S15 | Location delete with future appointments | Refused with the count |
