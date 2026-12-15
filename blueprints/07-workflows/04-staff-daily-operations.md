# Staff Daily Operations

**Status:** Normative · **Owner:** `07-workflows` · **Screen:** `/app/calendar` (`03-design/08-screen-inventory.md` §4)

The screen a practitioner opens thirty times a day. Optimised for one hand and one thumb, at 9 a.m., with a
client already in the chair.

---

## 1. The first sixty seconds of a working day

```
07:55  Marco opens the app on his phone.
       → It opens on /app/calendar?view=day, today, his column emphasised, scrolled to 08:00.
       → Three things he did not act on overnight are visible:
           · a row highlighted as NEW (booked at 23:14)
           · a badge on the top bar: "2 need attention"
           · a chip on his own column: "Sync paused" (his Google connection needs reconnecting)
       → He taps the NEW row.

07:56  The drawer opens: Nadia Cruz, 9:15, Haircut, 45 min, card saved, note "short on the sides".
       He taps Check in (she is early) → the block turns brand-coloured with a ▶.
       The drawer closes with one gesture.

07:57  He taps the attention badge → the review sheet lists both items, each with one action.
       He resolves the unpaid balance in one tap; the sync issue says "Reconnect" and he defers it.

07:58  He starts the service. The calendar shows 09:15 running (a subtle live indicator on
       the in-progress block, no counter).
```

That sequence must take under three minutes and must require **no page navigation** other than the
initial load. Every element of it is specified below.

---

## 2. The calendar: behaviour specification

The component contract is in `03-design/05-components.md` §8. This is the operating behaviour.

### 2.1 Views

| View | When | Content |
|---|---|---|
| `day` (default on mobile) | The practitioner's day | Columns = staff (or just me), rows = hours |
| `week` (default on desktop) | Planning | Columns = days; staff as rows when > 1 staff is selected |
| `month` | Looking for gaps | Cells with ≤ 3 chips and `+N more`; tapping a cell opens that day |
| `agenda` | Scanning, screen readers, printing | A chronological list; the accessible alternative |

**The default is remembered per member** in `members.density`-style preferences (`view`, `hourHeight`,
`visibleStaffIds`, `staffOrder`).

### 2.2 What is always visible

| Element | Where | Why |
|---|---|---|
| Today's date and the current time | Top bar and the gutter | Orientation |
| The now-line | In the grid | "Where am I in the day" |
| Staff filter chips with avatars | Under the top bar | Whose column is whose, and one tap to hide one |
| The attention badge | Top bar | The one ambient signal |
| `New appointment` | Top bar, primary | The most repeated action |
| Today / prev / next | Top bar | Navigation without a date picker |

### 2.3 Interaction matrix

| Gesture / key | Result |
|---|---|
| Tap an empty slot | New-appointment composer, pre-filled with the time and staff, client not yet chosen |
| Tap an appointment | Detail drawer (URL `/app/appointments/{id}`; back closes) |
| Long-press / right-click an appointment | Context menu: Check in · Complete & pay · No-show · Move to… · Duplicate · Cancel |
| Drag an appointment | Preview outline with a time tooltip; drop commits |
| Drag the bottom edge | Resize; snaps to the slot granularity |
| Drag on empty space | Creates a new appointment over the dragged range |
| `◀` `▶` in the date header | Previous / next day (or week) |
| Pinch / ⌘+scroll / the density menu | Hour height 40–80 px |
| Pull to refresh (agenda) | Re-fetch |
| `←` `→` | Previous / next period |
| `t` | Today |
| `1` `2` `3` `4` | Day / week / month / agenda |
| `↑` `↓` | Previous / next appointment |
| `Enter` | Open the selected appointment |
| `n` | New appointment at the next free slot today |
| `Shift+←/→` | Move the selected appointment by one slot |
| `Delete` | Cancel the selected appointment (with the consequence dialog) |

**Every pointer interaction has a keyboard path.** Drag has `Move to…` in the context menu and
`Shift+arrows`; resize has a duration field in the drawer. `[S-22]` 2.5.7.

### 2.4 Conflict semantics

Dropping an appointment onto an occupied interval:

```
1. The block renders at the target position with a danger inset ring and the label
   "Overlaps 3:15 pm".
2. An inline bar appears under the block:
     [Move anyway]  [Find another time]  [Undo]
3. "Move anyway" requires appointment:move:all (manager). A staff member sees it disabled with
   the reason as a tooltip: "Only a manager can book overlapping appointments."
4. Nothing is written until one of the three is chosen. The optimistic visual is a preview,
   not a mutation.
```

Never silently snap back (the practitioner thinks they moved it). Never silently commit (the real world
has a wrong booking). Always state the conflict.

### 2.5 Live updates

