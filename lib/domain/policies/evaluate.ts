import { createHash } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';

// Pure cancellation / no-show policy evaluator (04-architecture §7,
// 07-workflows/03 §2, Phase 8 Rulings 3/9/10/14). No DB, no clock reads:
// every time and instrument is injected by the caller (the domain loads
// `now` from the database at preview/write time). Fee CHARGING is
// Phase 9 — with no instrument on file a fee outcome collapses to
// `manual` here, which is the honest Phase-8 production behaviour.

export type PolicyActor = 'client' | 'business' | 'system';

export type FeeType = 'none' | 'fixed' | 'percent' | 'full';

export interface PolicyTerms {
  freeCancellationHours: number;
  lateFeeType: FeeType;
  lateFeeValueMinor: number | null;
  lateFeeValueBps: number | null;
  noShowFeeType: FeeType;
  noShowFeeValueMinor: number | null;
  noShowFeeValueBps: number | null;
  // DB column `reschedule_limit`. Null means unlimited (pure-evaluator
  // representation; the DB column itself is NOT NULL, see policy.ts).
  freeReschedules: number | null;
  rescheduleMinHours: number | null;
}

export type CancellationOutcome =
  | { kind: 'free' }
  | {
      kind: 'fee';
      amountMinor: number;
      instrument: 'saved_card' | 'deposit';
    }
  | { kind: 'forfeit_deposit'; amountMinor: number }
  | { kind: 'manual'; note: string };

export interface EvalInput {
  actor: PolicyActor;
  nowISO: string;
  startAtISO: string;
  // service_price_minor + addons_total_minor snapshot (Ruling 10).
  priceBasisMinor: number;
  depositPaidMinor: number;
  savedCardLast4: string | null;
  reschedulesUsed: number;
  // Caller-computed: now is inside the reschedule-minimum-hours window
  // (Ruling 9 folds this into the late branch).
  withinRescheduleMinHours: boolean;
  terms: PolicyTerms;
  feeKind: 'late' | 'no_show';
}

// Percent fee: round-half-up with bigint math only (no floats):
// (bps * basis + 5000) / 10000, integer division. Inputs are
// pre-validated non-negative by the policy domain.
function percentAmountMinor(bps: number, basisMinor: number): number {
  const rounded = (BigInt(bps) * BigInt(basisMinor) + 5000n) / 10000n;
  return Number(rounded);
}

function computeFeeAmountMinor(
  feeType: FeeType,
  valueMinor: number | null,
  valueBps: number | null,
  basisMinor: number,
): number {
  switch (feeType) {
    case 'none':
      return 0;
    case 'fixed':
      return valueMinor ?? 0;
    case 'percent':
      return percentAmountMinor(valueBps ?? 0, basisMinor);
    case 'full':
      return basisMinor;
  }
}

// Instrument cap (06-payments §7 "The cap"): a deposit-against fee can
// only take what was paid — the excess is uncollectable in Phase 8 and
// the outcome stays `fee` with the capped amount (documented ruling).
// A saved card can be charged the full computed amount.
function feeOutcome(
  amountMinor: number,
  depositPaidMinor: number,
  savedCardLast4: string | null,
  manualNote: string,
): CancellationOutcome {
  if (amountMinor <= 0) {
    return { kind: 'free' };
  }
  if (depositPaidMinor > 0) {
    return {
      kind: 'fee',
      amountMinor: Math.min(amountMinor, depositPaidMinor),
      instrument: 'deposit',
    };
  }
  if (savedCardLast4) {
    return { kind: 'fee', amountMinor, instrument: 'saved_card' };
  }
  return { kind: 'manual', note: manualNote };
}

