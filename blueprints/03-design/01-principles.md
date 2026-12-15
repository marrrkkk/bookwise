# Design Principles

**Status:** Normative · **Owner:** `03-design`

Five principles. Every screen, component and copy change is judged against these. When two
principles conflict, the lower number wins. A reviewer who cannot name which principle a design
change serves should reject it.

---

## 1. The time is the truth

A booking product's only real claim is: *the time you were shown is the time that exists, and it is
yours.* Every design decision protects that claim.

**In practice**

- A slot shown is a slot that can be committed. Never show an optimistic slot, never show a slot
  before the availability query has confirmed it, never let the UI guess.
- When two people reach the same slot, exactly one succeeds and the other is **told in the language
  of the product, not of HTTP**, and is offered the nearest real alternatives with their details
  retained.
- Availability, occupancy and conflict are rendered as facts with the same visual weight as the
  appointment itself. A conflict is not a red flash; it is an inline, persistent statement.
- Nothing in the product may *silently* move, shorten, or overlap time. If the system must change a
  time (a policy, an approval, a sync), it says so, to both sides.

**Consequence for craft:** no optimistic calendar mutations, no client-computed availability, no
time arithmetic outside the scheduling module.

---

## 2. The customer's next action is always obvious; the staff member's never has to be

Two audiences with opposite needs, served by one system.

**For the customer (`/b/*`, `/me`)**

- One primary action visible at all times; everything else is secondary.
- Exactly one decision per step. Four steps, never five.
- Every screen ends in a forward action or an honest reason there isn't one.
- No dead ends, no empty states without a next step, no errors without a fix.

**For the staff member (`/app`)**

- Density over decor. A practitioner should see a whole morning without scrolling.
- The most repeated action is one tap and lives where the thumb rests.
- Every list is filterable, sortable and keyboard-navigable; nothing requires a mouse.
- Information is complete at a glance: status, client, service, staff, time, money — no drill-down to
  find out whether someone paid.

**Consequence for craft:** the two surfaces share tokens, components and vocabulary, but never a
layout. The booking page has 3 elements of chrome; the workspace has a sidebar, a top bar and a
content region.

---

## 3. Consistency is enforced by the system, not by review

A design system that is followed by discipline is already broken. Ours is followed because
the alternative does not exist.

**In practice**

- Colour comes from **semantic** tokens only. `bg-surface`, not `bg-neutral-2`. A literal colour value
  in a component file is a defect, except inside `styles/tokens.css`.
- Spacing, radius, shadow, font size, weight and line height come from the token scale. Arbitrary
  values (`p-[13px]`, `text-[15px]`) are a defect.
- Every repeated pattern is a component in `components/ui/*` with a documented variant set. A
  hand-rolled one-off that resembles an existing component is a defect.
- Component variants are closed sets. Adding a variant edits `05-components.md` first.
- Dark mode is not a second design; it is a second resolution of the same tokens.

**Consequence for craft:** lint rules ban arbitrary values and literal colours
(`09-delivery/02-environments-ci-deployment.md` §4). The build fails before a reviewer has to notice.

---

## 4. Show the consequence before asking for the commitment

Every destructive, expensive or time-changing action states its outcome in plain language at the
moment of decision. This is the principle that most differentiates Bookwise from the reference
products, several of which hide policy consequences until after the fact.

**In practice**

- Cancelling shows whether money is charged, who is notified, and what happens to the slot —
  *before* the confirm button is enabled.
- Rescheduling shows the exact new time **and the exact policy outcome** (free, or “1 reschedule left”,
  or “this will be treated as a late cancellation”) before it is submitted.
- Changing a price, an availability rule, or a cancellation policy shows how many existing bookings
  are affected, by count and by list, before it saves.
- Checkout shows the total, including tax and tip, before the card is touched.
- Payment at booking states which of the two things is happening: *charged now* or *card saved,
  nothing charged*.

**Consequence for craft:** mutations that affect existing records are two-step, with a preview query
behind the confirmation. This is a backend requirement as much as a UI one.

---

## 5. Quiet by default, loud only when the user's attention is earned

Bookwise is a tool that appears in someone's day dozens of times. It has no right to decorate,
animate for delight, or interrupt.

**In practice**

- Colour is information. The product uses one accent for state, and a closed functional set
  (success, warning, danger, info) for outcomes. There are no decorative colours.
- Motion exists to explain a change of state, never to celebrate one. 120–200 ms, ease-out, opacity
  and small transforms only. `prefers-reduced-motion` removes transforms and keeps opacity.
- Notifications are earned: a booking, a cancellation, a failed payment, a policy exception. Not a
  “you haven't logged in today” banner.
- Empty space is used to separate groups, not to make a page feel premium. On the workspace, space
  is spent on legibility, not on margins.
- No illustrations in the operational surface; an empty state is a sentence and a button.

**Consequence for craft:** the design tokens carry no decorative gradients, no glass effects and no
elevation beyond three levels. Anything that cannot be justified as *state* or *grouping* is removed
in review.

---

## How the principles resolve conflicts

| Conflict | Resolution | Example |
|---|---|---|
| Density (2) vs quiet (5) | Density wins in `/app`; quiet wins in `/b` | The calendar packs rows; the booking page breathes |
| Consistency (3) vs consequence (4) | Consequence wins; the exception is a new documented variant | A “policy preview” panel that exists nowhere else, added to the system |
| Truth (1) vs quiet (5) | Truth wins, including when the truth is loud | A conflict is an inline persistent warning, not a subtle tint |
| Obvious action (2) vs quiet (5) | Obvious action wins | The booking page's sticky summary bar stays visible |

---

## The one-question test

For any proposed screen, answer in one sentence: **what can the user do next, and what will happen
if they do it?** If the answer needs more than one sentence, the screen is not finished.