| Event | Behaviour |
|---|---|
| A new booking arrives | The block appears with a 2 s highlight: a brand-tinted outline that fades. No toast, no sound |
| A cancellation | The block fades to 45% with a strikethrough for 2 s, then disappears; the slot shows as free |
| A reschedule | The old block fades out at its place, the new one highlights at its place |
| A hold by a customer mid-checkout | A dashed `warning` block with a countdown, labelled "Someone is booking" |

Updates arrive by a realtime subscription where available, and a 20 s poll otherwise. If both fail, the
calendar is stale and says so: a chip appears, "Last updated 2 minutes ago · Refresh".

---

## 3. Booking a client in (admin booking)

```
New appointment (from the top bar, or n, or an empty slot)
→ A composer, not a page. A right drawer at ≥ lg, a full-height sheet below.
→ Fields, in the order a receptionist asks them:
    1. Client      [search by name, email or phone] [New client]
    2. Service     [list, grouped by category, with duration and price]
    3. Staff       [pre-selected if the slot was tapped; "any" available]
    4. Date & time [the tapped slot pre-filled; otherwise the next free slot for that staff]
    5. Note        [optional, collapsed]
    → [Book it]    and a secondary [Book and take payment]
→ On save: the drawer closes, the new block highlights, a toast says
  "Nadia Cruz · Tue 16 Dec, 3:15 pm" with [Open].
```

| Rule | Detail |
|---|---|
| Client search | Debounced, by trigram on name and exact on email/phone; the top 5; `New client "…"` creates with only a name |
| New client | Three fields inline (first name, phone, email) and no modal: a nested modal is a trap on a phone |
| Overlapping | Allowed only for a manager; a warning with a reason field |
| Outside working hours | Allowed with `is_override` and a reason; the calendar renders it with a hatched margin |
| Required form | If the service has one, the appointment is created and the form is sent; check-in is blocked until it is submitted |
| Payment | `Book and take payment` creates the appointment and opens the checkout immediately, for a deposit taken at the desk |

**Target: under 90 seconds for a walk-in with an existing client, measured in the phase's usability test.**

---

## 4. Working the day: the eight repeated actions

| # | Action | Path | Target |
|---|---|---|---|
| 1 | Check in | Drawer → `Check in`, or `Space` when selected | ≤ 3 s |
| 2 | Start a walk-in | Composer with a 3-field client → `Book it` | ≤ 90 s |
| 3 | Take payment | Drawer → `Complete & pay` → the checkout | ≤ 45 s |
| 4 | Move to another time | Drag, or drawer → `Move to…` | ≤ 10 s |
| 5 | Add a service | Drawer → `Add a service` | ≤ 15 s |
| 6 | Mark a no-show | Context menu, or drawer (`No-show` enabled only after `end_at`) | ≤ 5 s |
| 7 | Read a client's note | Drawer (always visible, no extra tap) | ≤ 2 s |
| 8 | Rebook the same slot in 4 weeks | Drawer → `Rebook` → defaults to the same weekday and time 4 weeks ahead | ≤ 10 s |

`Rebook` is the highest-value affordance for a beauty business and is one action, not a booking flow. It
opens the same composer with everything pre-filled, only the date changed.

---

## 5. Multi-staff and multi-location

| Situation | Behaviour |
|---|---|
| One location, several staff | Columns per staff; the member's own column is emphasised (a slightly stronger border) but not pinned — staff need to see the whole shop |
| Several locations | A location selector in the top bar; a single location at a time (columns are already occupied by staff). The selector shows each location's appointment count for the day |
| A staff member at two locations on one day | Their column shows blocks with a location chip when it differs from the selected one |
| A resource conflict (one room, two staff) | The second booking is refused by the constraint; the UI offers the room's free intervals |
| > 8 staff | The staff filter becomes the primary control; columns scroll horizontally with the date header sticky |

---

## 6. The closing review

Reachable from the attention badge and shown once, non-blocking, after the last appointment of the day.

```
┌──────────────────────────────────────────────────────────┐
│ Today, wrapped up                            [Close]     │
├──────────────────────────────────────────────────────────┤
│ ✓  8 completed      $640 taken     2 first-time clients  │
├──────────────────────────────────────────────────────────┤
│ Needs attention                                          │
│ ⚠  1 appointment still "confirmed" and in the past       │
│    Nadia Cruz · 3:15 pm                      [Resolve →] │
│ ⚠  1 unpaid balance                                      │
│    Tom B. · $45                              [Checkout →]│
│ ⚠  Marco's calendar sync is paused           [Reconnect →]│
├──────────────────────────────────────────────────────────┤
│ Tomorrow: 9 appointments · 2 gaps (11:00, 4:30)          │
│                                          [View tomorrow] │
└──────────────────────────────────────────────────────────┘
```