// Shared late / no-show core. Cancellation order (§7 table):
//   1. actor is not the client (business/system) -> free
//   2. now >= start -> forfeit the deposit, else manual
//   3. late branch: now > (start - free window), OR within the
//      reschedule-minimum-hours window, OR reschedulesUsed >= limit
//      (null limit = unlimited) -> fee per late_fee_type, capped by
//      the instrument on file; `none` (or a zero amount) -> free
//   4. otherwise -> free
// at exactly (start - free window) is NOT late (strict >).
// No-show deliberately skips steps 1-3: staff marking a no-show is the
// business actor, and the fee must still be evaluated — steps 1-3
// would always shortcut it to free/forfeit. It applies the no_show fee
// fields with the same instrument cap.
export function evaluateFee(input: EvalInput): CancellationOutcome {
  const { terms } = input;

  if (input.feeKind === 'no_show') {
    const amount = computeFeeAmountMinor(
      terms.noShowFeeType,
      terms.noShowFeeValueMinor,
      terms.noShowFeeValueBps,
      input.priceBasisMinor,
    );
    return feeOutcome(
      amount,
      input.depositPaidMinor,
      input.savedCardLast4,
      `No-show fee of ${amount} minor units applies, but no saved card or deposit is on file.`,
    );
  }

  if (input.actor !== 'client') {
    return { kind: 'free' };
  }

  const nowNs = Temporal.Instant.from(input.nowISO).epochNanoseconds;
  const startNs = Temporal.Instant.from(input.startAtISO).epochNanoseconds;
  if (nowNs >= startNs) {
    return input.depositPaidMinor > 0
      ? { kind: 'forfeit_deposit', amountMinor: input.depositPaidMinor }
      : {
          kind: 'manual',
          note: 'The appointment start has passed and no deposit is on file to forfeit.',
        };
  }

  const freeUntilNs =
    startNs - BigInt(terms.freeCancellationHours) * 3_600_000_000_000n;
  const lateByWindow = nowNs > freeUntilNs;
  const lateByReschedules =
    terms.freeReschedules !== null &&
    input.reschedulesUsed >= terms.freeReschedules;
  if (!lateByWindow && !input.withinRescheduleMinHours && !lateByReschedules) {
    return { kind: 'free' };
  }

  const amount = computeFeeAmountMinor(
    terms.lateFeeType,
    terms.lateFeeValueMinor,
    terms.lateFeeValueBps,
    input.priceBasisMinor,
  );
  return feeOutcome(
    amount,
    input.depositPaidMinor,
    input.savedCardLast4,
    `Late cancellation fee of ${amount} minor units applies, but no saved card or deposit is on file.`,
  );
}

export function evaluateCancellation(
  input: EvalInput & { feeKind: 'late' },
): CancellationOutcome {
  return evaluateFee(input);
}

export function evaluateNoShow(
  input: EvalInput & { feeKind: 'no_show' },
): CancellationOutcome {
  return evaluateFee(input);
}

// Pure chain helper: `chain` is ordered root (original appointment)
// -> current appointment, both inclusive, so reschedules used to reach
// the last element is length - 1 (empty/singleton -> 0). The booking
// domain counts via a recursive CTE over rescheduled_from_id instead
// of loading the chain (manageBooking.ts); this helper exists for the
// pure tests and any caller already holding the chain.
export function countReschedules(chain: readonly { id: string }[]): number {
  return chain.length <= 1 ? 0 : chain.length - 1;
}

// Client-facing rendered text: the stored terms wording plus one
// deterministic summary sentence per fee. Used by the settings preview;
// amounts stay in minor units / basis points because no currency is in
// scope at this layer (the UI formats money from the outcome instead).
export function renderPolicyPreviewText(
  terms: PolicyTerms & { termsText: string },
): string {
  const lateSentence = feeSummarySentence(
    'Late cancellations',
    terms.lateFeeType,
    terms.lateFeeValueMinor,
    terms.lateFeeValueBps,
    true,
  );
  const noShowSentence = feeSummarySentence(
    'No-shows',
    terms.noShowFeeType,
    terms.noShowFeeValueMinor,
    terms.noShowFeeValueBps,
    false,
  );
  return [terms.termsText.trim(), lateSentence, noShowSentence]
    .filter((part) => part !== '')
    .join(' ');
}

function feeSummarySentence(
  subject: string,
  feeType: FeeType,
  valueMinor: number | null,
  valueBps: number | null,
  isLate: boolean,
): string {
  switch (feeType) {
    case 'none':
      return isLate
        ? `${subject} are free.`
        : `${subject} are not charged a fee.`;
    case 'fixed':
      return `${subject} are charged a fixed fee of ${valueMinor ?? 0} minor units.`;
    case 'percent':
      return `${subject} are charged ${valueBps ?? 0} basis points of the appointment price.`;
    case 'full':
      return `${subject} are charged the full appointment price.`;
  }
}

// Ruling 14 (v2): sha256 hex of this EXACT '|'-joined string, nulls as
// empty strings:
//   termsText|lateFeeType|lateFeeValueMinor|lateFeeValueBps|
//   noShowFeeType|noShowFeeValueMinor|noShowFeeValueBps|
//   freeCancellationHours|freeReschedules|rescheduleMinHours
// Pre-Phase-8 rows keep their legacy terms_hash (sha256 of terms_text
// alone); snapshots taken from now on use this rendered hash.
export function renderedPolicyHash(
  terms: PolicyTerms & { termsText: string },
): string {
  const basis = [
    terms.termsText,
    terms.lateFeeType,
    terms.lateFeeValueMinor ?? '',
    terms.lateFeeValueBps ?? '',
    terms.noShowFeeType,
    terms.noShowFeeValueMinor ?? '',
    terms.noShowFeeValueBps ?? '',
    terms.freeCancellationHours,
    terms.freeReschedules ?? '',
    terms.rescheduleMinHours ?? '',
  ].join('|');
  return createHash('sha256').update(basis).digest('hex');
}
