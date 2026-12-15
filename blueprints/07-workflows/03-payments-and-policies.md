# Payments, Deposits and Policy Enforcement

**Status:** Normative · **Owner:** `07-workflows` · **Architecture:** `04-architecture/06-payments.md`

The user-facing side of money. The architecture decides *what is possible*; this document decides *what the
customer and the staff member see and when*.

---

## 1. The three payment modes, as the customer experiences them

The mode comes from the service's `deposit_mode` and the tenant's settings. The customer never chooses it.

### Mode A — `none`

```
Step 4 (details) has no payment section.
Confirmation: "No payment needed today. Please cancel at least 24 hours ahead."
Policy notice: the cancellation rule, without an enforcement sentence,
               because there is nothing to enforce it against.
```

A business without a card on file cannot charge a fee. The software must not imply otherwise — this is the
most important honesty rule in the whole payment design, and it is why the policy copy varies by mode
(`04-architecture/06-payments.md` §3.3).

### Mode B — `save_card` (the default for services ≥ 30 minutes)

```
Step 4 shows, above the card fields:

  ●Hold your appointment
  We'll save your card to hold this booking. Nothing is charged today.
  If you cancel within 24 hours, 50% ($22.50) is charged to this card.

  [card element]

  [Confirm booking]
```

After submitting:

```
The card is saved (SetupIntent confirmed, no charge).
The appointment is confirmed.
The confirmation states: "Card saved •••• 4242. Nothing charged today."
```

### Mode C — `charge_now` (deposit or full prepay)

```
Step 4 shows:

  ●$20 deposit
  A $20 deposit is charged now and taken off your final bill. The remaining $25 is due at your visit.

  [card element]

  [Pay $20 and confirm]
```

After submitting, the appointment is `pending` until the payment succeeds (usually under two seconds). If it
fails, the customer sees the decline and can retry; the slot stays held for the remainder of the window.

### 1.1 Which mode is chosen

| Condition | Mode |
|---|---|
| Service `deposit_mode = 'none'` and tenant `require_card = false` | `none` |
| Service `deposit_mode = 'none'` and tenant `require_card = true` | `save_card` |
| Service `deposit_mode = 'fixed'` / `'percent'` / `'full'` | `charge_now` |
| Client is flagged `requires_deposit` (3+ no-shows) | `charge_now` regardless, with the reason stated |
| Tenant has no `charges_enabled` Stripe account | `none`, with a settings warning |

The client flag override is deliberate: a business's policy for a repeat no-show is not the customer's to
negotiate at the booking screen. The booking page states it plainly: "A deposit is required for this
booking."

---

## 2. Cancellation — the full flow

### 2.1 The preview (a read)

```
GET the appointment + its policy VERSION (not the current policy)
compute:
  hoursUntilStart = start_at - now()
  withinFreeWindow = hoursUntilStart >= policy.free_cancellation_hours
  reschedulesUsed = count of the chain
  instruments = { savedCard: bool, depositPaidMinor }
outcome =
  actor == business          → free
  now >= start_at            → depositPaid ? forfeit_deposit : manual
  !withinFreeWindow          → fee per policy, capped by the instrument, else manual
  reschedulesUsed >= limit   → treated as late
  else                       → free
```

The result drives the dialog's body **exactly**:

| Outcome | Dialog body | Confirm label |
|---|---|---|
| `free` | "Cancelling now is free. The time will be released and the business will be told." | `Cancel appointment` |
| `fee` | "$22.50 (50% of $45) will be charged to the card ending 4242." | `Cancel and charge $22.50` |
| `forfeit_deposit` | "Your $20 deposit won't be refunded." | `Cancel and forfeit deposit` |
| `manual` | "The business's policy asks for 50% ($22.50), but there's no card on file. They may contact you." | `Cancel appointment` |

The confirm label carries the amount. A button that says `Confirm` while a charge is implied is a defect.

### 2.2 The cancellation (a write)

```
BEGIN
  re-load the appointment FOR UPDATE
  re-evaluate the outcome       ← it may have changed since the preview
  if the outcome requires acknowledgement and it was not supplied → abort with 422
  UPDATE appointments SET status='cancelled', cancelled_at=now(),
         cancelled_by=$actor, cancellation_reason=$reason
  INSERT outbox (appointment.cancelled, fee_outcome)
  if fee:
    if depositPaid and outcome = forfeit → mark the deposit as forfeited; no new charge
    else → INSERT payment (kind='late_cancellation_fee', status='requires_payment')
COMMIT
then (async):
  charge the saved method off-session
  webhook updates the payment's status
  email the client with the outcome
  email the business
  revalidate availability
  emit slot.released → waitlist offer
```

