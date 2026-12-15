# Appointment Lifecycle

**Status:** Normative · **Owner:** `07-workflows` · **Companion:** `08-state-machines.md` (the formal tables)

Every path an appointment can take, from creation to close, with the actor, the guard, the side effects and
the UI.

---

## 1. The lifecycle at a glance

```
                    ┌─────────────────────────────────────┐
                    │              created                │
                    └──────────────┬──────────────────────┘
                                   │
             ┌─────────────────────┴─────────────────────┐
             │                                           │
      (no payment required,                       (payment required)
       or charge succeeded)                              │
             ▼                                          ▼
     ┌───────────────┐                          ┌───────────────┐
     │   confirmed   │◀─────── confirm ────────│    pending    │
     └───────┬───────┘                          └───────┬───────┘
             │                                          │ hold/payment window expires
             │ check in                                 ▼
             ▼                                   ┌───────────────┐
     ┌───────────────┐                           │   cancelled   │
     │  in_progress  │                           └───────────────┘
     └───┬───────┬───┘
         │       │
 complete│       │ no-show (only after end_at)
         ▼       ▼
 ┌────────────┐ ┌───────────┐
 │ completed  │ │  no_show  │
 └────────────┘ └───────────┘

  Any non-terminal state ──► cancelled   (actor: client | business | system)
  Any non-terminal state ──► rescheduled (terminal; points to its successor)
```

Terminal states: `completed`, `no_show`, `cancelled`, `rescheduled`. Nothing leaves them.

---

## 2. Creation paths

| Path | Actor | Status on creation | Notes |
|---|---|---|---|
| Public booking, no payment | guest | `confirmed` | Immediate confirmation and email |
| Public booking, `save_card` | guest | `confirmed` | Confirmed when the SetupIntent succeeds; before that, `pending` for the hold window |
| Public booking, `charge_now` | guest | `pending` → `confirmed` on `payment_intent.succeeded` | The slot is held; if the payment never completes, the appointment expires |
| Admin booking (workspace) | member | `confirmed` | Overrides are allowed with a reason; conflicts allowed for managers only, with a warning |
| Walk-in | front desk | `in_progress` | Created and checked in in one action at `now()` |
| Waitlist acceptance | guest (via offer) | `confirmed` | The offer's hold is consumed |
| Class booking | guest | `confirmed` | A session row is created if it is the first attendee |
| API (`POST /appointments`) | api_key | `confirmed` | Subject to the same validations; conflicts rejected |
| Recurring series | member or guest | `confirmed` (each) | All occurrences validated before any is inserted |

**The hold window** is `tenant.hold_minutes` (default 10). A `pending` appointment past
`created_at + hold_minutes` is cancelled by the `appointment.expire_pending` job, and `slot.released` is
emitted. The UI on the customer's side, if they return, says "That booking wasn't completed — the time has
been released. Pick a time again."

---

## 3. Confirmation

| Trigger | `pending` → `confirmed` |
|---|---|
| Payment succeeded | `payment_intent.succeeded` webhook |
| Staff confirms a `requires_approval` service | `confirmAppointmentAction` |
| Admin creates | Immediately |

| Side effect | Detail |
|---|---|
| `confirmed_at` | Set |
| Outbox | `appointment.confirmed` → confirmation email/SMS, calendar push, webhook |
| Availability | `revalidateTag('availability:{tenant}:{staff}')` |
| Hold | Deleted (it was converted at creation for public bookings) |

For `requires_approval` services, the customer is told at booking: "Acme will confirm your appointment
shortly." The confirmation email is sent **at approval**, not at booking, and the interim state is
`pending` with a distinct message. This is the one case where a customer is asked to wait, so the copy must
be honest about it.

---

## 4. Before the appointment

### 4.1 Reminders

| When | Channel | Condition |
|---|---|---|
| 24 h before | Email | Template enabled; appointment still `confirmed`/`pending` |
| 2 h before | SMS | Template enabled, client opted in, not inside quiet hours |
| 48 h before | Email | Only if the service has a required intake form that is incomplete |

Each is a job with `dedupe_key = 'reminder:{appointment_id}:{template_id}:{channel}'`.

**A reminder is skipped, never sent late**, if its window has passed (§`07-jobs-and-notifications.md` §3.1).

### 4.2 Intake form

```
Booking confirmed with a required form
  → the confirmation page and the email both link to /manage/{token}/form
  → the client submits
  → the staff's calendar shows a form indicator on the appointment
  → check-in is blocked until the form is submitted, with a "Send the form again" action
```

Blocking check-in is deliberate: in a clinical business, seeing a client without their intake form is a
compliance failure, and the software should not make it easy.

