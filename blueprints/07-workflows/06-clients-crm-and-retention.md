# Clients, CRM and Retention

**Status:** Normative · **Owner:** `07-workflows` · **Screens:** `/app/clients/*`, `/app/settings/packages|gift-cards`

The client record is the business's memory. Its job is to make the next visit better and the next booking
easier, without becoming a CRM that nobody maintains.

---

## 1. The client record

### 1.1 Header

```
┌───────────────────────────────────────────────────────────────┐
│ ◆ Nadia Cruz                          ◆Book  ◆Message  ▲more │
│ nadia@example.com · +63 917 123 4567                          │
│ ● Client since Mar 2024  ● 12 visits  ● $640 lifetime         │
│ ○ requires deposit   ○ blocked       (only when true)         │
└───────────────────────────────────────────────────────────────┘
Tabs: Overview · History · Notes · Forms · Payments · Files
```

Rules: the flags row appears **only** when a flag is set, so a normal client's header is clean and a flagged
one is unmistakable. `Message` opens the compose sheet, not a mail client.

### 1.2 Overview tab

| Block | Content |
|---|---|
| Next appointment | Date, time, service, staff, status; one tap to open |
| Last visit | Date, service, staff, what they paid |
| Usual rhythm | "Every 4 weeks, usually with Marco" — computed from completed visits |
| Quick facts | Preferred staff, average spend, no-shows, reschedules used |
| Upcoming | The next three appointments if any |

The "usual rhythm" block is what powers the rebooking prompt; it is derived, never entered.

### 1.3 History tab

A chronological list: every appointment with its status and money, every visit, every package/gift-card
transaction. Newest first, filterable by type and date. Each row links to the appointment or visit.

### 1.4 Notes tab

| Note | Visible to |
|---|---|
| Internal notes | Staff with `client:read:all`, and staff who served them |
| Client-visible notes | The client in `/me` |

Internal notes are free text with an author and a timestamp. There is no note template, no field, no
"preferences" schema: businesses write what they write, and a structured preference model nobody maintains
is worse than free text.

### 1.5 Forms tab

Every submission, newest first, with the form name, date, and (for a permitted staff member) the answers. A
sensitive answer is masked behind `Reveal` and revealing it writes an audit row.

### 1.6 Payments tab

Every payment, with the visit and the method. A deposit for a future appointment appears here too.

### 1.7 Files tab

Uploaded documents (referrals, before/after photos, signed consents). Same rules as any upload: type
allow-list, size cap, separate origin, `Content-Disposition: attachment` for non-images.

---

## 2. Creating and finding clients

### 2.1 Dedupe (the rule that keeps the data usable)

At every creation point — public booking, admin booking, walk-in, import, API — the server checks:

```
normalised email  (lowercase, trimmed)   → exact match in this tenant
normalised phone  (E.164)                → exact match in this tenant
```

| Match | Behaviour |
|---|---|
| Both match the same client | Reuse |
| Email matches one, phone another | **Do not auto-merge.** Reuse the email match and show an admin flag: "This phone number belongs to Dana Cruz — merge?" |
| Neither matches | Create |
| The tenant has `clients.email` null and phone matches | Reuse |

Dedupe happens inside the booking transaction with a row lock on the found client, so two simultaneous
bookings cannot create two records.

### 2.2 Search

One field, three behaviours: name trigram, exact email, exact phone (digits normalised). Results ordered by
relevance then recency. Debounced 250 ms. **Never** a filter panel by default; filters are behind a
`saved views` control.

### 2.3 Merge

```
Clients → select two → Merge
  → A comparison: every field side by side, with a radio per field, defaulting to the older record's value
  → "What moves": the counts (12 appointments, 3 notes, 7 payments, 1 package)
  → Confirm requires typing the kept client's name
  → Result: the kept record, all children re-pointed, the other anonymised and marked merged
  → An audit row records the counts, and the operation is not reversible
```

The irreversible warning is explicit. There is no undo, because an undo would need a full snapshot of both
records and would make the merge a soft operation the data model does not support.

