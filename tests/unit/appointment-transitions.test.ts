// Pure guard/table proof for the appointment state machine
// (08-state-machines §1/§9, Phase 6 plan Task C1): the table asserted
// exhaustively (every from×to pair generated against a hardcoded
// expected pair set, so an added row cannot silently become
// reachable) plus guard boundary cases at fixed instants. No Date —
// Temporal only, mirroring the domain.
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  evaluateGuard,
  type GuardContext,
  type TransitionRule,
} from '../../lib/domain/appointments/state';
import type { Role } from '../../lib/domain/tenancy/permissions';

const START = '2026-12-20T10:00:00Z';
const END = '2026-12-20T11:00:00Z';

function ctxValues(overrides: Partial<GuardContext> = {}): GuardContext {
  return {
    now: START,
    startAt: START,
    endAt: END,
    completedAt: null,
    noShowAt: null,
    autoCompleted: false,
    hasFormOutstanding: false,
    actorRole: 'staff',
    ...overrides,
  };
}

function rule(
  from: TransitionRule['from'],
  to: TransitionRule['to'],
  guard?: TransitionRule['guard'],
): TransitionRule {
  const found = APPOINTMENT_TRANSITIONS.find(
    (r) => r.from === from && r.to === to && (guard ? r.guard === guard : true),
  );
  if (!found) {
    throw new Error(`no rule ${from}->${to} (${guard ?? 'any'})`);
  }
  return found;
}

const shifted = (iso: string, hours: number): string =>
  Temporal.Instant.from(iso).add({ hours }).toString();

const oneMinuteBefore = (iso: string): string =>
  Temporal.Instant.from(iso).subtract({ minutes: 1 }).toString();

const oneMinuteAfter = (iso: string): string =>
  Temporal.Instant.from(iso).add({ minutes: 1 }).toString();

describe('transition table (exhaustive from×to)', () => {
  it('statuses match the 0025 enum verbatim', () => {
    expect([...APPOINTMENT_STATUSES]).toEqual([
      'pending',
      'confirmed',
      'in_progress',
      'completed',
      'no_show',
      'cancelled',
      'rescheduled',
    ]);
  });

  it('distinct pairs are exactly the ruled set — nothing else reachable', () => {
    const expected = [
      'pending->confirmed',
      'pending->cancelled',
      'confirmed->in_progress',
      'confirmed->completed',
      'confirmed->no_show',
      'confirmed->cancelled',
      'in_progress->completed',
      'in_progress->cancelled',
      'completed->no_show',
      'completed->in_progress',
      'no_show->completed',
    ].sort();
    const actual = [
      ...new Set(
        APPOINTMENT_TRANSITIONS.map((r) => `${r.from}->${r.to}`),
      ),
    ].sort();
    expect(actual).toEqual(expected);
    // 11 distinct pairs, 12 rules (completed->no_show carries both
    // the 24h rule and the auto-completed 7d rule).
    expect(APPOINTMENT_TRANSITIONS).toHaveLength(12);
  });

  it('generated matrix: every pair not in the table has no rule', () => {
    const allowed = new Set(
      APPOINTMENT_TRANSITIONS.map((r) => `${r.from}->${r.to}`),
    );
    for (const from of APPOINTMENT_STATUSES) {
      for (const to of APPOINTMENT_STATUSES) {
        if (allowed.has(`${from}->${to}`)) {
          continue;
        }
        expect(
          APPOINTMENT_TRANSITIONS.some(
            (r) => r.from === from && r.to === to,
          ),
          `${from}->${to} must have no rule`,
        ).toBe(false);
      }
    }
    // Named forbidden rows (08 §1): in_progress cannot no-show or
    // reschedule; no_show cannot return to in_progress; terminal
    // cancelled/rescheduled have no outgoing rules; nothing targets
    // rescheduled (copy operation, domain/booking).
    expect(allowed.has('in_progress->no_show')).toBe(false);
    expect(allowed.has('in_progress->rescheduled')).toBe(false);
    expect(allowed.has('no_show->in_progress')).toBe(false);
    for (const from of ['cancelled', 'rescheduled'] as const) {
      expect(
        APPOINTMENT_TRANSITIONS.filter((r) => r.from === from),
      ).toEqual([]);
    }
    expect(
      APPOINTMENT_TRANSITIONS.filter((r) => r.to === 'rescheduled'),
    ).toEqual([]);
  });

  it('actor sets and rule flags are exactly as ruled', () => {
    expect(rule('pending', 'confirmed').actors).toEqual([
      'member',
      'system',
    ]);
    expect(rule('pending', 'cancelled').actors).toEqual([
      'member',
      'system',
    ]);
    expect(rule('confirmed', 'in_progress').actors).toEqual(['member']);
    expect(rule('confirmed', 'completed').guard).toBe('afterStart');
    expect(rule('confirmed', 'no_show').guard).toBe('afterEnd');
    expect(rule('confirmed', 'cancelled').actors).toEqual([
      'member',
      'system',
    ]);
    expect(rule('in_progress', 'completed').guard).toBe('none');
    const cancelInProgress = rule('in_progress', 'cancelled');
    expect(cancelInProgress.requiredReason).toBe(true);
    expect(cancelInProgress.actors).toEqual(['member']);

    for (const undo of [
      rule('completed', 'no_show', 'undoWindow24h'),
      rule('completed', 'no_show', 'undoWindow7dAuto'),
      rule('completed', 'in_progress'),
      rule('no_show', 'completed'),
    ]) {
      expect(undo.managerOnly).toBe(true);
      expect(undo.actors).toEqual(['member']);
    }
    // The 7d rule precedes the 24h rule for completed->no_show.
    const pair = APPOINTMENT_TRANSITIONS.filter(
      (r) => r.from === 'completed' && r.to === 'no_show',
    );
    expect(pair.map((r) => r.guard)).toEqual([
      'undoWindow7dAuto',
      'undoWindow24h',
    ]);
  });
});

