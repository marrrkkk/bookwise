# Screen Inventory

**Status:** Normative · **Owner:** `03-design`

Every route in the product, with its purpose, layout, states, components and phase. A route that is not
here does not exist. Screens are built in phase order; a route's phase is the phase that must deliver it
in a shippable state.

**This file is the map. The numbers are in [`09-ui-screen-specs.md`](./09-ui-screen-specs.md)** — a screen's
layout, measurements, component tree and copy live there, and every screen is reproduced by
[`10-design-clone-protocol.md`](./10-design-clone-protocol.md). A route listed here without a section there is a
route that cannot be built consistently.

Notation: `◆` action · `●` text · `▲` icon · **S** = states that must all exist (loading, empty, error,
populated) — a screen without its non-populated states is not done.

---

## 1. Route table

### 1.1 Public and booking

| Route | Purpose | Layout | Key components | Phase |
|---|---|---|---|---|
| `/` | Marketing landing; explains the product, links to sign-up and to a demo booking page | Marketing shell, single column, 720 px | — (static, no design-system dependency beyond tokens) | 13 |
| `/b/[slug]` | **The booking flow.** Steps 1–4 in one layout: service → staff → date/time → details | Booking shell (§4.1 of `04-spacing-layout-grid.md`) | 7.1–7.8 | 5 |
| `/b/[slug]` step params | `?step=1..4&service=&staff=&date=&time=` | — | — | 5 |
| `/b/[slug]/confirmation/[bookingRef]` | Proof of the booking; the most important page | Booking shell, no summary bar | 7.7 | 5 |
| `/b/[slug]/manage/[token]` | Client self-service: view, reschedule, cancel within policy | Booking shell | 7.7, 7.8, 4.1 (dialog), 4.2 (sheet) | 8 |
| `/b/[slug]/policy` | The cancellation policy in full, linkable from emails | Booking shell, prose | Policy Notice expanded | 5 |
| `/b/[slug]/reviews` | All public reviews with pagination | Booking shell | 3.6, 6.2 | 12 |
| `/b/[slug]/team` | Staff list with bios, linkable per staff | Booking shell | 3.1, 3.5 | 5 |
| `/b/[slug]/team/[staffId]` | One staff member's services and booking link | Booking shell | 7.2 | 5 |
| `/embed/[slug]` | The same flow without the shell chrome, for the widget | Embed layout (no header, no summary bar; inline summary) | 7.1–7.8 | 8 |
| `/me` | Client area home: next appointment, past appointments | Client shell | 3.5, 7.7 | 8 |
| `/me/appointments/[id]` | One appointment, with manage actions | Client shell | 7.7, 7.8 | 8 |
| `/me/account` | Name, email, phone, marketing consent, delete my data | Client shell | 2.11, 2.1, 12.4 | 8 |
| `/login` | Staff sign-in (email + password, Google) | Auth shell (centred card, 400 px) | 2.1, 1.1, 4.10 | 1 |
| `/signup` | Tenant sign-up → onboarding | Auth shell | 2.1, 1.1 | 1 |
| `/forgot-password`, `/reset-password` | Recovery | Auth shell | 2.1 | 1 |
| `/verify-email` | Verification landing | Auth shell | 4.10 | 1 |
| `/auth/callback` | OAuth / magic-link handler (no UI) | — | — | 1 |
| `/invite/[token]` | Invitation acceptance (sign-up → member) | Auth shell (centred card, 400 px) | 2.1, 1.1, 4.10 | 1 |

### 1.2 Workspace — core