---

## 3. Intake forms

### 3.1 Builder

```
Form: New client consultation
  [Text]      Full name                    required
  [Date]      Date of birth
  [Select]    How did you hear about us?   Skin concern · …
  [Textarea]  Allergies or conditions      required, sensitive
  [Consent]   I agree to treatment         required
  [+ Add field]                              [Preview]
```

| Field type | Validation options |
|---|---|
| text / textarea | required, max length, pattern |
| number | min, max |
| date | min, max |
| select / multiselect | options |
| checkbox | required-to-check |
| consent | required; stores the terms hash and the timestamp |

The `sensitive` toggle is not cosmetic: it encrypts the answers at rest (`ADR-0012`) and masks them in the
UI behind a reveal.

### 3.2 Delivery

| When | Mechanism |
|---|---|
| A service with a form is booked | The confirmation page and email link to `/manage/{token}/form` |
| 48 h before, still incomplete | `form_reminder` email |
| At check-in, still incomplete | Check-in is blocked; `Send the form again` opens a sheet with a link and a "send SMS" option |

### 3.3 Rendering

The form is a single column, one field per row, labels above, `fieldset`/`legend` for groups, progress only
when there are more than 8 fields. Submitting is one button. A required-field error focuses the first invalid
field and shows the summary.

---

## 4. Packages

A package is a prepaid bundle of N visits of a service (or a set), with a balance.

```
/app/settings/packages → New package
  name            "6 haircuts"
  service         Haircut
  credits         6
  price           $240   (a $270 value)
  expires after   180 days
```

| Flow | Behaviour |
|---|---|
| Sell | From the checkout or from the client record; charges the price; creates a purchase with `credits_total` |
| Redeem | In checkout, `Apply package credit` consumes one credit and adds a `package_credit` line with a negative amount |
| Balance | `credits_used <= credits_total`, enforced by the database; the ledger holds every delta |
| Expire | A job marks a purchase expired after `expires_at`; unused credits are lost, and the client is warned 7 days before |
| Refund a purchase | Allowed by an owner; unused credits are voided; used credits are not refundable |
| Refund a visit that used a credit | The credit is restored **only if the staff member chooses to** (§`03-payments-and-policies.md` §4.6) |

---

## 5. Memberships

A recurring plan granting periodic credits or a standing discount.

```
/app/settings/memberships → New membership
  name "Monthly glow"  price $59  monthly
  grants 1 facial credit per period
  discount 10% on all services
```

| Event | Behaviour |
|---|---|
| Enrol | From the client record; creates a Stripe subscription on the tenant's connected account |
| Renew | `membership.renew` hourly job: charge, then grant credits, then notify |
| Failed payment | `past_due`; retried per Stripe's dunning; after 3 failures the subscription is `cancelled` and the client is told |
| Pause | Allowed; no charge, no credits |
| Cancel | At period end by default; immediately on request by the business, with the credits granted so far retained |
| Standing discount | Applied automatically in checkout, shown as a `membership_discount` line |

Memberships are opt-in per tenant. A business that does not sell them sees one settings page and nothing
else — no unused features cluttering the workspace.

---

## 6. Gift cards

| Flow | Behaviour |
|---|---|
| Issue | From settings or the checkout; amount, optional recipient; a code is generated (`XXXX-XXXX-XXXX`), stored hashed-lookup-friendly with a unique index |
| Sell | A payment of kind `gift_card_purchase`; the card's balance is the amount |
| Redeem | In checkout, `Apply gift card`; partial redemption allowed; the balance decrements transactionally |
| Check balance | A public page `/b/{slug}/gift-card` (code → balance) so a recipient can check without an account |
| Expire | Optional; when expired, redemption is refused with the date |
| Refund | An owner may adjust a balance with a reason; the ledger records it |

A gift card is a liability. The report shows outstanding balances, because an owner needs to know what has
been sold but not yet redeemed.

---

## 7. Reviews and the rating gate

