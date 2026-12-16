# Bookwise Phase 11 — Packages, Memberships, Gift Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: post-implementation verification via CI/codespace (no review gates per user instruction 15 Dec 2026).

**Goal:** Phase 11 (`01-phases.md` Phase 11): packages + ledger, memberships + renewal/dunning, gift cards, discount-code CRUD UI; checkout redemption for all three under lock in the Phase 9 finalise tx. Gate: matrix §5 (`money-13`, `money-14` + money-12 leg), C5/C8–C13 (C9/C10 here per Phase 8 Ruling 2), P10/P13.

**Architecture:** `lib/domain/packages|memberships|giftcards/` beside Phase 9 `lib/domain/payments/` (checkout finalise gains balance re-checks + redemption lines) → settings CRUD UIs + checkout payment-panel extensions + public gift-card balance page. Feature flags table ships HERE (0044) — memberships opt-in per tenant via `memberships` flag (Phase 12 ops toggles same table).

**Tech Stack:** As shipped through Phase 10. No new deps (Stripe subscriptions via Phase 9 port extension).

**Spec:** `09-delivery/01-phases.md` Phase 11; `07-workflows/06-clients-crm-and-retention.md` §4–6 + §10 C5/C8–C13; `03-payments-and-policies.md` §4.4–4.6 P10/P13; `08-state-machines.md` §6; `05-data/03-schema-features.sql` 0012 slice (packages/memberships/gift DDL); matrix §5 m12–m14.

## Global Constraints

- Phase 0–10 constraints bind. Balances NEVER go negative (DB checks + lock re-checks in finalise); every delta writes a ledger row in the same tx.
- Redemption re-checks balances under row lock inside finalise (Phase 9 tx) — client preview is advisory only.

## Rulings

1. **Migration numbering:** 0044 (0012 slice remainder) — after Phase 9 (0040/0041), Phase 10 (0042).
2. **Membership credits are a separate counter**, NOT package purchases: `membership_subscriptions.credits_remaining` decremented directly at redemption (ledger row in `package_ledger`?? FK is purchase-only → membership consumption recorded as visit_line kind `membership_credit` + payments metadata; package_ledger untouched). Renewal grants reset credits_remaining to credits_per_period (no carry-over unless blueprint says — READ §5 text at implementation; default reset-not-carry documented). `discount_bps` membership discount applies AFTER credit redemption on remaining money lines (stacking order: credit → discount code → membership discount → tax → tip).
3. **Package restore on visit refund:** explicit staff choice (money-14). Restoring into an EXPIRED purchase is refused with message (credit lost — ruling vs silent extend). Partial visit refund: credit restored whole (1 credit = 1 service, all-or-nothing).
4. **Gift-card codes stored hashed:** `code_hash` = SHA-256(normalised code) hex, unique (tenant_id, code_hash); plaintext shown once at issuance; `code_last4` kept for display. Deviation from blueprint plaintext citext (bearer-instrument leak) — documented. Balance lookup by hash from public page (code → hash → balance/expiry only, no PII).
5. **Gift expiry:** expired balance remains liability-visible in reporting (M26 counts expired-unredeemed until write-off — Phase 12 accounting out of scope; balance page shows 'Expired {date}' C13).
6. **Feature flags ship in 0044** (`feature_flags(tenant_id, flag, is_enabled)` PK(tenant,flag)); memberships gated by flag 'memberships' (default off; settings/packages page toggle for owner when enabling first membership — self-service tenant toggle in Phase 11, ops toggle Phase 12 same table).
7. **Merge (C5):** extend Phase 7 merge registry: package_purchases.client_id re-pointed (ledger follows purchase FK ✓), membership_subscriptions.client_id re-pointed (unique partial constraint: if keeper already has active subscription to same membership → merge REFUSED with conflict message (documented edge)), gift_cards purchased_by/recipient_client_id: recipient re-pointed; purchased_by left (historical).
8. **Membership renewal:** Stripe subscription on connected account via port (`createSubscription`, `cancelSubscription(atPeriodEnd)`); `membership.renew` hourly job reconciles: period rollover → grant credits + invoice webhook drives past_due/cancelled states (invoice.payment_failed → past_due + failures++; payment succeeded → active + failures reset; 3 failures → cancelled via webhook handler in payments webhook router extension). Pause = cancel_at_period_end semantics off → immediate pause flag pauses charges?? Stripe pause_collection — port method `pauseSubscription`; credits stop while paused (no grants).
9. **Liability figures (Phase 10 M26/M27):** catalogue entries activate when tables land (reporting loaders read balances live; MV inclusion Phase 13 if needed).