### 2.3 The re-evaluation

The outcome at the moment of the write may differ from the preview: the free window may have just closed.
The write re-evaluates and, if the outcome is now worse than what the customer acknowledged, **it aborts**
and returns the new outcome:

```json
{ "error": { "code": "policy_violation",
             "message": "The free cancellation window has just closed.",
             "details": { "new_outcome": { "kind": "fee", "amount_minor": 2250 } } } }
```

The customer is shown the new consequence and asked again. Silently charging the worse amount would be the
single worst thing this product could do.

### 2.4 Charging the fee

| Situation | Behaviour |
|---|---|
| Card on file, charge succeeds | `succeeded`; receipt emailed; the visit (if any) is unaffected |
| Card on file, charge declined | `failed` with the decline reason; the cancellation stands (it already happened); the business is told; the client is flagged |
| Card on file, requires authentication (SCA) | `requires_action`; the business sees a task: "Dana's bank needs to authorise a $22.50 fee. [Send a payment link]" — sending a link is a one-tap action that emails a Stripe-hosted page |
| Deposit forfeited | No new charge; the deposit's payment row gains `metadata.forfeited = true`; the receipt says "deposit retained" |
| No instrument (`manual`) | No charge; an audit row records that the policy was not enforceable |

**Never retried automatically more than once.** A declined fee is not a collection agency.

---

## 3. No-show fees

| Step | Behaviour |
|---|---|
| Marking | Staff marks `no_show` after `end_at` |
| Fee decision | `evaluateNoShow` — same shape as cancellation, using `no_show_fee_type` |
| Auto-charge | If `tenant.auto_charge_no_show_fee` (default **off**): charged immediately. If off: a banner prompt appears for 24 h: "Charge Dana the $45 no-show fee? [Charge] [Waive]" |
| Waive | Sets the outcome to `waived`, records who and when; the client is not flagged for the fee, only for the no-show |
| Charge fails | Same handling as a cancellation fee |
| Undo | A manager may undo the no-show within 24 h; any charged fee is refunded automatically and the client's `no_show_count` is decremented |

The default of *off* is deliberate: charging a card without a human decision is the fastest way to lose a
business's trust in a product, and the norm in the reference products is a manual step.

---

## 4. Checkout (the workspace)

### 4.1 Opening a checkout

Three entry points, all landing on `/app/sales/[id]`:

| Entry | Pre-populated with |
|---|---|
| Appointment drawer → `Complete & pay` | The appointment's service, add-ons, and any deposit already paid |
| The day's closing review → an unpaid appointment | Same |
| Sales → `New sale` | A client picker, then lines |

### 4.2 Building the total

```
lines (each: description, qty, unit price, tax rate)
  ├─ service            ← snapshot price, not the current price
  ├─ add-ons            ← snapshot
  ├─ extra items        ← manual, with a description
  └─ deposit applied    ← negative, from the existing payment row
discount                ← code or manual, allocated across lines
tax                     ← tenant mode (inclusive/exclusive), on the discounted base
tip                     ← 0 / 10% / 15% / 20% / custom currency amount
────────────────────────
total
```

Every change recomputes locally with `lib/domain/money` and shows the new total immediately. The server
recomputes on finalisation and **refuses if the client's total differs** — the client is a convenience, the
server is the truth.

### 4.3 The tip

| Rule | Detail |
|---|---|
| Presets | None, 10%, 15%, 20%, and a custom amount |
| Base | The pre-tax subtotal after discount. Configurable per tenant (`tip_on_total`, default off) |
| Entry | The preset buttons set the amount; the custom field allows any amount, including zero |
| Display | The chosen amount is shown in currency, not as a percentage, so there is no ambiguity about what will be charged |
| Cash tips | Recorded as part of the payment; the tip's payment method follows the visit's |

### 4.4 Payment methods

| Method | Behaviour |
|---|---|
| Card on file | Charges the saved method; `requires_action` handled inline |
| New card | Stripe Elements; may save for future |
| Card terminal (in person) | Recorded as manual with an optional reference; the tenant's own terminal does the charging |
| Cash | Recorded immediately as `succeeded`, `provider='manual'`, `recorded_by` |
| Other (bank transfer, voucher) | Recorded with a free-text reference |
| Package credit | Applied before any money; consumes a credit; the ledger records it |
| Gift card | Applied as a partial payment; the balance is decremented |

A visit can be split across methods: a gift card plus cash plus a card. The remainder after each application
is shown, and the final payment cannot exceed it.

### 4.5 Finalising

