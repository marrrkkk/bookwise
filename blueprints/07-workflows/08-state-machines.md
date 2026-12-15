# State Machines

**Status:** Normative · **Owner:** `07-workflows`

Every status enum in the product, as an explicit table of allowed transitions with actor, guard and side
effect. An implementation that permits a transition not listed here is a defect. These tables are transcribed
into `lib/domain/*/state.ts` and asserted exhaustively by tests — a test iterates every (from, to) pair and
asserts the table's verdict, so an added value cannot silently become reachable.

---

## 1. Appointment

`appointment_status`: `pending · confirmed · in_progress · completed · no_show · cancelled · rescheduled`

Terminal: `completed`, `no_show`, `cancelled`, `rescheduled`.

| From | To | Actor | Guard | Side effects |
|---|---|---|---|---|
| `pending` | `confirmed` | system (payment), staff, admin | Payment succeeded **or** the creator has `appointment:status` and the service does not require approval | `confirmed_at`; outbox `appointment.confirmed`; availability revalidated |
| `pending` | `cancelled` | system | `created_at + hold_minutes < now()` and no successful payment | `appointment.cancelled`; slot released; waitlist offered |
| `pending` | `cancelled` | client / staff | Any time | Same, with `cancelled_by` |
| `pending` | `rescheduled` | client / staff | New interval free | New row created in the same transaction |
| `confirmed` | `in_progress` | staff, front desk | The appointment is today; required form submitted | `checked_in_at`; no notification |
| `confirmed` | `completed` | staff, front desk | `now() >= start_at` | `completed_at`; visit opened if the tenant requires checkout; review job scheduled |
| `confirmed` | `no_show` | staff, front desk | `now() >= end_at` | `no_show_at`; fee evaluation; `no_show_count` incremented; notification |
| `confirmed` | `cancelled` | client / staff / system | Policy evaluated | `appointment.cancelled`; fee if applicable; slot released |
| `confirmed` | `rescheduled` | client / staff | New interval free | New row; old row terminal |
| `in_progress` | `completed` | staff, front desk | — | Same as above |
| `in_progress` | `no_show` | — | **Forbidden** | A client who checked in cannot be a no-show; the drawer hides the action |
| `in_progress` | `cancelled` | staff | Reason required | Fee not applied (the service started); a partial charge is a manual action |
| `in_progress` | `rescheduled` | — | **Forbidden** | An in-progress service is being delivered; move the remainder as a new appointment |
| `completed` | `no_show` | manager | Within 24 h of `completed_at` | Reverses the completion and its consequences |
| `completed` | `in_progress` | manager | Within 24 h | Undo an accidental completion |
| `no_show` | `completed` | manager | Within 24 h | Undo; refund any fee charged |
| `no_show` | `in_progress` | — | **Forbidden** | Go through `completed` first |
| `cancelled` | any | — | **Forbidden** | Cancelled is final; the business rebooks as a new appointment |
| `rescheduled` | any | — | **Forbidden** | Points to its successor; immutable history |

### 1.1 Guards that are evaluated, not assumed

| Guard | Implementation |
|---|---|
| "The appointment is today" for check-in | `now()` between `start_at - 12 h` and `end_at + 12 h`, in the location's zone. A check-in three days early is a mistake, not a feature — but a check-in at 6 a.m. for a 9 a.m. slot is normal |
| "Required form submitted" | `exists (form_submissions where appointment_id = …)` when the service has a required form |
| "New interval free" | The exclusion constraint; a violation aborts the whole transaction |
| "Within 24 h" for undo | `now() - completed_at <= interval '24 hours'` |

### 1.2 The transition endpoint

`GET /appointments/{id}/transitions` returns exactly the rows above whose `from` is the current status and
whose guard is currently satisfied, with `available_from` for guards that are time-based. **The UI renders
the actions the API returns** — it does not have its own table. That is the mechanism that keeps this
document, the API and the UI in agreement.

---

## 2. Payment