The gaps line is the demand signal: a business that can see tomorrow's holes today can fill them. It links to
the waitlist offer if there is anyone waiting.

---

## 7. Availability editing (the owner's and the staff member's job)

```
/app/availability (own, or any as a manager)

┌ Mon ────────── 09:00 – 17:00   ──────┐
│ Tue ────────── 09:00 – 13:00, 14:00 – 18:00
│ Wed ────────── closed
│ Thu ────────── 09:00 – 17:00
…
[+ Add a block]  [Copy Monday to weekdays]
───────────────────────────────────────
●This gives 32 slots a week for a 45-minute service.
●3 future appointments fall outside these hours.      [Review →]
───────────────────────────────────────
Upcoming changes
  Fri 26 Dec — closed (holiday)                        [Remove]
  Mon 5 Jan  — 10:00 – 15:00 (school run)              [Remove]
```

| Rule | Detail |
|---|---|
| Consequence before save | The slot count and the affected future appointments are computed on every change, from `previewAvailabilityChangeAction`. Saving is blocked while there are affected appointments, until they are resolved |
| Resolution | A list with three per-appointment choices: keep (override the new hours for that one), move (opens the reschedule for it), cancel (with policy) |
| Undo | The editor holds unsaved state until `Save`, so an accidental drag is undoable |
| Staff self-service | A staff member may edit their own hours if `tenant.staff_can_edit_hours`; otherwise the change is a request the manager approves |
| Time off | A separate flow: request → approve/decline → on approval, the affected appointments list must be resolved |

---

## 8. Notifications the staff sees, and the ones they do not

| Signal | Loudness | Where |
|---|---|---|
| New booking | Silent; a 2 s highlight | Calendar |
| Cancellation | Silent; a fading block; a badge count | Calendar |
| Attention item | Badge | Top bar |
| Sync paused | A chip on the affected column | Calendar |
| Payment failed | A persistent banner on the appointment | Calendar + Sales |
| Webhook endpoint failing | In Settings only | — |
| Bookwise news | **Nowhere** | — |

**There is no toast for something the user did not do**, and no modal ever interrupts the calendar. This is
principle 5 as a concrete prohibition, and it is in the test matrix: a test asserts that no dialog
auto-opens during a day's normal use.

---

## 9. Performance obligations on this screen

| Obligation | Budget | Measured |
|---|---|---|
| First render of the day view | ≤ 1.2 s p75, server-rendered shell + island | Lighthouse + RUM |
| Drag response | ≤ 16 ms per frame; commit ≤ 700 ms p95 | Playwright trace |
| A day with 60 appointments renders | ≤ 400 ms | A fixture-based benchmark |
| Switching view | ≤ 300 ms with the previous view's data kept | — |
| Scrolling to 6 p.m. | No jank; ≤ 3 long tasks | Trace |
| Keyboard move | ≤ 700 ms to commit, with the optimistic position immediately | — |

---

## 10. Test cases

| # | Case | Expected |
|---|---|---|
| O1 | Open on mobile | Day view, today, scrolled to the current hour |
| O2 | Open on desktop | Week view by default |
| O3 | Overnight booking | Visible as new, highlighted once, not again on revisit |
| O4 | Check in | ≤ 3 s; the block updates; no email |
| O5 | Check in with an outstanding required form | Blocked with a reason and a resend action |
| O6 | Walk-in from an empty slot | Client created, appointment in progress, under 90 s |
| O7 | Drag onto an occupied slot | Conflict ring, inline bar, nothing written until a choice |
| O8 | Drag as a staff member onto an occupied slot | `Move anyway` disabled with a reason |
| O9 | Drag outside working hours as a manager | Override reason required |
| O10 | Keyboard move by one slot | Optimistic move, committed, focus retained |
| O11 | Keyboard: open, move, cancel an appointment | Completes with no pointer events |
| O12 | A hold from a customer appears | Dashed countdown block, disappears or converts |
| O13 | Realtime down | The stale chip appears within 40 s; a refresh works |
| O14 | 60 appointments in a day | Renders under 400 ms; no visual overlap errors |
| O15 | Month view with `+N more` | Opens the day at the right scroll position |
| O16 | Resize to shorten creates a conflict | Warning; requires a decision; the next appointment is not silently moved |
| O17 | Two staff, one room, both booked | The second is refused; the free intervals are offered |
| O18 | The closing review | Every attention item resolves in one tap |
| O19 | Availability edit affecting 3 appointments | Save blocked; the resolution list; after resolving, saves |
| O20 | 200% zoom on the day view | Usable; the gutter and header remain sticky |
| O21 | Screen reader on the calendar | The agenda alternative is one action away; the grid announces appointments and free bands |
| O22 | No auto-opening dialogs | A full day simulated: zero unexpected modals |
