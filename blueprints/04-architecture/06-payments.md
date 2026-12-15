# Payments and Money

**Status:** Normative · **Owner:** `04-architecture` · **Evidence:** `[S-13]` `[S-17]` `[S-18]` `[S-19]` · **ADR:** 0009

---

## 1. Money model

### 1.1 The type

```ts
// lib/domain/money
export type Money = { readonly amountMinor: number; readonly currency: CurrencyCode };
```

| Rule | Reason |
|---|---|
| Integer minor units only | `0.1 + 0.2` must never appear in a total |
| Currency travels with the amount | A number without a currency is not money |
| No arithmetic outside `lib/domain/money` | Rounding and tax rules live in one place |
| Branded type (`Money`) so a plain `number` cannot be passed where money is expected | Type-level protection |
| `Intl.NumberFormat` for display, in `lib/format/money.ts` only | Locale and symbol placement handled once |

### 1.2 Rounding

| Rule | Value |
|---|---|
| Tax rounding | Computed on the **total taxable base**, not per line; `half-up` on the half-unit |
| Discount allocation | Allocated proportionally across lines, with the remainder assigned to the largest line, so lines always sum exactly to the total |
| Tip | Never taxed |
| Display | Two decimals when the minor unit is non-zero; whole units otherwise (`$45`, `$45.50`) — decided by the formatter, not the component |

A property-based test generates random line sets and asserts `Σ(lines) − discount + tax + tip == total`
with no drift over 10,000 cases (`08-quality/02-test-matrix.md` §5).

---

## 2. Stripe Connect model

### 2.1 Who is who

| Party | Stripe object | Owns |
|---|---|---|
| Bookwise | Platform | The application, the fee |
| Tenant | **Connected account** (Express) | Their money, their statement descriptor, their payouts |
| Client | Customer (per tenant) | A saved payment method |

**Bookwise never holds funds.** Every charge is a **direct charge** on the connected account, with an
optional application fee — the standard SaaS pattern from `[S-18]`. This is a legal posture, not a
technical preference: holding funds makes Bookwise a money transmitter.

### 2.2 Onboarding

```
Settings → Payments → "Connect a Stripe account"
  → create connected account (type: express, country from tenant, capabilities: card_payments, transfers)
  → account link (hosted) → tenant completes on Stripe
  → webhook account.updated → mark charges_enabled / payouts_enabled
  → until charges_enabled: booking flows that require payment are disabled with an explanation,
    and the settings page shows exactly which requirements Stripe is waiting for
```

The **dashboard type is immutable** (`[S-18]`): Express is chosen at creation. Changing it later would
require a new account, so it is a documented, permanent decision.

### 2.3 Fees

| Model | Implementation |
|---|---|
| Bookwise subscription | Billing separate from Connect; charged to a platform customer, not a connected account |
| Optional per-transaction fee (future) | `application_fee_amount` on the direct charge |

v1 uses the subscription only; the transaction fee is not enabled, and the code path exists behind a flag.

---

## 3. The deposit and no-show design (constrained by card-network reality)

This section exists because the naive design is impossible, and the impossibility is documented in
`[S-13]`.

### 3.1 The constraint

A card authorization for an online, customer-initiated payment is valid for **about 7 days** (Visa: 4 days
18 hours; Mastercard/Amex/Discover: 7 days). Only **some** payment methods support separate authorisation
and capture; a partial capture forfeits the remainder; there is only one capture on most authorised
payments.

Therefore: **you cannot hold an authorization from the moment of booking until a visit three weeks later.**

### 3.2 The two modes, and only two

| Mode | What happens at booking | What happens at cancellation / no-show | Instrument |
|---|---|---|---|
| **`save_card`** (default for services ≥ 30 min and for tenants without deposits) | A **SetupIntent** is created; the method is saved; **nothing is charged**. The UI says so, in those words | An **off-session PaymentIntent** charges the saved method, at the amount the policy states | `payment_methods` row + Stripe customer |
| **`charge_now`** (deposit or full prepay) | A **PaymentIntent** for the deposit/prepay amount is charged immediately; `capture_method: automatic` | The deposit is forfeited, or a fee is charged against the saved method for the remainder | `payments` row, `kind='deposit'｜'prepayment'` |

**Forbidden third mode:** "we hold an authorization until your appointment". It cannot work, and a product
that implies it is lying to its users.

### 3.3 What the UI must say

| Mode | Booking page copy (mandatory) | Policy notice copy (mandatory) |
|---|---|---|
| `save_card` | "We'll save your card to hold your appointment. **Nothing is charged now.**" | "If you cancel within 24 hours, 50% ($30) is charged to that card." |
| `charge_now` | "A $20 deposit is charged now and taken off your final bill." | "Deposits are non-refundable within 24 hours of the appointment." |
| `none` | "No card needed. Please cancel at least 24 hours ahead." | "Cancellations within 24 hours may be charged at the business's discretion." — and then the business **cannot** enforce it, which the settings page states plainly |

### 3.4 SetupIntent and off-session charging

