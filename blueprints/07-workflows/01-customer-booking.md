# The Customer Booking Flow

**Status:** Normative · **Owner:** `07-workflows` · **Screens:** `/b/[slug]` (`03-design/08-screen-inventory.md` §1.1)

This is the funnel the whole product is measured by. Every state below must exist and be reachable.

---

## 1. The shape

```
Step 1          Step 2           Step 3            Step 4          Confirmation
Choose a        Choose a         Choose a time     Your details
service         staff                              (+ payment)
   │               │                │                 │                │
   ▼               ▼                ▼                 ▼                ▼
?step=1         ?step=2          ?step=3           ?step=4          /confirmation/[ref]
```

Four steps. State lives in the URL so that a refresh, a back button, or a shared link all behave. The layout
never changes; only the content region and the summary bar.

**Why four and not five.** A single-page flow (Cal.com) cannot present 6 services, staff choice, 14 days and
a slot grid without either a very long scroll or a two-column layout that fails on a phone. A five-step flow
splits staff and date, which are one decision ("when, with whom") in a customer's head.

**Why not a wizard with a progress bar in the traditional sense.** The progress indicator is four dots and a
label, not a percentage. A percentage implies a duration we cannot predict.

---

## 2. Entry

### 2.1 How customers arrive

| Entry | Behaviour |
|---|---|
| `/{slug}` (the business's canonical link) | Redirect 308 to `/b/{slug}` |
| Instagram / Google link to `/b/{slug}` | Step 1, with a `?ref=` attribution captured |
| Deep link to a service `/b/{slug}?service=haircut` | Step 2 with the service chosen |
| Deep link to a staff member `/b/{slug}?staff=marco` | Step 1 with the staff preselected |
| Confirmation email's "Manage booking" | `/b/{slug}/manage/{token}` |
| The embed | Step 1 inside the iframe |

### 2.2 What the server renders before the customer interacts

The initial HTML contains: the tenant's identity, the service list, the staff list, the first date's slots
**and** the first available date's counts. The customer can therefore tap a service and see times without a
loading state. That is the LCP budget (`≤ 1.8 s`) and the reason for the cache strategy in
`04-architecture/01-system-overview.md` §2.1.

One SQL round trip produces this page. If the page needs a second request before a slot is visible, the
implementation is wrong.

---

## 3. Step 1 — Choose a service

### 3.1 Content

```
[business header: logo, name, rating + count, "Open now" chip]
●Step 1 of 4 · Choose a service ●●●○
●Haircut · 45 min · $45          →
●Cut & beard · 1 hr · $65        →
●Beard trim · 20 min · $20       →
[category grouping if the tenant uses categories]
```

### 3.2 Rules

| Rule | Detail |
|---|---|
| Ordering | The tenant's saved order; archived and hidden services excluded; link-only services visible only via a direct link |
| Price display | `from $45` when staff override prices; `$45` otherwise. Never a range with no basis |
| Duration | Always shown. It is the customer's second question |
| Photo | Optional; if one service has a photo, all rows reserve the 72 × 54 slot so the list does not jitter |
| Selecting | Navigates to step 2 and moves focus to the staff chooser's first option |
| `Open now` chip | Computed from the location's hours in the **location's** zone; "Closed · opens Tue 9:00 am" otherwise |
| Rating | Shown only when the tenant has ≥ 3 published reviews; the count is shown, because "4.9" from two reviews is misleading |

### 3.3 States

| State | Content |
|---|---|
| Populated | As above |
| No public services | "This business isn't taking bookings online right now." + the phone number if set. Never an empty list |
| Tenant not found / deleted | A neutral 404 page that does not confirm whether the slug ever existed |
| Loading | The server renders it; there is no loading state |
| Error | The booking shell's error boundary: a sentence, the phone number, `Try again` |

---

## 4. Step 2 — Choose a staff member

### 4.1 Content

```
●Step 2 of 4 · Choose who you'd like    ●●○○
◉ [avatar group]  Any available · 4 people
○ [avatar] Marco R.        Tomorrow
○ [avatar] Lena S.         Thursday
○ [avatar] Sam O.          Tomorrow
○ [avatar] Ivy T.          Next week
```

### 4.2 Rules

| Rule | Detail |
|---|---|
| "Any available" is first and default | When the tenant allows it (`tenant.allow_any_staff`) and ≥ 2 staff deliver the service |
| Next availability per staff | Computed by the same availability query over 14 days, early-exit per day. Shown as a word (`Today`, `Tomorrow`, `Thursday`, `Next week`) not a date, because that is the granularity the customer is deciding on |
| A staff member with no availability in 60 days | Shown, disabled, with "No times in the next 60 days" |
| Skipping the step | If only one staff member delivers the service, step 2 is skipped automatically and the URL still records `?staff=` |
| Selecting | Navigates to step 3, defaulting the date to that staff member's next available day |

---

## 5. Step 3 — Choose a date and time

### 5.1 Content

```
●Step 3 of 4 · Choose a time            ●●●○
[14-day strip: Tue 16 ●  Wed 17 ○  Thu 18 ●  …]
●Times shown in Asia/Manila (GMT+8)   [12h|24h]
●Morning · 4 times
  [9:00] [9:45] [10:30] [11:15]
●Afternoon · 6 times
  [1:00] [1:45] [2:30] [3:15] [4:00] [4:45]
●Evening · 2 times
  [5:30] [6:15]
────────────────────────────────────
[summary bar]  Haircut · Tue 16 Dec · 45 min · $45   [Continue →]
```

### 5.2 Rules

| Rule | Detail |
|---|---|
| Date strip | 14 days from today, in the location's zone. Availability dot filled when ≥ 1 slot; hollow when the business is open but full; no dot when closed |
| Initial selected date | The next date with availability at or after today — never today-with-nothing |
| Slot grouping | Morning `< 12:00`, Afternoon `12:00–16:59`, Evening `≥ 17:00`, in the location's zone. Count per group in the heading |
| Unavailable slots | Hidden. The tenant may enable "show unavailable", which renders them as non-interactive chips |
| Selecting a slot | Does not auto-advance. The summary bar updates and becomes the way forward. This is deliberate: a keyboard or screen-reader user is not moved by surprise, and the customer gets a moment to change their mind |
| Timezone label | Only when the viewer's zone differs from the location's |
| 12h/24h | A preference persisted in a cookie; default derived from the viewer's locale |
| Silent refresh | Every 15 s while on this step, the slot list re-queries quietly. A slot that disappears is removed with no animation; the selected one, if taken, triggers §5.3 |

### 5.3 The selected slot is taken before the customer continues

```
The customer is on step 3 with 3:15 pm selected.
The silent refresh finds it gone.
→ The summary bar's action becomes disabled for one frame, then:
   a banner appears above the slot list:
   "3:15 pm was just taken. The closest times are 3:30 pm, 4:00 pm and 4:45 pm."
   and the three alternatives render as a highlighted row of chips.
→ The customer's selection is cleared; everything else on the page is untouched.
```

This is the most important failure in the funnel because it happens in real time, in front of the customer.

### 5.4 Empty states (three distinct ones)

| Situation | Content and action |
|---|---|
| The selected day has no slots | `Fully booked on Tuesday 16 December` · `Next available: Thursday 18 →` (a link that selects it) · if enabled: `Join the waitlist` · the business's phone |
| No staff available in 14 days | `No times in the next two weeks` · the business's phone · the waitlist if enabled |
| The service has no bookable staff at all | `This service isn't available online` · the phone · a link back to the service list |

A dead end is a defect. Every empty state names a next action.

### 5.5 Class services

For a `kind='class'` service, step 3 shows **sessions** rather than slots:

```
●Evening Yoga · 8 places
  Wed 17 Dec · 6:30 pm · 3 places left   [Book]
  Fri 19 Dec · 6:30 pm · Full           [Join waitlist]
```

A full session offers the waitlist inline (if the tenant enabled it) rather than hiding.

---

## 6. Step 4 — Your details

### 6.1 Content

```
●Step 4 of 4 · Your details              ●●●●
●First name     [_______________]
●Email          [_______________]
●Phone          [ +63 |_________ ]
□ Add a note for the business    (collapsed; opens a textarea)
□ I'd like occasional news from Acme   (hidden unless the tenant uses marketing)

●Cancellation policy
  Free until 24 hours before. After that, 50% ($22) is charged to the card on file.
  We'll save your card now. Nothing is charged today.
[policy link]

[summary bar] Haircut · Tue 16 Dec · 3:15 pm · $45   [Confirm booking]
```

### 6.2 Rules

| Rule | Detail |
|---|---|
| Field count | Three. Plus an optional collapsed note, plus an optional marketing checkbox. Nothing else |
| Phone input | Country picker (from the location's country), national formatting as typed, E.164 on submit |
| Prefill | If the browser offers a saved value (email is in `autocomplete`), it fills; no other prefill for a guest |
| Returning client detection | If an existing client matches the email or phone, the server reuses that record (never duplicates) and the confirmation says "We've got your details from last time" — but the form is still shown and validated, because the match may be wrong |
| Policy | The **policy version in force now** is displayed, linked, and its `terms_hash` submitted with the booking |
| Payment | The mode is decided server-side. The copy above the fields states which of the three is happening (`none` / `save_card` / `charge_now`) |
| Marketing consent | Off by default; shown only if the tenant has marketing enabled; the checkbox is unlabelled-positive ("Send me occasional news") |
| Submit | `Confirm booking`, full width on `< sm` |
| Double submit | The button enters `loading` immediately and the client generates an idempotency key before the first submit |

### 6.3 Validation

| Field | Rule | Message |
|---|---|---|
| First name | required, 1–80 chars | `Enter your first name` |
| Email | required, RFC-shaped, not disposable (soft check) | `Enter an email we can reach you on` |
| Email already used with a different name | allowed, no message | — |
| Phone | required, 6–20 digits after normalisation, valid for the country | `Enter a mobile number we can text` |
| Note | ≤ 2000 chars | `Keep the note under 2000 characters` |
| Policy | must be acknowledged when a fee can be enforced | `Please confirm you've read the cancellation policy` |

Validation runs on blur, then on change once blurred. The submit button is enabled throughout; pressing it
with invalid input shows the error summary at the top of the form and focuses the first invalid field. **A
disabled submit button is never used as a validation device.**

### 6.4 What happens on submit

```
1. client generates idempotency_key = crypto.randomUUID()
2. submitBookingAction(payload)
     → server: validate → resolve any-available staff → BEGIN
       → assert slot bookable (hours, busy, resources, notice window)
       → reuse or create the client (dedupe on email/phone, under a lock)
       → insert appointment (confirmed or pending per payment mode)
       → insert policy_agreement
       → insert appointment_resources
       → delete the matching hold
       → insert outbox (appointment.created)
       → COMMIT
     → if charge_now: create a PaymentIntent, return client_secret
     → if save_card: create a SetupIntent + customer, return client_secret
     → return { ok: true, appointment, payment }
3. if a client_secret was returned: mount the payment element in a sheet and confirm
4. on success: navigate to /b/{slug}/confirmation/{reference}
```

### 6.5 Submit failures

| Failure | UI |
|---|---|
| `slot_taken` (409) | Stay on step 4; a banner at the top: "That time was just taken." Three alternatives as chips. **All entered details retained.** Selecting an alternative re-renders step 3 with the new slot chosen and the summary bar ready |
| `validation_failed` (400) | Inline errors + summary |
| `payment_required` (422) | The tenant requires a card and none was provided: reveal the payment element |
| `provider_unavailable` (503) | "We couldn't reach the payment provider. Nothing was charged." + `Try again`; the slot stays held for the remaining hold window |
| Card declined | Stripe's message, mapped to a sentence; `Try another card` |
| `internal_error` (500) | "Something broke on our side. Reference {id}." + the business's phone; the appointment is **not** created (the transaction rolled back) |
| Network timeout, unknown outcome | Retry with the **same** idempotency key; the server returns the original result if it was created |

The last two rows are why the idempotency key exists. A customer on a flaky connection who taps twice must
not get two appointments.

---

## 7. Confirmation

The page that proves the booking happened. Content is fixed by `03-design/05-components.md` §7.7.

### 7.1 Rules

| Rule | Detail |
|---|---|
| Data source | The committed appointment row, returned by the transaction. Not a re-fetch |
| Time | Stated absolutely, with the location's zone, and a relative hint (`in 3 days`) |
| Price | The service price and what remains due at the visit, stated separately |
| Policy | The version agreed, its deadline computed for this appointment (`Free cancellation until Mon 15 Dec, 3:15 pm`) |
| Add to calendar | A `.ics` download and two deep links (Google, Outlook) |
| Manage | A signed link to `/b/[slug]/manage/{token}`, also sent by email. The token is 256-bit and does not expire before the appointment + 30 days |
| Share | Not offered. A booking is private |
| Back button | If the customer presses back to step 4, they land on a page whose slot is gone. The step-4 page detects a completed booking in this session's cookie and redirects to the confirmation instead |
| Email | Sent within seconds; the page says "We've emailed a confirmation to nadia@example.com" so the customer knows to look |

### 7.2 If the email cannot be sent

The booking is confirmed regardless (email is queued, not synchronous). The confirmation page does not
claim the email was sent unless the delivery job has already reported success — it says "We'll email a
confirmation to …". The distinction matters on the one day the provider is down.

---

## 8. The manage page (`/b/[slug]/manage/[token]`)

### 8.1 Content

```
●Your appointment
Tue 16 Dec · 3:15–4:00 pm (Asia/Manila)
Haircut with Marco R.
12 High St, Manila

●Cancellation policy
Free until Mon 15 Dec, 3:15 pm. After that, 50% ($22) is charged to the card on file.

[Reschedule]   [Cancel appointment]
```

### 8.2 Reschedule

```
Reschedule → step 3 rendered fresh, with the appointment's service and staff
  → the policy banner states the outcome of moving now: "Moving this appointment is free."
    or "You've used 2 of 2 free reschedules. Moving now is treated as a late cancellation."
  → selecting a new slot → a confirm sheet:
      "Move to Thursday 18 Dec at 3:15 pm? You'll be emailed, and Marco will be notified."
      [Confirm move]
```

The old appointment goes to `rescheduled` and a new one is created in one transaction. If the new slot is
taken in the meantime, nothing changes and the customer is shown alternatives.

### 8.3 Cancel

```
Cancel → preview (a read, not a write):
   "Cancelling now: 50% ($22.50) will be charged to your card ending 4242."
   or "Cancelling now is free."
   [Keep appointment]  [Cancel appointment]     ← the destructive button is outline, not filled
→ on confirm: the appointment is cancelled, the slot is released, both parties are emailed,
  the fee (if any) is charged off-session and its outcome is shown:
   "Cancelled. $22.50 was charged to your card." / "Cancelled. We couldn't charge the fee;
    the business will be in touch."
```

The preview is a separate server call so that the customer reads the consequence **before** the decision.
This is principle 4, implemented.

### 8.4 Token rules

| Rule | Detail |
|---|---|
| Format | 256-bit random, base64url, stored hashed |
| Scope | One appointment |
| Expiry | `end_at + 30 days` |
| Rotation | A new token is issued on each confirmation email; old tokens stay valid until expiry |
| Rate limit | 30 requests/hour/token |
| Revocation | A cancelled appointment's token still works for viewing (history), but reschedule is refused |

---

## 9. The client area (`/me`)

An optional sign-in offered **after** the first booking, never before.

| Step | Behaviour |
|---|---|
| "Sign in to see all your bookings" in the confirmation email | A magic link to `/me/auth/{token}` → sets a session → `/me` |
| `/me` | The next appointment as a card, then past appointments, then account |
| Account | Name, email, phone, marketing consent, "download my data", "delete my data" |
| Scope | One tenant. A customer of two businesses has two separate areas, deliberately: a shared view would leak which businesses they use |

The magic link is the only sign-in. There is no client password, no client OAuth. `[S-22]` 3.3.8 (accessible
authentication) is satisfied trivially by an emailed link.

---

## 10. Analytics events fired by the flow

| Event | When | Properties |
|---|---|---|
| `booking_page_viewed` | The page renders | tenant_id, has_service_param, referrer_host |
| `service_selected` | Step 1 → 2 | service_id, position_in_list |
| `staff_selected` | Step 2 → 3 | staff_choice (`any` \| id) |
| `date_selected` | A date chip | days_from_today, slot_count |
| `slot_selected` | A slot chip | hour_of_day, days_ahead |
| `slot_lost` | The silent refresh removes the selected slot | — |
| `details_started` | First keystroke in step 4 | — |
| `booking_submitted` | Submit pressed | payment_mode |
| `booking_confirmed` | Confirmation rendered | tenant_id, source, value_minor |
| `booking_failed` | A failure code | code |
| `manage_opened` / `reschedule_completed` / `cancel_completed` | Manage page | outcome_kind, fee_minor |

No event carries a client's name, email, phone, or free text. `value_minor` is the service price, not the
client's spend history.

---

## 11. Required test cases

Every row is a Playwright test; the funnel is not shippable without them.

| # | Case | Expected |
|---|---|---|
| B1 | Book with "Any available" end to end | Confirmed; staff assigned server-side; email queued |
| B2 | Book with a specific staff member | Same staff on the appointment |
| B3 | Two browser contexts book the same slot | One confirmed, one `slot_taken` with 3 alternatives, details retained |
| B4 | Refresh on step 3 | Same date and staff; no reset to step 1 |
| B5 | Back from step 4 to step 3 | Selection intact |
| B6 | Deep link `?service=haircut` | Step 2 |
| B7 | A day with no slots | The three-part empty state; the "next available" link works |
| B8 | Only one staff member | Step 2 skipped; `?staff=` set |
| B9 | Deposit mode | Payment element shown; the confirmation states what is due at the visit |
| B10 | `save_card` mode | SetupIntent; the copy says nothing is charged |
| B11 | Card declined | The business's message, `Try another card`, the appointment not created |
| B12 | Reschedule to a taken slot | Nothing changes; alternatives |
| B13 | Cancel inside the free window | Free; both parties emailed |
| B14 | Cancel outside the free window | Preview states the fee; the confirm requires acknowledgement; the fee is charged |
| B15 | Keyboard-only booking | Completes with no mouse; focus is announced at each step |
| B16 | Screen reader (VoiceOver) | Step changes announced; slot groups named; the confirmation is read from its heading |
| B17 | 320 px width | No horizontal scroll; the summary bar does not cover a control |
| B18 | 200% text zoom | No loss of content; the slot grid reflows to 2 columns |
| B19 | Reduced motion | No transform animations; states still change |
| B20 | Slow 3G, 3 s server response | Skeletons, then the content; the hold does not expire mid-flow |
| B21 | Timezone: viewer in New York books Manila | The confirmation states Asia/Manila; the instant is correct |
| B22 | Idempotent double submit | One appointment |
| B23 | Booking with a required intake form | The booking succeeds; the confirmation offers the form; check-in is blocked until it is submitted |