describe('evaluateGuard: check-in window [start-12h, end+12h]', () => {
  const checkIn = rule('confirmed', 'in_progress');

  it('opens exactly at start-12h and closes exactly at end+12h', () => {
    const opens = shifted(START, -12);
    const closes = shifted(END, 12);
    expect(
      evaluateGuard(checkIn, ctxValues({ now: opens })).allowed,
    ).toBe(true);
    expect(
      evaluateGuard(checkIn, ctxValues({ now: closes })).allowed,
    ).toBe(true);
    expect(evaluateGuard(checkIn, ctxValues({ now: START })).allowed).toBe(
      true,
    );
  });

  it('one minute before opening: refused with availableFrom = start-12h', () => {
    const evaluation = evaluateGuard(
      checkIn,
      ctxValues({ now: oneMinuteBefore(shifted(START, -12)) }),
    );
    expect(evaluation.allowed).toBe(false);
    expect(evaluation.availableFrom).toBe(shifted(START, -12));
    expect(evaluation.blockedReason).toBeNull();
  });

  it('one minute after closing: refused, window closed', () => {
    const evaluation = evaluateGuard(
      checkIn,
      ctxValues({ now: oneMinuteAfter(shifted(END, 12)) }),
    );
    expect(evaluation.allowed).toBe(false);
    expect(evaluation.blockedReason).toBe('Check-in window has closed.');
  });

  it('outstanding required form blocks inside the window only', () => {
    const blocked = evaluateGuard(
      checkIn,
      ctxValues({ now: START, hasFormOutstanding: true }),
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockedReason).toBe('Form outstanding');

    // Before opening, the time block leads (form reason stays hidden).
    const early = evaluateGuard(
      checkIn,
      ctxValues({ now: shifted(START, -13), hasFormOutstanding: true }),
    );
    expect(early.allowed).toBe(false);
    expect(early.blockedReason).toBeNull();
    expect(early.availableFrom).toBe(shifted(START, -12));
  });
});

describe('evaluateGuard: afterStart / afterEnd', () => {
  it('complete: refused before start (availableFrom=start), allowed at start', () => {
    const complete = rule('confirmed', 'completed');
    const before = evaluateGuard(
      complete,
      ctxValues({ now: oneMinuteBefore(START) }),
    );
    expect(before.allowed).toBe(false);
    expect(before.availableFrom).toBe(START);
    expect(
      evaluateGuard(complete, ctxValues({ now: START })).allowed,
    ).toBe(true);
  });

  it('no-show: refused before end (L8, availableFrom=end), allowed at end', () => {
    const noShow = rule('confirmed', 'no_show');
    const before = evaluateGuard(
      noShow,
      ctxValues({ now: oneMinuteBefore(END) }),
    );
    expect(before.allowed).toBe(false);
    expect(before.availableFrom).toBe(END);
    expect(evaluateGuard(noShow, ctxValues({ now: END })).allowed).toBe(
      true,
    );
  });

  it('none guard allows at any instant', () => {
    const cancel = rule('confirmed', 'cancelled');
    expect(
      evaluateGuard(cancel, ctxValues({ now: shifted(START, -72) })).allowed,
    ).toBe(true);
    expect(
      evaluateGuard(cancel, ctxValues({ now: shifted(END, 72) })).allowed,
    ).toBe(true);
  });
});