### 4.3 Reschedule

| Actor | Rule |
|---|---|
| Client | Allowed until `reschedule_min_hours` before the start; counted against `reschedule_limit`; the outcome is previewed first |
| Staff | Any time; no count; the client is notified |
| Manager | Same as staff, plus the ability to move into a conflict with a reason |

Flow: new interval chosen → **both rows written in one transaction** → old `status='rescheduled'`,
`rescheduled_to_id` set → new row with `rescheduled_from_id` → notifications → the old slot is released
and the waitlist is offered it.

`reschedulesUsed` is counted by walking `rescheduled_from_id` back to the series root. It is computed, not
stored, so it cannot drift.

### 4.4 Cancellation

| Actor | Fee | Notification |
|---|---|---|
| Client, before the free window | None | Both parties |
| Client, inside the window | Per policy, if enforceable | Both, with the outcome stated |
| Staff/manager | None | Client |
| System (tenant deleted, staff deactivated with no reassignment) | None | Both |

Flow documented in `03-payments-and-policies.md` §2.

---

## 5. During the appointment

### 5.1 Check-in

```
Staff taps the appointment → "Check in"
  → guard: status must be confirmed; if the service has a required form, it must be submitted
  → status = in_progress, checked_in_at = now()
  → the block's appearance changes; the row's actions change (Check in → Complete / No-show)
  → no email is sent (the client is standing there)
```

Early check-in is allowed and changes nothing about the appointment's time. A client arriving 20 minutes
early does not make the appointment start earlier; `checked_in_at` records the arrival and `start_at` stays
as agreed, because the *billing* and the *buffer* depend on the agreed interval.

### 5.2 Late arrival

The staff member has three distinct actions, with three distinct outcomes:

| Action | Status | Money | UI |
|---|---|---|---|
| Start late, run the full service | `in_progress`, `start_at` unchanged | Full price | "Start now" |
| Shorten the service | `in_progress`, duration reduced with a reason | Prorated if the staff chooses | "Shorten service" → a duration picker |
| Client did not come | `no_show` after `end_at` | No-show fee per policy | "No-show" |

Reducing the duration writes a new `end_at`, which changes the occupied interval, which may create a
conflict with the next appointment. The UI warns and requires a decision — it does not silently move the
next one.

### 5.3 Adding a service mid-appointment

```
Appointment drawer → "Add a service"
  → pick a service and (optionally) an add-on
  → the occupied interval extends by the new duration; the conflict check runs
     against the next appointment
  → no conflict: applied, price recomputed in the snapshot
  → conflict: the drawer shows what it would overlap and offers
     "Move the next appointment" · "Book as a separate appointment" · "Cancel"
```

### 5.4 Class sessions

| Action | Behaviour |
|---|---|
| Check in an attendee | Per-attendee, not per-session |
| The session's status | Follows its attendees: `in_progress` when at least one attends, `completed` when the session ends |
| Cancelling one attendee | Their attendance row is cancelled; the session stays; the freed place is offered to the waitlist |
| Cancelling the session | Every attendee is notified and refunded/credited per the policy; `cancel_orphan_sessions` governs what happens when the last attendee cancels |

Class attendance is never inferred. The roster is the record.

---

## 6. Closing

### 6.1 Completion

Two paths, with different consequences:

| Path | Action | Visit |
|---|---|---|
| **With checkout** (preferred) | `completeAppointmentAction` → the checkout opens for the appointment → `finaliseVisitAction` | Created, with lines and a payment |
| **Without checkout** | `completeAppointmentAction` with `openVisit: false` | No visit; the appointment is `completed` and the revenue does not appear in reports |

The second path exists because a business that takes no money (a free consultation, a warranty repair) must
not be forced through a checkout. The UI makes the difference clear: the button is `Complete` (no charge
recorded). If the tenant has `require_checkout_on_complete` (default **on** for tenants with Stripe
connected, off otherwise), the plain `Complete` is hidden and the checkout is the only path, with a
`No charge` option inside it.

### 6.2 Auto-completion

A `confirmed` or `in_progress` appointment past `end_at + 2 h` with no staff action:

1. At `+2 h`: the daily review screen lists it and the calendar shows it in a "needs attention" state.
2. At `+24 h`: the job marks it `completed` with `auto_completed = true`, and **does not create a visit**.
   It appears in a report row labelled "auto-completed" so an owner can see the pattern.
3. The staff member can still change it (to `no_show`) for 7 days; after that it is historical.

Auto-completion never invents money. It records that the appointment happened as scheduled, which is the
least wrong assumption.

### 6.3 No-show

