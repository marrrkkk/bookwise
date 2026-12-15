# Interaction, Feedback and Motion

**Status:** Normative · **Owner:** `03-design`

---

## 1. Response budgets

Every interaction has a numeric budget. A budget miss is a defect, not a nitpick.

| Interaction | Perceived budget | Implementation obligation |
|---|---|---|
| Button press → visual change | **≤ 100 ms** | State change is local and synchronous; never await the network to show pressed |
| Toggle / checkbox / segmented switch | **≤ 50 ms** | Optimistic; reconcile on server response |
| Navigation to a route in the same section | **≤ 150 ms to a skeleton** | `loading.tsx` per segment; the shell does not re-render |
| Form submit → pending state | **≤ 100 ms** | `useTransition` pending, not `isLoading` on remote call |
| Form submit → result | **≤ 800 ms p95** for workspace mutations | Server action with a single round trip; no waterfalls |
| Availability query (booking page) | **≤ 400 ms p95** | Indexed query + 30 s edge cache keyed by tenant/staff/service/date |
| Booking commit | **≤ 900 ms p95** | One transaction; the confirmation renders from the transaction's own result, no re-fetch |
| Calendar drag commit | **≤ 700 ms p95** | Optimistic with an authoritative rollback |

If a budget cannot be met, the UI shows a skeleton or a determinate progress bar within 400 ms.
**Nothing waits silently for more than 400 ms.**

---

## 2. Loading states

| Situation | Pattern | Never |
|---|---|---|
| First page load of a route | Route-level skeleton matching the final layout | A centred spinner on a blank page |
| List refresh after a filter change | Keep the old list at 60% opacity + a 2 px indeterminate bar under the filter bar | Blanking the list |
| Availability fetch on date change | Keep the date strip; the slot area shows 8 skeleton chips of the correct size | A spinner where slots will be |
| Save a settings form | Button enters `loading`; the form stays editable elsewhere | A full-screen overlay |
| Payment processing | A determinate, honest state: `Confirming your payment…` with a `Cancel` that is disabled after the processor accepts | "Loading…" |
| Long-running operation (import, export, bulk SMS) | A job row in a jobs panel with progress, and a toast on completion | Blocking the page |

**Skeleton rules**: match the final content's box model exactly (same heights, same gaps), animate only
opacity (0.55 → 1, 1.4 s), and never exceed 3 s before switching to an error or an empty state with an
explanation.

---

## 3. Empty states

An empty state is a sentence and an action. It names **why** the list is empty and **what to do**.

```
┌───────────────────────────────┐
│            ▲ (24, text-tertiary)│
│      ● No appointments today   │  heading-card
│  ● Wednesdays are usually      │  body-sm text-secondary
│    closed. Your next opening   │
│    is Thursday at 9:00 am.     │
│      ◆ Open Thursday      ◆ Add │
└───────────────────────────────┘
```

Required forms:

| Context | Heading | Action |
|---|---|---|
| Calendar, no bookings | `No appointments today` | `Add appointment` + next-open link |
| Calendar, filtered to nothing | `No appointments match these filters` | `Clear filters` |
| Booking page, no slots that day | `Fully booked on Tuesday 16` | `Next available: Thursday 18` (a link, not a sentence) |
| Clients, no results | `No clients match “mar”` | `Clear search` / `Add new client` |
| Services, first use | `Add your first service` | `Add a service` |
| Reports, no data in range | `No visits in this period` | `Change the date range` |
| Waitlist, empty | `Nobody is waiting` | — (no action; this is good news, state it) |

An empty state never says "Oops", never says "Nothing to see here", and never uses an illustration
larger than 48 px.

---

## 4. Errors

### 4.1 Taxonomy and presentation

Every error is one of five, and each has a fixed presentation and copy shape.

| Class | Cause | Presentation | Copy shape |
|---|---|---|---|
| **Validation** | Field-level input problem | Inline under the field + error summary at the top of the form | `Enter a phone number we can reach you on` |
| **Conflict** | The world changed (slot taken, already cancelled) | Inline alert at the point of action + re-offered alternatives | `3:15 pm was just taken. Here are the closest times.` |
| **Permission** | Role or tenancy | Inline alert, action disabled with reason | `Only an owner can change the cancellation policy.` |
| **Transient** | Network, timeout, provider 5xx | Inline alert + `Try again` | `We couldn't reach the payment provider. Nothing was charged.` |
| **Unexpected** | Bug | Error boundary with a reference id | `Something broke. Reference 7f3a-… has been logged. We've been notified.` |

