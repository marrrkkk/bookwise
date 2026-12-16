import { createHash } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  countReschedules,
  evaluateCancellation,
  evaluateFee,
  evaluateNoShow,
  renderedPolicyHash,
  renderPolicyPreviewText,
  type CancellationOutcome,
  type FeeType,
  type PolicyActor,
  type PolicyTerms,
} from '../../lib/domain/policies/evaluate';

// policy-01: 720 generated cases (actor x timing x fee type x
// instrument x reschedules). Expected outcomes are derived in this
// file from the spec table (06-payments §7 / workflow §2.1) by an
// independent implementation — never by calling the evaluator's own
// helpers — so a drift in either direction fails here. Fixed setup:
// start 2026-06-15T12:00Z, basis 4500, free window 24h, reschedule
// limit 2. Fee amounts: fixed 2250, percent 5000bps -> 2250, full 4500.
// Deposit instrument holds 2000 (the cap).

const START = '2026-06-15T12:00:00Z';
const BASIS = 4500;
const DEPOSIT = 2000;
const LIMIT = 2;

type Instrument = 'saved' | 'depositOnly' | 'none';

interface Expected {
  kind: CancellationOutcome['kind'];
  amountMinor?: number;
}

// Independent spec-table derivation.
function expectedOutcome(input: {
  actor: PolicyActor;
  nowISO: string;
  feeType: FeeType;
  instrument: Instrument;
  reschedulesUsed: number;
}): Expected {
  if (input.actor !== 'client') {
    return { kind: 'free' };
  }
  const nowNs = Temporal.Instant.from(input.nowISO).epochNanoseconds;
  const startNs = Temporal.Instant.from(START).epochNanoseconds;
  const deposit = input.instrument === 'depositOnly' ? DEPOSIT : 0;
  if (nowNs >= startNs) {
    return deposit > 0
      ? { kind: 'forfeit_deposit', amountMinor: deposit }
      : { kind: 'manual' };
  }
  const lateByWindow = nowNs > startNs - 24n * 3_600_000_000_000n;
  const lateByReschedules = input.reschedulesUsed >= LIMIT;
  if (!lateByWindow && !lateByReschedules) {
    return { kind: 'free' };
  }
  if (input.feeType === 'none') {
    return { kind: 'free' };
  }
  const amount =
    input.feeType === 'fixed'
      ? 2250
      : input.feeType === 'percent'
        ? 2250
        : BASIS;
  if (input.instrument === 'none') {
    return { kind: 'manual', amountMinor: amount };
  }
  if (input.instrument === 'depositOnly') {
    return {
      kind: 'fee',
      amountMinor: Math.min(amount, deposit),
    };
  }
  return { kind: 'fee', amountMinor: amount };
}

function termsFor(feeType: FeeType): PolicyTerms {
  return {
    freeCancellationHours: 24,
    lateFeeType: feeType,
    lateFeeValueMinor: 2250,
    lateFeeValueBps: 5000,
    noShowFeeType: feeType,
    noShowFeeValueMinor: 2250,
    noShowFeeValueBps: 5000,
    freeReschedules: LIMIT,
    rescheduleMinHours: 24,
  };
}