`payment_status`: `requires_payment · processing · succeeded · failed · refunded · partially_refunded`

| From | To | Actor | Guard |
|---|---|---|---|
| `requires_payment` | `processing` | system | A provider call was made |
| `requires_payment` | `failed` | system | The provider call failed synchronously |
| `requires_payment` | `succeeded` | system | A manual payment (cash) is recorded |
| `processing` | `succeeded` | webhook | `payment_intent.succeeded` |
| `processing` | `failed` | webhook | `payment_intent.payment_failed` |
| `processing` | `requires_payment` | system | `requires_action` — the client must authenticate; a new attempt reuses the row |
| `failed` | any | — | **Forbidden.** A retry creates a new row |
| `succeeded` | `partially_refunded` | system | A refund with `amount < amount_minor – refunded` |
| `succeeded` | `refunded` | system | Refunds summing to `amount_minor` |
| `succeeded` | `failed` | — | **Forbidden.** Money moved |
| `refunded` / `partially_refunded` | any | — | **Forbidden** without a new refund row |

**Ranking for out-of-order webhooks:** `requires_payment(0) < processing(1) < failed(2) < partially_refunded(3) < refunded(4)`, and `succeeded` is reachable from `processing` or `requires_payment` only. A `succeeded` that arrives after a `failed` is applied, because the intent genuinely succeeded; a `failed` that arrives after `succeeded` is ignored.

---

## 3. Visit

`visit_status`: `open · finalised · refunded · partially_refunded`

| From | To | Actor | Guard |
|---|---|---|---|
| `open` | `finalised` | staff, front desk | All lines valid; totals recomputed server-side and equal to the client's; every package/gift balance re-checked |
| `open` | — (deleted) | — | **Forbidden.** An abandoned visit stays `open` and appears in the daily review |
| `finalised` | `partially_refunded` | manager, owner | A refund with `amount < total` |
| `finalised` | `refunded` | manager, owner | Refunds summing to `total` |
| `finalised` | `open` | — | **Forbidden.** Reopening a finalised visit would break the invoice's immutability |
| `refunded` | any | — | **Forbidden** |

---

## 4. Time off

`time_off_status`: `requested · approved · declined · cancelled`

| From | To | Actor | Guard | Side effect |
|---|---|---|---|---|
| `requested` | `approved` | manager | Every overlapping appointment is resolved (kept as an override, moved, or cancelled) | Availability revalidated; staff notified; calendar blocks removed |
| `requested` | `declined` | manager | Reason required | Staff notified |
| `requested` | `cancelled` | the staff member | — | — |
| `approved` | `cancelled` | manager | No appointment is currently inside the range | Availability revalidated |
| `approved` | `requested` | — | **Forbidden** | Create a new request |
| `declined` | any | — | **Forbidden** | Create a new request |

The approval guard is the interesting one: **a manager cannot approve time off that silently breaks bookings.**
The approval screen lists the conflicts and requires a decision per appointment, which is the same pattern as
the availability editor's consequence preview.

---

## 5. Waitlist entry

`status`: `waiting · offered · accepted · expired · declined · cancelled`

| From | To | Actor | Guard |
|---|---|---|---|
| `waiting` | `offered` | system | A matching slot was released; no other offer outstanding; the entry's date range includes it |
| `offered` | `accepted` | client | The offer has not expired; the slot is still free (the exclusion constraint decides) |
| `offered` | `expired` | system | `offer_expires_at < now()` |
| `offered` | `declined` | client | — |
| `offered` | `waiting` | system | The client did not respond **and** the tenant allows a second offer (default: no — it expires) |
| `waiting` | `expired` | system | `latest_date < today` |
| `waiting` | `cancelled` | client, staff | — |
| `expired` / `declined` / `cancelled` | any | — | **Forbidden**; a client joins again as a new entry |

---

## 6. Membership subscription

`membership_status`: `active · past_due · paused · cancelled`