### 4.2 Rules

1. **Never a raw status code or a stack.** `409` is mapped to a Conflict with a human sentence
   (`06-api/01-conventions.md` §5).
2. **Every error names what survived.** For money: "Nothing was charged." For a booking: "No appointment
   was created." Silence on this point is forbidden.
3. **Every error names the next action**, or states that there is none and what to do instead.
4. **Errors are not toasts** when they require a decision. A toast is a notification of a completed
   thing; an error is a blocked thing.
5. **The error summary at the top of a long form** lists the failing fields as links that focus them,
   because on a phone the first invalid field may be off-screen.
6. **`role="alert"`** on inline errors that appear after an action; `aria-live="polite"` on status text
   that updates.

### 4.3 Error copy register

- Active voice, present tense: `That slot was just taken`, not `The slot could not be booked`.
- The user is not at fault: `We couldn't save that` not `You entered invalid data`.
- Specific: `End time must be after start time`.
- No exclamation marks. No "Oops". No humour when money or an appointment is at risk.

---

## 5. Confirmation and reversibility

| Action | Reversible? | Pattern |
|---|---|---|
| Move an appointment | Yes | Optimistic move + toast with `Undo` for 8 s |
| Cancel an appointment (free) | No (but rebookable) | Dialog stating consequence; after confirm, no undo |
| Cancel with a fee | No | Dialog stating the exact amount; confirm label names the amount |
| Complete a visit / take payment | No | Confirmation dialog if the total differs from the service price; otherwise direct, with a toast carrying `View receipt` |
| Delete a service | No | Archive instead; "Delete" only exists for never-used services, with typed confirmation |
| Deactivate a member | No | Blocked until future appointments are reassigned; a two-step review screen |
| Delete a client | No | Typed confirmation + export offered first |
| Change a policy | No (forward-only) | Preview of affected bookings + explicit "applies to new bookings only" statement |
| Discard unsaved changes | No | Dialog on navigation away, with `Keep editing` focused |

Undo is offered **only** where the server can genuinely reverse it. A fake undo is worse than none.

---

## 6. Keyboard

### 6.1 Global

| Keys | Action | Where |
|---|---|---|
| `⌘K` / `Ctrl+K` | Command palette | Everywhere in `/app`, `/ops` |
| `?` | Keyboard shortcut sheet | `/app`, `/ops` |
| `g` then `c` / `s` / `k` / `v` / `t` / `i` | Go to Calendar / Sales / Clients / Services / Team / Insights | `/app` |
| `n` | New (context-dependent: appointment, client, service) | `/app` list pages |
| `Esc` | Close the topmost layer (menu → dialog → drawer) | Everywhere |
| `/` | Focus search | `/app` list pages |

### 6.2 Calendar

| Key | Action |
|---|---|
| `←` `→` | Previous / next period (day, week, month) |
| `t` | Today |
| `1` `2` `3` `4` | Day / Week / Month / Agenda |
| `↑` `↓` | Previous / next appointment in the day |
| `Enter` | Open the selected appointment |
| `Space` | Check in the selected appointment (if actionable) |
| `n` | New appointment at the next free slot today |
| `Shift+←/→` | Move the selected appointment by `slot_granularity` |
| `Delete` | Cancel the selected appointment (with the consequence dialog) |

### 6.3 Form

| Key | Action |
|---|---|
| `Tab` / `Shift+Tab` | Next / previous control, in DOM order |
| `Enter` | Submit from any single-line input |
| `⌘Enter` | Submit from a textarea |
| `Esc` | Close a dialog, discarding after confirmation if dirty |

### 6.4 Rules

1. **Focus is always visible.** `:focus-visible` outline 2 px `border-focus`, 2 px offset, on every
   interactive element, including rows and calendar blocks.
2. **Focus is never trapped** except in a modal dialog, where it cycles within the dialog and returns to
   the invoking element on close.
3. **Skip link** as the first focusable element on every page: `Skip to content`.
4. **No keyboard trap in the calendar's drag interaction**: keyboard move is available through the
   `Shift+arrow` command, not through pointer emulation.
