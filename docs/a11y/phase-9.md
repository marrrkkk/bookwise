# Accessibility checklist — Phase 9 (commerce)

Scope: S09 checkout (`/app/sales/[id]`), the S04/S05 booking payment
reveal (charge_now / save_card), the appointment-drawer fee prompt +
Complete & pay, and the S16 Connect settings screen. Evidence: code
review against the shipped M4/M5/M6 components and the M7 e2e scout
(`tests/e2e/checkout.spec.ts`, drawer→paid cash leg). The Stripe
PaymentElement renders inside Stripe's own iframes — its internal
fields are Stripe-labelled; what Bookwise owns is the container,
the surrounding copy, and every error/totals announcement below.
Manual screen-reader walks remain human items (P7 family) — nothing
below claims a completed SR pass.

| Check | Result | Evidence / note |
|---|---|---|
| Totals live region | Pass (code) | Checkout totals `<dl>` carries `aria-live="polite"` + `aria-label="Visit totals"` (`checkout-client.tsx`): line/discount/tip edits announce the new subtotal/discount/tax/tip/total without a network round trip (client preview via the shared pure money domain) |
| Amount carried in labels | Pass (code) | The pay button label carries the amount — `Complete payment $45` at checkout, `Pay $20 and confirm` for charge_now, `Confirm booking` for save_card (nothing charged, per arch §3.3 copy); a button that implies a charge never reads bare `Confirm` |
| Payment element container | Pass (code) | Checkout new-card container is `aria-label="New card details"`; the booking reveal container itself is unlabelled but sits under the mandatory consent/deposit copy block (arch §3.3 sentences) and the summary-bar button names the amount — Stripe's iframe fields carry their own labels |
| Card error mapping | Pass (code) | Booking declines render as `role="alert"` text under the element (`paymentError`), mapped from Stripe's `card_error` to a plain-language decline + retry on a new intent (same session); checkout card failures surface through the same alert pattern. No meaning is carried by colour or by the raw provider code alone |
| Server-total mismatch (409) | Pass (code) | A tampered/drifted client total reopens the conversation in place: danger `Alert` spells out server subtotal/discount/tax/tip/total in text ("Nothing was written") with a labelled `Reload with the updated total` button — never a silent correction |
| Fee prompt (drawer) | Pass (code) | Ruling 8 banner (`data-testid="drawer-fee-prompt"`): the amount and client first name are in the text; Charge/Waive are real buttons with amount-bearing labels (`Charge $X`/`Waive`); waive writes audit, charge enqueues — both reachable keyboard-only inside the Phase 2 `Dialog` (focus in/out, Escape dismisses without writing) |
| Drawer Complete & pay | Pass (code/e2e shape) | `drawer-complete-and-pay` button renders only when the completed transition is permitted and unblocked; the block reason, when any, renders as text under the transitions (not colour alone) |
| Tender controls | Pass (code) | Method/Card/Reference/Amount are `Field`-labelled selects/inputs (`getByLabel('Method')` drives the e2e cash leg); tender remove buttons carry `aria-label="Remove this payment"`; overpayment warning is a text `Alert` naming the excess amount |
| Connect settings (S16) | Pass (code) | Requirements render as a verbatim text list (never colour-only badges); reduced-capabilities explanation is plain text; the Connect action is a real link/button with the consequence stated |
| Sales list semantics | Pass (code) | Status is a text `Badge` (Open/Finalised/…), shift totals are `<dl>` term/definition pairs, rows are links whose text carries date/client/status/invoice/total — linear reading order matches visual order |
| Live-region discipline | Pass (code) | Paid outcome announces via the success `Alert` (`Paid — invoice …`); failures via danger alerts; the totals polite region is the only auto-announcing surface — no polling announcements added |
| Zoom / reflow | Pass (code) | Checkout is single-column at 390px (S09 spec); booking payment reveal stacks above the sticky summary bar; no fixed-width tables in the new surfaces |
| Colour contrast | Pass | Phase 2 token matrix both schemes (unchanged tokens) |
| Screen readers | Deferred to human walkthrough | Full VoiceOver/NVDA pass over booking pay-first → decline → retry, save-card consent, checkout tenders/totals live region, and drawer fee prompt is manual (P7 family); semantics above are code-verified, not SR-verified. The 45s usability timing (`checkout.spec.ts`, soft-assert logged) is a pointer-speed budget, not an SR claim |
| Forced colours | Deferred | Token-only colours; Windows High Contrast pass rides the human walkthrough |

Gate row P4 for Phase 9: satisfied by the code+e2e evidence above;
manual screen-reader and forced-colours items deferred with owners
(P7 family).