```
At booking (save_card):
  1. get or create Stripe customer for (tenant, client)
  2. create SetupIntent (usage: off_session)
  3. render PaymentElement / confirm in the browser
  4. webhook setup_intent.succeeded → store payment_methods row
  5. appointment.confirmed

At a no-show fee:
  1. load the saved payment method
  2. create PaymentIntent amount = fee, customer, payment_method, off_session: true, confirm: true
  3. if it requires action → notify the business: "the card needs authentication; the fee was not charged"
  4. if it succeeds → payment row (kind='no_show_fee'), notification, receipt
```

Off-session charges fail for reasons outside our control (expired card, bank decline, SCA requirement).
The product must handle that as a normal outcome, not an exception: the fee is recorded as
`failed` with a reason, the business is told, and the client is flagged. Never retried in a loop.

---

## 4. Payment state machine

```
                      ┌──────────────┐
                      │ requires_    │  (created, awaiting client action)
                      │ payment      │
                      └──────┬───────┘
                             │ client submits
                             ▼
                      ┌──────────────┐   provider error    ┌──────────┐
                      │  processing  ├────────────────────▶│  failed  │
                      └──────┬───────┘                     └────┬─────┘
                             │ webhook: succeeded                │ retried by client
                             ▼                                   └──▶ requires_payment (new row)
                      ┌──────────────┐
                      │  succeeded   │
                      └──────┬───────┘
                 ┌───────────┴────────────┐
                 ▼                        ▼
          ┌──────────────┐        ┌────────────────────┐
          │   refunded   │        │ partially_refunded │
          └──────────────┘        └────────────────────┘
```

| Rule | Reason |
|---|---|
| The webhook is the source of truth for `succeeded` | The browser can close; the redirect can fail |
| A payment row is never edited after `succeeded` | Financial records are append-only; corrections are `Refund` rows |
| `failed` is terminal; a retry creates a new row | Preserves the audit trail and makes reporting honest |
| Every payment carries `provider_payment_intent_id`, unique | Reconciliation |

---

## 5. The checkout flow

```
POST /app/sales/[appointmentId]  (server action: completeCheckout)
  1. assert capability 'sale:write', the appointment is in_progress or confirmed, and belongs to the tenant
  2. BEGIN
  3. build lines from: the appointment's service (snapshot price), selected add-ons,
     manually added items, package credit applications, gift card applications, discounts
  4. compute: subtotal, discount, tax (tenant mode), tip, total  (all Money)
  5. INSERT visit (status 'open'), visit_lines
  6. deduct package credits / gift card balances (ledger rows, with balances re-checked under lock)
  7. INSERT payment for any amount taken now (card/cash/other), kind='balance', status='succeeded'
     for cash/terminal (recorded, not processed), or 'processing' for a card charge
  8. if total is 0 after credits: no payment row; the visit is finalised immediately
  9. COMMIT
 10. if a card charge is needed: create the PaymentIntent, confirm it; the webhook finalises
 11. emit visit.finalised (or payment.succeeded → which emits visit.finalised) → receipt, report refresh
```

**Deposit handling:** a deposit already paid is shown as a line with a negative amount
(`Deposit paid −$20.00`) sourced from the existing `payments` row linked to the appointment; it is not
recomputed, so it cannot drift.

### 5.1 Cash and manual payments

A cash business must be able to close a visit with no processor. Cash and "other" payments are recorded as
`succeeded` with `provider='manual'`, `recorded_by`, and `amount_minor`. They never touch Stripe. They
appear in the shift report alongside card payments, which is the point.

### 5.2 Invoice numbering

| Rule | Value |
|---|---|
| Format | `{tenant_prefix}-{year}-{sequence}` e.g. `ACME-2026-00417` |
| Sequence | Per tenant, per year, gap-free within a year, allocated inside the checkout transaction |
| Immutability | A finalised invoice's lines and numbers never change. A correction creates a credit note |
| Delivery | PDF generated on demand from the stored data (not stored as the source of truth) |

---

## 6. Refunds

```
refund(paymentId, amountMinor, reason)
  1. assert capability 'sale:refund' (owner, manager)
  2. amountMinor <= payment.amountMinor - alreadyRefunded
  3. Stripe refund on the connected account, or a manual refund record for cash
  4. INSERT refund row (append-only)
  5. if the payment was for a visit: update visit status to refunded / partially_refunded
  6. if the visit used package credits or gift card balance, offer to restore them (explicit choice,
     not automatic — a refunded visit may still have consumed a package credit legitimately)
  7. emit refund.created → notification, report refresh
```

The dialog states: amount, destination (original method), estimated arrival (5–10 business days for cards),
and whether credits are restored.

---

## 7. Policy evaluation — the money-relevant rules

`previewCancellation(appointmentId)` and `cancel(appointmentId)` both call the same pure function.

