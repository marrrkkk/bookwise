# Accessibility checklist — Phase 8 (policies, communications, sync, /me)

Scope: manage-page policy dialogs (S06, evaluator outcomes), the `/me`
portal (home, appointment detail, account, magic-link forms), the S14
policy settings screen, and the P4 notifications matrix surface.
Evidence: code review against the shipped Phase 8 components, the
`me.spec.ts` public legs (B12/B13/B14-preview dialog text), and the
Phase 2 harness idioms. Manual screen-reader walks remain human items
(P7 family) — nothing below claims a completed SR pass.

| Check | Result | Evidence / note |
|---|---|---|
| Manage cancel dialog amount labels | Pass (code) | Dialog description carries the consequence sentence per outcome kind; the confirm button label carries the amount for fee outcomes (`Cancel and charge $X`), `Cancel and forfeit deposit` for forfeits, plain `Cancel appointment` otherwise (`manage-client.tsx` + the `/me` twin in `appointment-client.tsx`). The amount is never colour/status alone |
| Dialog focus management | Pass (code) | Phase 2 `Dialog` (Radix): focus lands in the dialog on open, `Escape`/backdrop dismiss, focus returns to the trigger; the dialog is dismissible without writing (`Keep appointment`) — B14-preview leg closes it and asserts no state change |
| Policy-violation re-confirm | Pass (code/e2e shape) | A worsened outcome at write time keeps the dialog open on the NEW consequence (`policy_violation` + `newOutcome`) instead of erroring away — the customer re-reads before confirming afresh |
| Reschedule slot picker | Pass (code) | Slots are real `<button>`s in `radiogroup`s with `aria-checked`, grouped by `fieldset`/`legend` per day; alternatives after `slot_taken` are buttons inside a `role="alert"` so the failure and the recovery are announced together (B12 leg) |
| /me magic-link form | Pass (code) | `Field` label linked by id, `autocomplete="email"`, required wired via `aria-required`; the sent state is a `role="status"` region; callback failures (`link-invalid`, `account-not-found`) render as `role="alert"` above the form with the next action named |
| /me portal structure | Pass (code) | Landmarks: one `h1` per page, `section`+`aria-label` for Next/Coming up/Past; appointment rows are links whose text carries service, staff, date/time (in the appointment's zone) and place — no meaning carried by position or colour alone. SR-specific note: lists are soonest-first / most-recent-first in DOM order, so linear reading matches the visual order; a dedicated VoiceOver/NVDA pass over sign-in → portal → reschedule → cancel is owed (human walkthrough) |
| /me account | Pass (code) | Contact fields use `Field`+`autocomplete` (given-name/family-name/email/tel); marketing toggles are labelled `Switch`es; destructive delete is a danger-subtle panel with a typed-confirm input (`autocomplete="off"`, button disabled until the first name matches) — never a single stray click |
| Notifications matrix keyboard | Pass (code, P4) | Matrix toggles/controls are the Phase 2 `Switch`/`Select` primitives (native button semantics, arrow-key select behaviour, visible focus ring tokens); every row action is reachable and operable keyboard-only. No pointer-only drag or hover-revealed controls were added in Phase 8 |
| S14 policy editor | Pass (code) | Every field labelled (`Field` or wrapping `<label>` for fee type/value pairs); fee-type `<select>`s carry `aria-label`s; preview pane is plain text (readable linearly); save outcome announces via `role="status"`/`role="alert"`; the enforcement warning is text, not colour alone |
| Live regions discipline | Pass (code) | Status changes that matter (moved, cancelled, saved, deleted, link sent) use `role="status"`; failures use `role="alert"`. No auto-announcing polling surfaces were added |
| Zoom / reflow | Pass (code) | Portal shells are the booking shell geometry (`max-w-160`, fluid) already proven at 320px/200% in the booking legs (B17/B18); no fixed-width tables introduced |
| Colour contrast | Pass | Phase 2 token matrix both schemes (unchanged tokens) |
| Screen readers | Deferred to human walkthrough | Full VoiceOver/NVDA pass over manage preview→cancel, /me sign-in→portal→account, S14 edit→save is manual (P7 family); semantics above are code-verified, not SR-verified |
| Forced colours | Deferred | Token-only colours; Windows High Contrast pass rides the human walkthrough |

Gate row P4 for Phase 8: satisfied by the code+e2e evidence above;
manual screen-reader and forced-colours items deferred with owners
(P7 family).