## Review Focus

- Finalise lock order: visit → package purchase → membership subscription → gift card (consistent order everywhere; deadlock = 409 retryable mapping exists).
- Ledger append-only triggers (0036/0044): balance counters are DERIVED caches — trigger or domain must keep `credits_used`/`balance_minor` consistent with ledger sums; choose domain-maintained counters inside same tx as ledger insert (trigger only blocks updates/deletes).
- Public gift-card page: no tenant enumeration (404 generic), rate-limit by code attempts via simple in-process counter (documented; DB rate_limits Phase 12).

---

### Task V1: Migration 0044 + packages domain

**Files:**
- Create: `supabase/migrations/0044_packages_memberships_gifts.sql` — verbatim DDL (03-schema-features 0012 remainder READ FULLY): packages, package_purchases (credits_used<=total CK), package_ledger (append-only trigger per 06-triggers), memberships, membership_status enum, membership_subscriptions (unique partial active), gift_cards (ADAPTED: code_hash unique instead of plaintext code per Ruling 4 — columns: code_hash text, code_last4 text, initial/balance CKs), gift_card_transactions (append-only trigger), feature_flags; RLS generator calls per 04 (READ: packages service caps? purchases/clients caps — follow 04 text) + touch triggers.
- Create: `lib/domain/packages/packages.ts` — CRUD package defs (archive not delete), `sellPackage(ctx, {packageId, clientId, payment: {method:'card'|'cash'|'other', amountMinor}})` (charges via payments row kind 'package_purchase' — card via Stripe port PI on connected account or manual record; creates purchase + ledger 'purchase' +delta credits_total, expires_at = now + expires_after_days), `redeemPreview(ctx, {clientId, serviceId})` (eligible purchases desc expiry), `consumePackageCredit(ctx, purchaseId)` (lock, balance re-check, ledger 'redeem' −1, credits_used++), `restorePackageCredit(ctx, {purchaseId, visitId})` (explicit-choice only; expired → CONFLICT 'expired'; ledger 'refund' +1, credits_used−− floor 0), `expirePurchases(ctx)` job fn (mark expired: purchases past expires_at with credits left → ledger 'expire' −remaining, credits_used=total), `warnExpiring` handled by job email (Phase 8 templates kind?? no template kind for package expiry — use announcement? NO: Phase 11 ruling: warning via notification template 'booking_reminder'?? — skip email; in-app: client detail badge + /me list (document C10 email leg deferred to template addition Phase 12) — C10 gate leg = expiry job + warning flag on client record (computed) ✓.
- Modify: `lib/domain/clients/merge.ts` registry += package_purchases + membership_subscriptions (Ruling 7 conflict refusal) + gift_cards recipient re-point.
- Test: `tests/integration/packages.test.ts` — sell→redeem (C8: ledger row + total reduces in checkout preview compute), money-13 (concurrent consume ×2 same credit → one ok, balance never negative), C10 (expire job: ledger expire row, used=total, preview excludes), C5 merge moves purchase balance (extend clients merge test or new leg here), expired purchase redeem refused.

### Task V2: Memberships domain + renewal job

**Files:**
- Create: `lib/domain/packages/memberships.ts` — CRUD memberships (archive), `enrolMembership(ctx, {membershipId, clientId})` (flag gate 'memberships' enabled check via feature_flags read; Stripe subscription create via port (metadata), subscription row active, period_end from Stripe, credits_remaining=credits_per_period (first grant at enrol), ledger?? none per Ruling 2 — audit_log 'membership.enrolled'), `pauseMembership`/`resumeMembership`/`cancelMembership(immediate?)` (cancel_at_period_end default true; business-immediate option), `applyMembershipWebhookEvent(ctx, event)` (invoice.payment_failed → past_due failures++ (≥3 → cancelled + client notified (notification delivery to client email template booking_cancelled?? — use audit + email via template kind 'announcement'? Phase 8 templates closed set — ruling: membership events email via template kinds mapped: past_due→'booking_cancelled' inappropriate... Phase 11 adds template kind? Enum is DB check constraint from 0035 — adding kind needs migration ALTER enum/check in 0044: ADD 'membership_past_due' + 'membership_cancelled' to notification event check (documented extension).), `renewMembershipsDue(ctx)` job fn (period_end passed && active → reset credits for new period + Stripe subscription already charges automatically (subscription billing by Stripe) — job grants credits when invoice.paid/period rollover webhook arrives OR hourly reconcile: if now>current_period_end && active → advance period, reset credits, audit; failures handled by webhook)).
- Modify: Stripe port (lib/domain/payments/port.ts + fake + real): createSubscription/cancelSubscription/pauseSubscription methods (real impl via SDK subscriptions API on connected account).
- Modify: webhook router (Phase 9 M7 file): route invoice.payment_failed/invoice.paid/customer.subscription.deleted → applyMembershipWebhookEvent.
- Test: `tests/integration/memberships.test.ts` — enrol grants credits + flag gate (disabled flag → enrol refused), C11 (3 failed invoices → cancelled, credits stop (redeem refused), client delivery queued), pause stops grants, cancel_at_period_end keeps credits until period end then stops, discount_bps auto-line in checkout preview compute (unit-ish integration via computeTotals extension — membership discount applied in visits compute (M4 below)).

### Task V3: Gift cards domain + public balance

**Files:**
- Create: `lib/domain/packages/giftcards.ts` — `issueGiftCard(ctx, {amountMinor, recipientClientId?, expiresAt?})` (generate code XXXX-XXXX-XXXX from crypto random alphabet unambiguous, store hash+last4, ledger 'issue' +amount, returns plaintext code ONCE), `getGiftCardBalance(ctx, code)` member read, `redeemGiftCard(ctx, {code, amountMinor, visitId})` (lock by hash, checks: active, not expired (error w/ expiry date C13), balance ≥ amount (partial allowed → balance −= amount, ledger 'redeem' −amount, balance_after), `restoreGiftCard(ctx, {transactionId})` (refund restore +amount bounded by initial CK — if balance+amount>initial → restore partial to cap w/ note), `adjustGiftCard(ctx, {cardId, deltaMinor, reason})` (ledger 'adjust', balance bounds), `lookupPublicBalance(tenantSlug, code)` (privileged read by hash: {balanceMinor, currency, expiresAt, isExpired} — no PII; rate-limit counter in-process per tenant+ip hash).
- Test: `tests/integration/giftcards.test.ts` — C12 (partial redeem twice balances+ledger complete), C13 (expired refused w/ date in error), issue code format/uniqueness, adjust w/ reason audit ledger, public lookup wrong code → null generic.

### Task V4: Checkout integration + settings UI + gate

**Files:**
- Modify: `lib/domain/payments/visits.ts` finalise: payment methods add package_credit (consume under lock, line kind package_credit negative), gift_card (redeem under lock, payment row provider manual? gift redemption is not Stripe — payments row method gift_card status succeeded recorded at finalise (balance decremented in redemption fn same tx)), membership_credit line (decrement subscription credits), membership discount_bps auto-line (before tax), discount code CRUD validation already Phase 9 compute. Refund flow: restore choice param (restorePackageCredit/restoreGiftCard explicit booleans per tender) — money-14/P13/C9 legs.
- UI: `/app/settings/packages/page.tsx` (packages CRUD + memberships CRUD + flag toggle + sell-from-client-record button on client detail (additive: client-detail actions 'Sell package' dialog → sellPackageAction)), `/app/settings/gift-cards/page.tsx` (issue w/ code reveal-once dialog, list w/ balances, adjust), `/app/settings/discounts/page.tsx` (CRUD codes), checkout extensions (S09 payment panel: package credit apply (eligible list), gift card code input + apply (balance preview), membership badge auto-discount line), public `/b/[slug]/gift-card/page.tsx` (code entry → balance/expiry display, generic errors).
- Handlers+loaders+wrappers per module (settings caps: packages/discounts service:write? READ 04 bindings in migration task — follow shipped generator caps).
- Test: `tests/integration/checkout-redemption.test.ts` — money-12/P10 (gift+cash split two payment rows + balance decrement once), C8 checkout leg (package credit line reduces total), money-14 (refund w/o restore → credit stays consumed C9-leg; with restore P13 → credit back + ledger), membership discount stacking order (credit→code→membership bps→tax numeric example), concurrent finalise double-redeem (two visits same credit → one 409/conflict, balance ≥0).
- E2E `tests/e2e/packages.spec.ts`: sell package from client record (cash) → checkout apply credit → total $0 → Complete; gift card issue → public balance page shows amount → redeem in checkout partial + cash remainder. (Authenticated legs skip w/o hosted env mirror pattern; cash-only checkout leg may run unauthenticated-public? Checkout is staff-side → skip-gated.)
- `docs/phases/11.md` + `docs/a11y/phase-11.md`.

## Self-review notes

- M26/M27 reporting catalogue entries activate in Phase 10 follow-up commit (metrics read new tables) — coordinate: Phase 10 plan already stubs nulls.
- Membership Stripe subscription live proof needs user Stripe keys (fake-port tests gate).