| Rule | Detail |
|---|---|
| Allowed only after `end_at` | The UI's action carries `available_from`; the server refuses earlier |
| Fee | `evaluateNoShow(appointment, policy)` — same shape as cancellation (`06-payments.md` §7) |
| Charge timing | Immediately if the tenant set `auto_charge_no_show_fee`, otherwise a one-tap prompt to the staff member within 24 h, then a reminder, then it lapses |
| Client flag | `no_show_count` incremented; at 3 (configurable) the client is flagged `requires_deposit`; the business is told |
| Undo | Allowed within 24 h by a manager: the status returns to `completed` and the fee is refunded if charged |

The undo matters: staff mark no-shows by mistake, and the alternative is a phone call to a customer about a
charge that should not exist.

---

## 7. The daily review screen

The closing ritual (`07-workflows/04-staff-daily-operations.md` §6). It is a list, not a wizard:

```
●Today needs attention
  ⚠ 2 appointments are still "confirmed" and are in the past     [Review]
  ⚠ 1 appointment has an unpaid balance of $45                   [Open checkout]
  ⚠ 1 client has a required intake form outstanding              [Resend form]
  ⚠ 1 calendar sync paused for Marco                             [Reconnect]
  ✓ 8 appointments completed · $640 taken
```

Each row links to the fix. The screen is reachable from the calendar's top bar (`Needs attention` badge) and
appears once per day as a non-blocking prompt at the end of the last appointment.

---

## 8. Notifications by lifecycle event

| Event | Client email | Client SMS | Staff in-app |
|---|---|---|---|
| Created (confirmed) | ✓ | ✓ if opted in | row highlight |
| Created (pending approval) | ✓ "will confirm shortly" | — | badge |
| Confirmed (after approval) | ✓ | ✓ | — |
| Rescheduled | ✓ both | ✓ | row moved |
| Cancelled | ✓ both | ✓ | row removed, badge |
| Reminder | ✓ / ✓ | ✓ | — |
| No-show fee charged | ✓ | — | banner |
| Completed | receipt if a visit exists | — | — |
| Review request | ✓ 2 h later | ✓ if opted in | — |

The staff in-app column is deliberately quiet: a highlight, a badge, a banner. No modals, no sounds.

---

## 9. Failure handling per lifecycle stage

| Stage | Failure | Handling |
|---|---|---|
| Creation | Slot taken | Alternatives; nothing created |
| Creation | Payment provider down | `pending` with a hold; retry; expire |
| Creation | Client creation races (two bookings, one email, simultaneously) | A unique index on `(tenant_id, email)` under a row lock; the second transaction reuses the first's client |
| Confirmation | Email bounces | The client row is flagged, the business notified; the appointment stands |
| Reminder | Provider down, window passes | `skipped_late`; never sent late |
| Check-in | Required form outstanding | Blocked with a reason and a resend action |
| Reschedule | New slot taken | Rollback; the original appointment unchanged; alternatives |
| Cancel | Fee charge declined | The cancellation stands (it already happened); the fee is recorded `failed`; the business is told |
| Complete | Checkout abandoned | The appointment stays `in_progress`; the daily review lists it |
| No-show | Marked by mistake | Undo within 24 h |

---

## 10. Test matrix for this document

| # | Case | Expected |
|---|---|---|
| L1 | Public booking with no payment | `confirmed` immediately; email queued |
| L2 | Public booking with a deposit, payment abandoned | `pending`; expires at the window; the slot returns |
| L3 | Deposit succeeds after the window closed | The appointment is `cancelled`; the payment is refunded automatically; the client notified |
| L4 | `requires_approval`: booking then approval | Two emails; `pending` → `confirmed` |
| L5 | Client reschedules twice, then a third time (limit 2) | The third is treated as a late cancellation; previewed before confirming |
| L6 | Staff reschedules into a conflict | Allowed for a manager with a reason; refused for staff |
| L7 | Client cancels inside the free window, no card on file | Outcome `manual`; no charge; the copy does not promise a charge |
| L8 | No-show marked before `end_at` | 422 with `available_from` |
| L9 | No-show undo by a manager | Status restored; fee refunded |
| L10 | Complete without checkout on a tenant requiring checkout | Refused with a link to the checkout |
| L11 | Auto-complete after 24 h | `completed`, `auto_completed=true`, no visit, appears in the report |
| L12 | Class: 8 attendees, 9th booking | `class_full` with the waitlist offer |
| L13 | Class: one attendee cancels | Their row cancelled; the session remains; the waitlist is offered |
| L14 | Late arrival shortening the service creating an overlap | Warning; requires a decision |
| L15 | Two simultaneous bookings for the same new client email | One client row; two appointments (or one, if the slot is the same) |