describe('policy-01: generated evaluator table (720 cases)', () => {
  it('actor x timing x feeType x instrument x reschedules', () => {
    const actors: PolicyActor[] = ['client', 'business', 'system'];
    const timings = [
      // start - 72h
      '2026-06-12T12:00:00Z',
      // exactly start - 24h (free-window edge: NOT late)
      '2026-06-14T12:00:00Z',
      // start - 23h59m (inside the window)
      '2026-06-14T12:01:00Z',
      // at start
      START,
      // after start
      '2026-06-15T13:00:00Z',
    ];
    const feeTypes: FeeType[] = ['none', 'fixed', 'percent', 'full'];
    const instruments: Instrument[] = ['saved', 'depositOnly', 'none'];
    const reschedules = [0, LIMIT - 1, LIMIT, LIMIT + 1];

    let cases = 0;
    for (const actor of actors) {
      for (const nowISO of timings) {
        for (const feeType of feeTypes) {
          for (const instrument of instruments) {
            for (const reschedulesUsed of reschedules) {
              cases += 1;
              const outcome = evaluateCancellation({
                actor,
                nowISO,
                startAtISO: START,
                priceBasisMinor: BASIS,
                depositPaidMinor: instrument === 'depositOnly' ? DEPOSIT : 0,
                savedCardLast4: instrument === 'saved' ? '4242' : null,
                reschedulesUsed,
                withinRescheduleMinHours: false,
                terms: termsFor(feeType),
                feeKind: 'late',
              });
              const expected = expectedOutcome({
                actor,
                nowISO,
                feeType,
                instrument,
                reschedulesUsed,
              });
              const label = `${actor}/${feeType}/${instrument}/used=${reschedulesUsed}/${nowISO}`;
              expect(outcome.kind, label).toBe(expected.kind);
              if (
                (outcome.kind === 'fee' ||
                  outcome.kind === 'forfeit_deposit') &&
                expected.amountMinor !== undefined
              ) {
                expect(outcome.amountMinor, label).toBe(expected.amountMinor);
              }
              if (
                outcome.kind === 'manual' &&
                expected.amountMinor !== undefined
              ) {
                // The manual note carries the unenforceable amount.
                expect(outcome.note, label).toContain(
                  String(expected.amountMinor),
                );
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(720);
  });
});

describe('policy-01: percent rounding + folds (separate legs)', () => {
  it('percent is round-half-up: 5000bps of 4500 -> 2250; of 3333 -> 1667', () => {
    const rounded = (basis: number) =>
      evaluateCancellation({
        actor: 'client',
        nowISO: '2026-06-14T12:01:00Z',
        startAtISO: START,
        priceBasisMinor: basis,
        depositPaidMinor: 0,
        savedCardLast4: '4242',
        reschedulesUsed: 0,
        withinRescheduleMinHours: false,
        terms: termsFor('percent'),
        feeKind: 'late',
      });
    expect(rounded(4500)).toEqual({
      kind: 'fee',
      amountMinor: 2250,
      instrument: 'saved_card',
    });
    // 3333 * 5000 / 10000 = 1666.5 -> half-up 1667.
    expect(rounded(3333)).toEqual({
      kind: 'fee',
      amountMinor: 1667,
      instrument: 'saved_card',
    });
  });

  it('Ruling 9 fold: withinRescheduleMinHours forces the late branch before the window', () => {
    const outcome = evaluateFee({
      actor: 'client',
      nowISO: '2026-06-12T12:00:00Z',
      startAtISO: START,
      priceBasisMinor: BASIS,
      depositPaidMinor: 0,
      savedCardLast4: '4242',
      reschedulesUsed: 0,
      withinRescheduleMinHours: true,
      terms: termsFor('percent'),
      feeKind: 'late',
    });
    expect(outcome).toEqual({
      kind: 'fee',
      amountMinor: 2250,
      instrument: 'saved_card',
    });
  });

  it('null reschedule limit is unlimited', () => {
    const outcome = evaluateCancellation({
      actor: 'client',
      nowISO: '2026-06-12T12:00:00Z',
      startAtISO: START,
      priceBasisMinor: BASIS,
      depositPaidMinor: 0,
      savedCardLast4: '4242',
      reschedulesUsed: 99,
      withinRescheduleMinHours: false,
      terms: { ...termsFor('full'), freeReschedules: null },
      feeKind: 'late',
    });
    expect(outcome).toEqual({ kind: 'free' });
  });
});

describe('no-show evaluation (business actor still evaluates)', () => {
  const base = {
    actor: 'business' as PolicyActor,
    nowISO: '2026-06-15T13:00:00Z',
    startAtISO: START,
    priceBasisMinor: BASIS,
    reschedulesUsed: 0,
    withinRescheduleMinHours: false,
    feeKind: 'no_show' as const,
  };

  it('full fee against a saved card', () => {
    expect(
      evaluateNoShow({
        ...base,
        depositPaidMinor: 0,
        savedCardLast4: '4242',
        terms: termsFor('full'),
      }),
    ).toEqual({ kind: 'fee', amountMinor: 4500, instrument: 'saved_card' });
  });

  it('none type is free even for the business actor', () => {
    expect(
      evaluateNoShow({
        ...base,
        depositPaidMinor: 0,
        savedCardLast4: '4242',
        terms: termsFor('none'),
      }),
    ).toEqual({ kind: 'free' });
  });

  it('no instrument collapses to manual carrying the amount (policy-04 unit leg)', () => {
    const outcome = evaluateNoShow({
      ...base,
      depositPaidMinor: 0,
      savedCardLast4: null,
      terms: termsFor('percent'),
    });
    expect(outcome.kind).toBe('manual');
    if (outcome.kind === 'manual') {
      expect(outcome.note).toContain('2250');
    }
  });

  it('deposit instrument caps the fee at the paid deposit', () => {
    expect(
      evaluateNoShow({
        ...base,
        depositPaidMinor: DEPOSIT,
        savedCardLast4: null,
        terms: termsFor('full'),
      }),
    ).toEqual({ kind: 'fee', amountMinor: DEPOSIT, instrument: 'deposit' });
  });
});

describe('countReschedules + rendered hash/text', () => {
  it('countReschedules is root-distance (length - 1)', () => {
    expect(countReschedules([])).toBe(0);
    expect(countReschedules([{ id: 'a' }])).toBe(0);
    expect(countReschedules([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe(2);
  });

  it('renderedPolicyHash is sha256 of the documented join string', () => {
    const terms = { ...termsFor('percent'), termsText: 'Terms v2.' };
    const basis = [
      'Terms v2.',
      'percent',
      '2250',
      '5000',
      'percent',
      '2250',
      '5000',
      '24',
      '2',
      '24',
    ].join('|');
    const expected = createHash('sha256').update(basis).digest('hex');
    expect(renderedPolicyHash(terms)).toBe(expected);
    // Any fee change changes the hash.
    expect(renderedPolicyHash({ ...terms, lateFeeValueBps: 2500 })).not.toBe(
      expected,
    );
    // Nulls render as empty segments.
    const withNulls = {
      ...terms,
      lateFeeValueMinor: null,
      freeReschedules: null,
    };
    const nullBasis = 'Terms v2.|percent||5000|percent|2250|5000|24||24';
    expect(renderedPolicyHash(withNulls)).toBe(
      createHash('sha256').update(nullBasis).digest('hex'),
    );
  });

  it('renderPolicyPreviewText is terms text plus fee summary sentences', () => {
    const text = renderPolicyPreviewText({
      ...termsFor('percent'),
      termsText: 'Free cancellation until 24 hours before.',
    });
    expect(text).toContain('Free cancellation until 24 hours before.');
    expect(text).toContain('5000 basis points');
    expect(text).toContain('No-shows are charged 5000 basis points');
  });
});