| Route | Purpose | Layout | Key components | Phase |
|---|---|---|---|---|
| `/app` | Redirect to `/app/calendar` (or to onboarding if setup incomplete) | — | — | 3 |
| `/app/onboarding` | 5-step setup with a persistent rail | Settings shell, no sidebar nav until complete | 12.1, 2.11, 2.9, 7.3, 8.4 | 3 |
| `/app/calendar` | **The home screen.** Day/week/month/agenda | Workspace shell, full height, no page scroll | 8.1–8.6 | 6 |
| `/app/calendar?view=day\|week\|month\|agenda&date=&staff=` | View state, shareable | — | — | 6 |
| `/app/booking/new` | Admin booking: any client, any time, override conflicts | Two-column form, 720 px | 2.11, 2.4, 2.7, 7.3, 7.8 | 7 |
| `/app/appointments/[id]` | Full appointment page (deep link, and the drawer's non-JS fallback) | Detail page with tabs (Overview, Client, Notes, Payments, History) | 3.3, 10.2, 4.1 | 6 |
| `/app/sales` | Visits list: date range, filters, totals, export | List shell, 1200 px | 6.1, 6.2, 6.3, 3.2 | 9 |
| `/app/sales/[id]` | **Checkout / visit detail** | Two-column checkout | 9.1–9.4 | 9 |
| `/app/sales/new?appointment=` | Open a visit for an appointment | Same as above | 9.1 | 9 |
| `/app/clients` | Client list with search, filters, saved views | List shell | 6.1, 6.3, 3.1 | 7 |
| `/app/clients/[id]` | Client record, tabs | Detail with tab strip | 10.1, 10.2, 5.1 | 7 |
| `/app/clients/[id]/history` \| `/notes` \| `/forms` \| `/payments` \| `/files` | Tabs, URL-segmented | — | — | 7 |
| `/app/clients/merge` | Dedupe review and merge | Comparison view, two columns | 3.5, 4.1 | 7 |
| `/app/services` | Service list, grouped by category, drag to reorder | List shell | 6.1 (drag rows), 3.2 | 4 |
| `/app/services/[id]` | Service editor: basics, pricing, duration/buffers, rules, staff, resources, forms, deposit | Settings form, 720 px, sticky save bar | 2.11, 2.9, 2.8, 2.5, 2.4 | 4 |
| `/app/services/categories` | Categories CRUD + order | Compact list | 3.6 | 4 |
| `/app/services/addons` | Add-ons CRUD | Compact list | 3.6 | 4 |
| `/app/team` | Staff list: role, services, next availability, utilisation | List shell | 6.1, 3.1, 3.2 | 3 |
| `/app/team/[id]` | Member profile, role, services, colour, working hours link | Settings form | 2.11, 3.1 | 3 |
| `/app/team/invite` | Invite by email with role selection | Dialog | 2.1, 2.3 | 3 |
| `/app/availability` | Availability editor for a chosen staff member | Full-height editor | 8.4, 8.5 | 6 |
| `/app/availability/[staffId]` | Same, deep-linked | — | 8.4 | 6 |
| `/app/insights` | Reports home: KPI row + charts + date range | Report shell, 1200 px | 11.1–11.3 | 10 |
| `/app/insights/[report]` | A specific report (`occupancy`, `revenue`, `funnel`, `retention`, `staff`) | Report shell | 11.2, 11.3, 6.1 | 10 |

### 1.3 Workspace — settings

All under `/app/settings`, with a nested nav.

| Route | Purpose | Phase |
|---|---|---|
| `/app/settings/business` | Name, slug, logo, brand colour, display font, timezone, currency, locale | 3 |
| `/app/settings/locations` | Locations list; add/edit hours, address, phone, timezone | 3 |
| `/app/settings/booking` | Booking page settings: visibility, slot granularity, notice windows, "any staff", show-unavailable | 4 |
| `/app/settings/policies` | Cancellation policies, versioned; change preview | 8 |
| `/app/settings/payments` | Stripe Connect onboarding, currency, deposits default, payout schedule | 9 |
| `/app/settings/packages` | Packages and memberships CRUD | 11 |
| `/app/settings/gift-cards` | Issue and track gift cards | 11 |
| `/app/settings/discounts` | Discount codes | 9 |
| `/app/settings/taxes` | Tax rates and defaults | 9 |
| `/app/settings/forms` | Intake forms list, builder, preview | 7 |
| `/app/settings/notifications` | Templates per event/channel, reminder schedule, quiet hours, test send | 8 |
| `/app/settings/integrations` | Google/Microsoft calendar connections per staff | 8 |
| `/app/settings/developers/api-keys` | API keys: create, scopes, revoke, last used | 12 |
| `/app/settings/developers/webhooks` | Endpoint CRUD, delivery log, replay | 12 |
| `/app/settings/team/roles` | Role explanations, per-member overrides (v1: read-only matrix) | 3 |
| `/app/settings/account` | Personal profile, password, 2FA, theme, density, time zone, sign out others | 3 |
| `/app/settings/danger` | Delete tenant, export all data | 12 |
| `/app/settings/billing` | Bookwise subscription | 13 |

### 1.4 Internal

| Route | Purpose | Phase |
|---|---|---|
| `/ops/login` | Operator sign-in, separate cookie scope | 12 |
| `/ops/tenants` | Search tenants, plan, usage, health | 12 |
| `/ops/tenants/[id]` | Tenant detail, feature flags, impersonate | 12 |
| `/ops/jobs` | Job queue: state, attempts, retry, cancel | 12 |
| `/ops/deliveries` | Notification and webhook delivery log | 12 |
| `/ops/audit` | Audit log search | 12 |

---

## 2. States every data screen must implement

A screen is not done until all of these exist, are reachable, and are in Storybook or an E2E fixture:

| State | Requirement |
|---|---|
| **Loading (first)** | Route-level skeleton matching the final layout |
| **Loading (refresh)** | Previous content at 60% opacity + a 2 px indeterminate bar |
| **Empty (no data at all)** | The first-use empty state with a create action |
| **Empty (filtered to nothing)** | Names the filter and offers `Clear filters` |
| **Empty (no permission)** | Explains the role requirement, does not pretend there is no data |
| **Error (transient)** | Inline alert + retry |
| **Error (fatal)** | Error boundary with a reference id |
| **Populated (typical)** | 1–3 items, and 50 items with pagination |
| **Populated (extreme)** | A 60-character client name, a service name with an emoji, a 12-hour appointment, an appointment crossing midnight |
| **Narrow** | 320 px (booking) / 380 px (workspace) |
| **Zoomed** | 200% text |
| **Reduced motion** | `prefers-reduced-motion` |
| **Dark** | Where the surface supports it |
| **Forced colours** | Windows High Contrast |

The extreme-content rows are part of the test matrix (`08-quality/02-test-matrix.md` §2) because
truncation and overflow are where layout breaks.

---

## 3. Navigation

### 3.1 Workspace destinations, by role

Legend: `●` full · `◐` read-only · `○` hidden.

| Destination | owner | manager | staff | front_desk | readonly |
|---|---|---|---|---|---|
| Calendar | ● | ● | ● (own column emphasised) | ● | ◐ |
| Sales | ● | ● | ● (own visits) | ● | ◐ |
| Clients | ● | ● | ● | ● | ◐ |
| Services | ● | ● | ◐ | ◐ | ◐ |
| Team | ● | ● | ○ | ○ | ◐ |
| Insights | ● | ● | ○ | ○ | ◐ |
| Settings | ● | ● (except billing, danger, payment account) | own account only | own account only | own account only |

Rules:

1. The nav is filtered from **one** table in code, imported by both the sidebar and the route guards. A
   route the nav hides is also guarded server-side — hiding is presentation, the guard is security.
2. A role that can only read sees the same screens with the primary actions absent (not disabled), and a
   single inline notice at the top of the page: `You have read-only access.` — said once, not per control.
3. The bottom tab bar below `md` shows at most 5 destinations; the rest move into a `More` sheet.

### 3.2 Where things live (the findability contract)

| The user wants… | Where it is |
|---|---|
| Today's bookings | Calendar (default view) |
| Book someone in | `n` or `New appointment` in the calendar top bar |
| Somebody's phone number | Client record, or the calendar drawer, one tap |
| Take a payment | Calendar → appointment → `Checkout`, or Sales → visit |
| Change a price | Services → service → Pricing |
| Add a staff member | Team → Invite |
| Set someone's hours | Team → member → Working hours, or Availability |
| Change the cancellation rule | Settings → Policies |
| Turn on deposits | Settings → Payments, then per-service |
| See last month's revenue | Insights → Revenue |
| Stop a text message going out | Settings → Notifications → the template, or the client's opt-out |
| Get the API key | Settings → Developers → API keys |
| Export everything | Settings → Danger → Export |

The mapping is tested: a user-research task asks a new staff member to find each of these, and the
completion rate is a phase gate for Phase 6 and Phase 10.

---

## 4. The calendar screen, specified

This is the product's centre of gravity. It gets a full specification.

### 4.1 Layout

```
┌──────────┬──────────────────────────────────────────────────────────────────┐
│ sidebar  │ top bar 56                                                       │
│          │  ●"Calendar"   ◆Today ◆‹ ◆›  ◆Day|Week|Month|Agenda  ◆Filters ▲  ◆New appointment │
├──────────┼──────────────────────────────────────────────────────────────────┤
│          │ ◻ staff filter chips (avatars, one per staff; multi-select)      │ 40 px
│          ├──────────────────────────────────────────────────────────────────┤
│          │ ◻ date header row: "Tue 16 Dec" per column (week) or one span (day) │ 32 px
│          ├───────┬──────────────────────────────────────────────────────────┤
│          │ 9 am  │  Marco            │  Lena            │  Sam             │
│          │  ─────┼───────────────────┼──────────────────┼──────────────────│
│  sticky  │ 10 am │  ▢ Nadia Cruz     │                  │  ▢ walk-in       │
│  gutter  │       │    9:15–10:00     │                  │                  │
│  56 px   │ 11 am │                   │  ▢ Tom B.        │                  │
│          │       │  ─ ─ now 11:12 ───┼──────────────────┼──────────────────│
│          │ 12 pm │                   │                  │  ▩ class (6/8)   │
└──────────┴───────┴───────────────────┴──────────────────┴──────────────────┘
```

### 4.2 Behaviour contract

| Interaction | Behaviour |
|---|---|
| Click an empty area | Opens the walk-in/new-appointment composer pre-filled with that slot and staff |
| Drag an appointment | Preview outline + time tooltip; drop commits; conflict handled per `05-components.md` §8.1 rule 6 |
| Drag the bottom edge | Resize; snaps to `slot_granularity`; same conflict rules |
| Click an appointment | Opens the detail drawer (`@drawer` intercepting route) |
| Right-click / long-press | Context menu: Check in · Complete · No-show · Move to… · Cancel · Duplicate |
| Scroll | Vertical scrolls time within the column area; the gutter and date header stay sticky; horizontal scroll appears only in week view when > 3 staff |
| `⌘`+scroll or the density menu | Changes hour height between 40 and 80 px, persisted per member |
| Change date | Instant, no full page load; the calendar re-queries and keeps the scroll position at the same hour |
| Filters | Staff (multi), service (multi), status (multi), location (single). A filter that yields nothing shows the filtered-empty state with `Clear filters` |
| Now-line | Redrawn every 30 s by a single interval; hidden when not in range |
| Live updates | New bookings appear without a reload via a poll every 20 s on the day view and a realtime subscription where available; a newly-arrived item gets a 2 s highlight once, then never again |

### 4.3 What the day view must never do

- Never hide an appointment because a filter is applied without saying so (the filter bar is always
  visible and shows the active count).
- Never reorder staff columns between renders (the order is the member's saved order).
- Never silently merge two overlapping appointments into one visual block.
- Never lose scroll position when a drawer closes.

### 4.4 Appointment detail drawer

```
┌────────────────────────────────────────────────┐
│ ●Nadia Cruz            ●Confirmed   ▲close     │  header 56
│ Tue 16 Dec · 9:15–10:00 am · 45 min             │
├────────────────────────────────────────────────┤
│ ◆Check in   ◆Complete   ◆No-show   ▲more        │  action row 48
├────────────────────────────────────────────────┤
│ Service   Haircut                        $45   │
│ With      Marco Rossi                          │
│ Client    ●nadia@example.com ●+63 917 …       │
│ Notes     ◻ internal note (editable inline)     │
│ Paid      $20 deposit · $25 due               │
├────────────────────────────────────────────────┤
│ ◆Checkout    ◆Reschedule    ◆Cancel            │
│ History   created 3 Dec by Nadia via booking   │
└────────────────────────────────────────────────┘
```

Rules: the drawer is 480 px at `≥ lg`, 640 px at `≥ xl`, and a full-height sheet below `lg`; every field
is inline-editable except money; the action row only shows actions that are valid *now* for the status
(see `07-workflows/08-state-machines.md`), so there is never a greyed-out "Complete" on a cancelled
appointment.

---

## 5. Checkout screen, specified

```
┌──────────────────────────────────────────────────────────────────────┐
│ ●Checkout · Nadia Cruz                          ●Tue 16 Dec 9:15 am  │
├──────────────────────────────────────┬───────────────────────────────┤
│ ◻ Lines                              │ ◻ Payment                     │
│   Haircut                     $45.00 │   Amount due    $25.00        │
│   Scalp massage +15m         $15.00  │   (deposit $20.00 applied)    │
│   ◆Add a service  ◆Add a product     │                               │
│                                      │   ◆Card (saved •••• 4242)      │
│ ◻ Discount      ◆Add code  −$0.00   │   ○Cash                       │
│ ◻ Tip           0 ·10% ·15% ·20% ◻  │   ○Other ▾                    │
│ ◻ Tax 8%                    $4.80    │                               │
│ ─────────────────────────────────    │   ◆Complete payment $25.00    │
│ Total                      $64.80    │   ◆Save without payment       │
└──────────────────────────────────────┴───────────────────────────────┘
```

Rules: totals recompute on every keystroke, without a server round trip; the payment button's label
carries the amount; `Save without payment` is a real, equally available path (a cash business must be
able to close a visit without a processor); a deposit already taken appears as a line, never as a silent
subtraction.

---

## 6. Screen count and phase distribution

| Phase | New routes | Notes |
|---|---|---|
| 1 | 6 | Auth (incl. `/invite/[token]`) |
| 2 | 0 | Design system in Storybook only |
| 3 | 12 | Shell, onboarding, team, business settings |
| 4 | 5 | Services, categories, add-ons, booking settings |
| 5 | 8 | Booking flow, confirmation, policy, team |
| 6 | 6 | Calendar, availability, appointment page |
| 7 | 8 | Clients, forms, admin booking, walk-in |
| 8 | 8 | Policies, notifications, integrations, manage, `/me`, embed |
| 9 | 6 | Sales, checkout, payments settings, taxes, discounts |
| 10 | 2 | Insights |
| 11 | 4 | Packages, memberships, gift cards |
| 12 | 8 | Reviews, waitlist, API keys, webhooks, ops |
| 13 | 3 | Marketing, billing, accessibility statement |

Total ≈ 75 routes. Each route carries 4–14 required states from §2, which is why the state matrix, not
the route count, is the real measure of the work.