describe('evaluateGuard: manager undo windows', () => {
  const roles: Array<[Role | null, boolean]> = [
    ['owner', true],
    ['manager', true],
    // front_desk holds appointment:move:all but is not a manager for
    // undo (Ruling 8) — pinned here so the deviation stays visible.
    ['front_desk', false],
    ['staff', false],
    ['readonly', false],
    [null, false],
  ];

  it('24h undo: owner/manager only (05 §6.3 / L9)', () => {
    const undo = rule('completed', 'no_show', 'undoWindow24h');
    const completedAt = shifted(START, -1);
    for (const [role, allowed] of roles) {
      const evaluation = evaluateGuard(
        undo,
        ctxValues({ now: START, completedAt, actorRole: role }),
      );
      expect(evaluation.allowed, `role=${role}`).toBe(allowed);
      if (!allowed) {
        expect(evaluation.blockedReason).toBe(
          'Manager confirmation required.',
        );
      }
    }
  });

  it('24h boundary: exactly +24h allowed, +24h1m refused', () => {
    const undo = rule('completed', 'no_show', 'undoWindow24h');
    const completedAt = '2026-12-19T10:00:00Z';
    expect(
      evaluateGuard(
        undo,
        ctxValues({
          now: shifted(completedAt, 24),
          completedAt,
          actorRole: 'manager',
        }),
      ).allowed,
    ).toBe(true);
    const late = evaluateGuard(
      undo,
      ctxValues({
        now: oneMinuteAfter(shifted(completedAt, 24)),
        completedAt,
        actorRole: 'manager',
      }),
    );
    expect(late.allowed).toBe(false);
    expect(late.blockedReason).toBe('Undo window has closed.');
  });

  it('no_show->completed anchors on no_show_at, not completed_at', () => {
    const undo = rule('no_show', 'completed');
    const noShowAt = '2026-12-19T09:00:00Z';
    expect(
      evaluateGuard(
        undo,
        ctxValues({
          now: shifted(noShowAt, 23),
          completedAt: '2026-12-10T09:00:00Z',
          noShowAt,
          actorRole: 'owner',
        }),
      ).allowed,
    ).toBe(true);
    expect(
      evaluateGuard(
        undo,
        ctxValues({
          now: shifted(noShowAt, 25),
          completedAt: '2026-12-19T08:00:00Z',
          noShowAt,
          actorRole: 'owner',
        }),
      ).allowed,
    ).toBe(false);
  });

  it('missing anchor timestamp refuses', () => {
    const undo = rule('completed', 'in_progress');
    const evaluation = evaluateGuard(
      undo,
      ctxValues({ now: START, completedAt: null, actorRole: 'manager' }),
    );
    expect(evaluation.allowed).toBe(false);
    expect(evaluation.blockedReason).toBe('Undo window has closed.');
  });

  it('7d auto window: auto rows only, exactly +7d allowed, +7d1m refused', () => {
    const autoUndo = rule('completed', 'no_show', 'undoWindow7dAuto');
    const completedAt = '2026-12-13T10:00:00Z';
    const at = (now: string, autoCompleted: boolean) =>
      evaluateGuard(
        autoUndo,
        ctxValues({ now, completedAt, autoCompleted, actorRole: 'manager' }),
      );
    expect(at(shifted(completedAt, 24 * 3), true).allowed).toBe(true);
    expect(at(shifted(completedAt, 24 * 7), true).allowed).toBe(true);
    const late = at(oneMinuteAfter(shifted(completedAt, 24 * 7)), true);
    expect(late.allowed).toBe(false);
    expect(late.blockedReason).toBe('Undo window has closed.');
    // A manual completion 3 days out does not match the 7d rule at all.
    const manual = at(shifted(completedAt, 24 * 3), false);
    expect(manual.allowed).toBe(false);
    expect(manual.blockedReason).toBeNull();
    // …and the 24h rule refuses it too (the row is historical).
    expect(
      evaluateGuard(
        rule('completed', 'no_show', 'undoWindow24h'),
        ctxValues({
          now: shifted(completedAt, 24 * 3),
          completedAt,
          autoCompleted: false,
          actorRole: 'manager',
        }),
      ).allowed,
    ).toBe(false);
  });
});