5. **No shortcut fires while typing** in an input, textarea, `contenteditable`, or while a modal is open
   unless the modal defines it.
6. **Shortcuts are documented in-app** (`?`), because an undocumented shortcut is a bug report.

---

## 7. Motion

### 7.1 Tokens

| Token | Value | Use |
|---|---|---|
| `duration-instant` | 80 ms | Pressed state, hover |
| `duration-fast` | 120 ms | Popover, tooltip, dropdown, toast in |
| `duration-base` | 160 ms | Drawer, sheet, dialog |
| `duration-slow` | 240 ms | Page-level content fade, accordion |
| `ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Enter transitions — decelerate into place |
| `ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | Move within the viewport (calendar drag settle) |
| `ease-linear` | `linear` | Progress bars, spinners only |

### 7.2 Rules

1. **Animate only `opacity` and `transform`.** Never `height`, `width`, `top`, `left`, `margin`, or
   `box-shadow`. Layout animation is done with `transform: scaleY()` on a wrapper or FLIP in the
   calendar, not by animating layout properties.
2. **Enter with `ease-out`, exit with `ease-out` and 60% of the enter duration.** Nobody waits for an
   exit.
3. **No bounce, no spring, no overshoot** in the workspace. The booking page may use one 240 ms
   `ease-out` opacity+translateY(8px) on step change, nothing more.
4. **`prefers-reduced-motion: reduce`** removes every transform and keeps opacity at ≤ 80 ms. Motion is
   never the carrier of meaning — a state change is also a colour/text change.
5. **No parallax, no scroll-jacking, no autoplaying video, no animated gradients.**
6. **The calendar's drag preview does not animate.** It tracks the pointer exactly; only the drop
   settles (120 ms `ease-in-out`).
7. **Skeletons shimmer at 1.4 s** and stop when the content arrives; no cross-fade longer than 120 ms.

---

## 8. Focus and scroll management

| Situation | Requirement |
|---|---|
| Route change | Scroll to top; focus the page's `h1` (`tabindex="-1"`) |
| Opening a drawer/sheet | Focus the first interactive element or the heading; remember the invoker |
| Closing a drawer/sheet | Return focus to the invoker; restore scroll position exactly |
| Submitting a form with errors | Focus the error summary; the summary's first link focuses the field |
| A modal confirm | Focus the least-destructive action (`Cancel`), not the destructive one |
| A successful mutation | Focus stays where the user acted; a live region announces the result |
| A calendar drag committed | The moved block receives focus so the user can act on it again |
| Infinite/virtual list appends | Focus is not moved; a live region announces `12 more loaded` |

---

## 9. Pointer, touch and drag

1. **Touch targets** ≥ 44 × 44 px on touch surfaces; the visual control may be smaller if the hit area is
   expanded with padding or a pseudo-element.
2. **No hover-only affordances on touch.** Every action reachable by hover is also reachable by tap
   (a visible overflow menu in the row, or long-press with a documented alternative).
3. **Drag has a keyboard equivalent** and a non-drag path (the appointment drawer's "Move to…").
4. **Scroll snapping** on the date strip only; never on the calendar.
5. **Pull-to-refresh** is disabled on the booking page (it fights the sticky summary bar) and enabled in
   the workspace's agenda view.
6. **No double-tap gestures.** No swipe-to-delete as the only path.
7. **The sticky summary bar never covers a form control**: the booking content has bottom padding equal
   to the bar height plus the safe area.

---

## 10. Copy and micro-interaction rules

| Rule | Example |
|---|---|
| Buttons are verbs that name the outcome | `Confirm booking`, `Take payment`, `Resend reminder` — not `Submit`, `OK`, `Continue` |
| The primary action's label repeats the decision in the dialog | Dialog titled `Cancel this appointment?`, confirm button `Cancel appointment`, cancel button `Keep it` |
| Numbers are never alone | `$45.00` not `45`; `3:15 pm` not `15:15` unless the viewer chose 24h; `45 min` not `45` |
| State changes are announced | `aria-live="polite"`: `Appointment moved to 3:15 pm` |
| Success names the object | `Appointment booked for Tue 16 Dec, 3:15 pm` — not `Success!` |
| Nothing says "please wait" | The skeleton or the progress bar is the waiting |