```
BEGIN
  re-load the visit FOR UPDATE, assert status = 'open'
  recompute totals server-side
  if client totals differ → abort 409 with the server's totals
  re-check package/gift-card balances under lock
  INSERT invoice (sequence allocated under a row lock)
  UPDATE visit SET status='finalised', finalised_at=now()
  INSERT payment rows for anything taken now
COMMIT
then: receipt email, materialised view refresh, webhook, appointment.status='completed'
```

The invoice number is allocated inside this transaction, so a gap is impossible unless the transaction
aborts — which produces no invoice at all, which is the correct outcome.

### 4.6 Refunds

```
Sales → the visit → Refund
  → dialog: amount (default: the full remaining), reason, and whether to restore package credits
  → consequence stated: "Returns to the card ending 4242 in 5–10 business days."
  → on confirm: Stripe refund (or a manual record for cash), a refund row, the visit status updated
  → the receipt email states the refund
```

Automatic restoration of package credits is offered but not assumed. A refunded visit may have legitimately
consumed a credit (the client attended and then complained about the price), and silently restoring it would
give away a credit.

---

## 5. The financial record the business can trust

| Question an owner asks | Where the answer comes from |
|---|---|
| What did I take today? | `visits` finalised today, by method, from `/app/insights` or the closing review |
| Why is my Stripe balance different? | `/app/insights/payouts` — per payout, per payment, with the fee breakdown |
| Did that refund come out of my account? | The refund row links to the payment and the payout |
| How much am I owed in deposits for future appointments? | Deposits taken on appointments not yet completed |
| Who owes me a no-show fee that failed? | Payments with `kind='no_show_fee'` and `status='failed'` |
| What did I charge in tax last quarter? | `Σ visit.tax_minor` for the period, from the materialised view |

Every one of these is a query over immutable rows. None of them is computed by reading a "current price".

---

## 6. Failure modes specific to money

| Failure | Customer sees | Business sees | System does |
|---|---|---|---|
| Card declined at booking (charge_now) | The decline message, `Try another card`, the slot still held | — | The appointment stays `pending` with the hold |
| Card declined at booking (save_card) | The decline, `Try another card` | — | No appointment yet (the card must save) |
| 3-D Secure required | The bank's page, then the confirmation | — | The `requires_action` state resolves inline |
| Payment succeeds, the appointment insert failed | — | — | The orphan sweep refunds it and logs an incident |
| Deposit succeeded but the customer closed the tab | The confirmation email lands; the appointment is `pending` → `confirmed` on the webhook | The booking appears | The customer returning sees "you have a booking" via the manage link |
| Fee charge declines | Nothing (they cancelled) | A banner with the amount and a `Send a payment link` action | A `failed` payment row |
| Refund initiated, Stripe errors | "We couldn't process the refund. Reference …" | The same | A `failed` refund row; a retry action |
| Tenant's Stripe account restricted | Payment-requiring flows disabled with "This business can't take payments right now" | The exact `requirements` from Stripe | `charges_enabled = false` |
| Currency mismatch on connect | — | Refused at connection time with the reason | — |

---

## 7. Test cases

| # | Case | Expected |
|---|---|---|
| P1 | Deposit: booking, payment, confirmation | `pending` → `confirmed`; the deposit is visible in checkout as an applied line |
| P2 | Deposit: payment abandoned | The appointment expires; the slot returns; no charge |
| P3 | `save_card`: nothing charged | Stripe shows a SetupIntent, no PaymentIntent |
| P4 | Cancel inside the free window with a card | The dialog states the fee; the confirm label carries the amount; the charge is `succeeded` |
| P5 | Cancel inside the window without a card | The dialog says the business may contact them; no charge; the audit records `manual` |
| P6 | Free window closes between the preview and the confirm | 422 with the new outcome; the customer is asked again |
| P7 | No-show with auto-charge off | A prompt, not a charge |
| P8 | No-show undo | Status restored; the fee refunded |
| P9 | Checkout with a tip | The tip is not taxed; the total matches |
| P10 | Checkout with a gift card + cash | Two payment rows; the balance decremented by the transaction |
| P11 | Checkout where the client's total differs from the server's | 409 with the server's totals; nothing is written |
| P12 | Two checkouts for the same visit, concurrently | One succeeds; the other gets 409 |
| P13 | Refund a package visit, accepting restoration | The credit returns; the ledger records it |
| P14 | Fee charge declined | `failed` row; the business is told; the cancellation stands |
| P15 | Invoice numbering under 20 concurrent checkouts | No duplicates, no gaps |
| P16 | Tax inclusive and exclusive on the same visit's lines | The total is correct per the tenant's mode |
| P17 | Manual (cash) payment | `succeeded`, appears in the shift report |
| P18 | Payout reconciliation | Every succeeded card payment maps to a payout; the report's sum equals the payouts' sum |