```
Appointment completed
  → 2 h later: a review request email, one question and one tap
      "How was your visit with Marco?"   ★ ★ ★ ★ ★
  → 4–5 stars → "Would you like to leave a public review?" → a public review (the client's first name,
     the rating, the text) appears on the booking page after moderation by the owner
  → 1–3 stars → "Thanks — what went wrong?" → private feedback to the business, never published
  → Either way the business is notified and can reply
```

The gate is deliberate and it is disclosed in the email: "Good or bad, we read everything. High ratings can be
shared publicly." Hiding bad reviews is not the mechanism; not publishing them is a legitimate choice the
product makes transparent.

| Rule | Detail |
|---|---|
| One review per appointment | Unique index on `appointment_id` |
| Editing | Allowed for 48 h, then locked |
| Moderation | The owner may choose not to publish a 4–5 star review **and must give a reason**, recorded |
| Reply | One reply per review, marked as the business |
| Aggregate | The booking page shows the average and the count, and the count is always visible next to the average |

---

## 8. Waitlist

```
A client can't find a time
  → "Join the waitlist" on the empty state
  → preferences: any date range, preferred times of day, preferred staff
  → when a slot is released (a cancellation, or new availability), the job offers it to the
     oldest matching entry
  → the offer email/SMS carries a 30-minute accept window and a one-tap link
  → on accept: the booking is created with the offered slot
  → on expiry: the next entry is offered
```

| Rule | Detail |
|---|---|
| Ordering | Oldest first among matching entries; a manager may reorder |
| Matching | Date range, time-of-day preferences, staff preference, service |
| Offers | One outstanding offer per entry at a time |
| Visibility | The waitlist screen shows every entry with its status and what it is waiting for |
| Auto-expiry | Entries past `latest_date` expire |
| Opt-out | The client can cancel from the manage link |

---

## 9. Retention mechanics

| Mechanic | Where | Frequency |
|---|---|---|
| Rebook prompt in the drawer | `/app/calendar` | Every completed appointment |
| "Book again" in the confirmation email | Email | Every completed visit, at the client's usual interval |
| Past-due nudge | A daily job produces a list: "8 clients are past their usual interval" | Daily, in the closing review |
| Waitlist offer | Automatic | On every released slot |
| Review request | Automatic | 2 hours after completion |
| Marketing blast | Manual, opt-in only | On demand |

**The past-due list is the highest-value retention feature and it costs one query.** It turns the client
record into revenue without a marketing tool, which is the difference between a scheduling product and a
CRM nobody opens.

---

## 10. Test cases

| # | Case | Expected |
|---|---|---|
| C1 | Book with an email that already exists | The same client record is reused |
| C2 | Book with the same phone but a different email than an existing client | A new client, an admin flag to merge |
| C3 | Two simultaneous bookings, same new email | One client row |
| C4 | Merge two clients | All children re-pointed; the loser anonymised; counts audited |
| C5 | Merge where one has a package | Credits move; the balance is right |
| C6 | Sensitive form answer | Encrypted at rest; masked; the reveal is audited |
| C7 | Check-in with an incomplete required form | Blocked; resend works |
| C8 | Redeem a package credit in checkout | One credit consumed; the ledger row; the total reduces |
| C9 | Refund a visit that used a credit, declining restoration | The credit stays consumed |
| C10 | Expire a package | Unused credits lost; a warning 7 days before |
| C11 | Membership renewal fails 3 times | `cancelled`; the client notified; the credits stop |
| C12 | Gift card partial redemption twice | Balances correct; the ledger complete |
| C13 | Gift card expired | Refused with the date |
| C14 | 3-star review | Never published; private feedback; the business notified |
| C15 | 5-star review published, then unpublished with a reason | Not public; the reason recorded |
| C16 | Waitlist: a slot is released | The oldest match is offered; expiry rolls to the next |
| C17 | Past-due list | Correctly computed from each client's own interval |
| C18 | Client export | Complete JSON + CSV, one download |
| C19 | Anonymise a client with financial history | Contact gone, appointments kept, the report still balances |
| C20 | Search "cruz" with 1,000 clients | Under 200 ms; trigram index used |