```ts
type CancellationOutcome =
  | { kind: 'free' }
  | { kind: 'fee'; amountMinor: number; instrument: 'saved_card' | 'deposit' }
  | { kind: 'forfeit_deposit'; amountMinor: number }
  | { kind: 'manual'; note: string };   // policy says "at the business's discretion"

function evaluateCancellation(a: Appointment, p: Policy, now: Instant, ctx: {
  savedCard: boolean; depositPaidMinor: number; reschedulesUsed: number;
}): CancellationOutcome;
```

| Condition (checked in order) | Outcome |
|---|---|
| `actor = 'tenant'` (the business cancels) | Always `free`; the business pays the consequence |
| now ≥ start | `forfeit_deposit` if a deposit exists, else `manual` |
| now > start − free_window | Late: apply `late_cancellation_fee_type` (`none` → `free`, `fixed` → `fee(fixed)`, `percent` → `fee(percent × price, capped)`, `full` → `fee(price)`), capped by what can be enforced |
| `reschedulesUsed >= reschedule_limit` | Treated as late cancellation |
| Before the free window | `free` |

**The cap:** a fee can only be charged if there is an instrument. If there is no saved card and no deposit,
the outcome is `manual` — the policy is stated to the client but the software cannot enforce it. The
settings page warns the business about this, and the booking page's policy copy omits the enforcement
sentence in that case rather than implying a charge that cannot happen.

### 7.1 Policy versioning

```
cancellation_policies (id, tenant_id, version, free_cancellation_hours, late_fee_type, late_fee_value,
                       no_show_fee_type, no_show_fee_value, reschedule_limit, reschedule_min_hours,
                       effective_from, created_by, created_at)
```

- Editing a policy **creates a new version** with `effective_from = now()`. It never updates a row.
- `appointments.policy_version_id` is set at creation from the version in force at that moment.
- `appointments.policy_agreement` records `{ version_id, accepted_at, ip, user_agent, terms_hash }`
  where `terms_hash` is the SHA-256 of the rendered policy text shown to the client. This is the evidence
  that the client agreed to *that* wording.
- The policy page a client opens from their confirmation renders **their version**, not the current one.

This is a legal requirement in several jurisdictions and a trust requirement everywhere.

---

## 8. Reconciliation

| Job | Frequency | What it does |
|---|---|---|
| `payments.reconcile` | Daily 03:00 tenant-local | For each Stripe `balance_transaction` in the window, assert a matching `payments` row; for each `succeeded` payment newer than 24 h without a Stripe object, flag |
| `payments.orphans` | Hourly | A `PaymentIntent` succeeded with no `appointment_id` or `visit_id` → create an ops task; if it has metadata `appointment_ref`, complete the booking; else refund |
| `payouts.sync` | Daily | Pull payouts from Stripe; attach the payout id to each payment; produce the payout report |
| `holds.expire` | Every 60 s | Delete expired holds |
| `appointments.expire_pending` | Every 10 min | `pending` appointments past their hold window with no payment → cancel, release the slot |

The orphan sweep is the defence against the classic failure: money taken, booking lost. It is the reason
every PaymentIntent carries `metadata: { tenant_id, appointment_ref, visit_ref }` at creation.

---

## 9. Reporting inputs

Payments and visits produce these facts, which `07-workflows/07-reporting.md` consumes:

| Fact | Source |
|---|---|
| Gross revenue | Σ `visit.total_minor` where status ∈ (`finalised`) |
| Tax collected | Σ `visit.tax_minor` |
| Tips | Σ `visit.tip_minor` |
| Discounts | Σ `visit.discount_minor` |
| Refunds | Σ `refund.amount_minor` |
| Net revenue | gross − refunds |
| Payout | Σ payments by `payout_id` |
| Fees | Σ payments where `kind ∈ ('late_cancellation_fee','no_show_fee')` |
| Deposits outstanding | Σ `deposit` payments for appointments not yet completed |

Every figure is derived from immutable rows. No report edits a number, and no report reads a "current
price" — it reads snapshots. This is why a price change cannot retroactively alter last month's revenue.

---

## 10. Failure modes and what the product does

| Failure | Product behaviour |
|---|---|
| Stripe down during booking (charge mode) | The appointment is created as `pending`; the UI says "we couldn't reach the payment provider — your slot is held for 10 minutes". A retry succeeds or the appointment expires |
| Webhook never arrives | The reconcile job finds the succeeded PaymentIntent by metadata and completes the booking |
| Webhook arrives twice | Idempotent: the payment row is keyed on `provider_payment_intent_id`; the second event is a no-op |
| Card declined at booking | Appointment not created if `charge_now`; created as `pending` if `save_card` failed to save (a saved card is required in that mode, so the booking cannot proceed — the UI offers to continue with no card only if the tenant allows it) |
| Off-session fee declined | Fee recorded `failed`; the business is told and the client is flagged |
| Tenant's account restricted by Stripe | `charges_enabled = false` → payment-requiring flows disabled with the reason, from `account.updated` |
| Dispute / chargeback | Stripe webhook `charge.dispute.created` → ops task, appointment flagged, notification to the tenant |
| Currency mismatch | Prevented: the tenant's currency is fixed at first payment; a Stripe account with another currency cannot be connected |