| From | To | Actor | Guard |
|---|---|---|---|
| `active` | `past_due` | webhook | `invoice.payment_failed` |
| `past_due` | `active` | webhook | Payment recovered |
| `past_due` | `cancelled` | system | 3 consecutive failures |
| `active` | `paused` | staff, client | — |
| `paused` | `active` | staff, client | — |
| `active` / `past_due` / `paused` | `cancelled` | staff, client | — |
| `cancelled` | any | — | **Forbidden**; a new subscription is a new row |

---

## 7. Service and member lifecycle

These use `archived_at` / `deactivated_at` rather than a status enum, so the state is "live or archived", and
the transitions are:

| Entity | Transition | Guard | Side effect |
|---|---|---|---|
| Service | live → archived | — | Disappears from booking and from new appointments; appears in history |
| Service | archived → live | — | Reappears; the slug is restored if free |
| Member | invited → active | The invitation is accepted | `joined_at`; a `staff_profile` is created if the role is bookable |
| Member | active → deactivated | No future appointments, **or** every one reassigned | Sessions revoked; the staff profile is no longer bookable |
| Member | deactivated → active | — | Re-bookable immediately |
| Client | live → anonymised | `client:delete`; typed confirmation | Contact fields nulled; financial history retained |
| Client | live → blocked | `client:write`; reason required | Online booking refused with a neutral message |

**The deactivation guard is the one that matters**: a departing staff member's calendar must not silently
lose its bookings. The reassignment flow is mandatory, and the block message names the count.

---

## 8. Calendar connection

| From | To | Trigger |
|---|---|---|
| — | `connected` | OAuth completed |
| `connected` | `degraded` | 3 consecutive push failures, or a token refresh failure |
| `degraded` | `connected` | A successful sync |
| `connected` / `degraded` | `revoked` | The member disconnects |
| `revoked` | `connected` | Re-authorised (a new row; the revoked one is kept for audit) |

Availability treats a `degraded` connection as "no external blocks", and the calendar shows the paused chip.
**Falling back to no blocks is the safe direction** — the practitioner is told, rather than silently double
booked.

---

## 9. Implementation contract

```ts
// lib/domain/<module>/state.ts
export const APPOINTMENT_TRANSITIONS: ReadonlyArray<{
  from: AppointmentStatus;
  to: AppointmentStatus;
  actors: ReadonlyArray<ActorType>;
  guard?: (ctx: TransitionContext) => boolean | { availableFrom: Date };
  sideEffects: ReadonlyArray<DomainEventType>;
}> = [ … ];
```

Rules for the implementation:

1. **One table per enum, exported.** The API's `/transitions` endpoint and the UI's action row both read it.
2. **A transition function is the only writer of the status column.** No code assigns `status = …` outside
   `transitionAppointment()`.
3. **Guards are pure** and take the context they need; a guard that queries is a defect (query first, pass the
   result).
4. **Side effects are events**, never calls.
5. **The exhaustive test** iterates all pairs `(from, to)` × all roles × the guard's boundary conditions and
   asserts allow/deny. It is generated from the table, so adding a status without adding its transitions
   fails the test rather than passing silently.
6. **The database refuses unknown values** via the enum type, and the trigger below refuses an illegal
   transition even if a future code path forgets the rule:

```sql
create or replace function private.tg_appointments_transition_guard()
returns trigger language plpgsql as $$
declare
  v_allowed text[] := array[
    'pending->confirmed','pending->cancelled','pending->rescheduled',
    'confirmed->in_progress','confirmed->completed','confirmed->no_show',
    'confirmed->cancelled','confirmed->rescheduled',
    'in_progress->completed','in_progress->cancelled',
    'completed->no_show','completed->in_progress',
    'no_show->completed'
  ];
begin
  if new.status <> old.status
     and not ((old.status::text || '->' || new.status::text) = any (v_allowed)) then
    raise exception 'illegal appointment transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end $$;
```

The trigger is the last line of defence, not the primary rule: it produces a 500 rather than a helpful
message, so the domain must never rely on it. Its purpose is to make an accidental illegal write impossible
to ship.
