import { Temporal } from 'temporal-polyfill';
import type { Role } from '../tenancy/permissions';

// Appointment state machine (08-state-machines §1/§9, Phase 6 plan
// Rulings 7/8/11/13). This table is the domain-transcribed subset of
// the 0025 DB trigger's allowed pairs: every row here is triggered-
// legal, and the trigger is only a backstop. Reschedule is NOT a
// transition in this table — it is a copy operation (new row + old
// row → 'rescheduled') owned by domain/booking (rescheduleAppointment),
// so transitionAppointment refuses direct transitions to 'rescheduled'
// always; the replace-style flows in Phase 6 Task C2 reuse that copy.
// Guards are pure functions of GuardContext: `now` always comes from
// the database (fetched in the same query as the row), never an app
// clock, and no Date is used anywhere in this domain.

export const APPOINTMENT_STATUSES = [
  'pending',
  'confirmed',
  'in_progress',
  'completed',
  'no_show',
  'cancelled',
  'rescheduled',
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export type TransitionActorKind = 'member' | 'system';

export type TransitionGuard =
  | 'inCheckInWindow'
  | 'afterStart'
  | 'afterEnd'
  | 'undoWindow24h'
  | 'undoWindow7dAuto'
  | 'none';

export interface TransitionRule {
  from: AppointmentStatus;
  to: AppointmentStatus;
  actors: TransitionActorKind[];
  // Manager-only reversals (Ruling 8): actor role owner|manager.
  // front_desk holds appointment:move:all but is NOT a manager for
  // undo windows — see the Task C1 report deviation note.
  managerOnly?: boolean;
  guard?: TransitionGuard;
  requiredReason?: boolean;
}

// Evaluated in order; the auto-completed 7-day rule precedes the
// ordinary 24h undo rule for completed→no_show so an auto-completed
// row 3 days out resolves through the 7d window (02 §6.2), while a
// manually completed row only ever matches the 24h rule (the 7d rule
// is inapplicable unless auto_completed is true).
export const APPOINTMENT_TRANSITIONS: readonly TransitionRule[] = [
  {
    from: 'pending',
    to: 'confirmed',
    actors: ['member', 'system'],
    guard: 'none',
  },
  {
    from: 'pending',
    to: 'cancelled',
    actors: ['member', 'system'],
    guard: 'none',
  },
  {
    from: 'confirmed',
    to: 'in_progress',
    actors: ['member'],
    guard: 'inCheckInWindow',
  },
  {
    from: 'confirmed',
    to: 'completed',
    actors: ['member'],
    guard: 'afterStart',
  },
  { from: 'confirmed', to: 'no_show', actors: ['member'], guard: 'afterEnd' },
  {
    from: 'confirmed',
    to: 'cancelled',
    actors: ['member', 'system'],
    guard: 'none',
  },
  { from: 'in_progress', to: 'completed', actors: ['member'], guard: 'none' },
  {
    from: 'in_progress',
    to: 'cancelled',
    actors: ['member'],
    guard: 'none',
    requiredReason: true,
  },
  {
    from: 'completed',
    to: 'no_show',
    actors: ['member'],
    managerOnly: true,
    guard: 'undoWindow7dAuto',
  },
  {
    from: 'completed',
    to: 'no_show',
    actors: ['member'],
    managerOnly: true,
    guard: 'undoWindow24h',
  },
  {
    from: 'completed',
    to: 'in_progress',
    actors: ['member'],
    managerOnly: true,
    guard: 'undoWindow24h',
  },
  {
    from: 'no_show',
    to: 'completed',
    actors: ['member'],
    managerOnly: true,
    guard: 'undoWindow24h',
  },
  // Forbidden by omission: in_progress→no_show, in_progress→rescheduled,
  // no_show→in_progress, and every transition out of cancelled /
  // rescheduled. completed and no_show are terminal except for the
  // manager undo rows above.
];

export interface GuardContext {
  // DB now() fetched alongside the appointment row (ISO instant).
  now: string;
  startAt: string;
  endAt: string;
  completedAt: string | null;
  noShowAt: string | null;
  autoCompleted: boolean;
  // True only when the Phase 7 form seam found an outstanding
  // required submission; false while form_submissions is absent.
  hasFormOutstanding: boolean;
  actorRole: Role | null;
}

export interface GuardEvaluation {
  allowed: boolean;
  // The instant a time guard opens, computed regardless of `now`
  // (null for 'none' and undo guards, whose windows open at the
  // terminal timestamp in the past). Callers surface it directly for
  // future openings (L8 no-show) and null it for expired windows.
  availableFrom: string | null;
  blockedReason: string | null;
}

const CHECK_IN_WINDOW_HOURS = 12;
const UNDO_WINDOW_HOURS = 24;
const AUTO_UNDO_WINDOW_DAYS = 7;

function instant(iso: string): Temporal.Instant {
  return Temporal.Instant.from(iso);
}

function openingInstant(
  rule: TransitionRule,
  ctxValues: GuardContext,
): string | null {
  switch (rule.guard ?? 'none') {
    case 'inCheckInWindow':
      return instant(ctxValues.startAt)
        .subtract({ hours: CHECK_IN_WINDOW_HOURS })
        .toString();
    case 'afterStart':
      return instant(ctxValues.startAt).toString();
    case 'afterEnd':
      return instant(ctxValues.endAt).toString();
    default:
      return null;
  }
}

function isManagerRole(role: Role | null): boolean {
  return role === 'owner' || role === 'manager';
}

// Pure guard evaluation (08 §9 rule 3: a guard that queries is a
// defect — the caller loads the row, DB now and the form seam result,
// then passes them in). Windows are elapsed-instant arithmetic on
// start_at/end_at, which already encode the appointment's timezone,
// so the check-in window needs no zone conversion. Boundaries are
// inclusive: check-in [start−12h, end+12h], afterStart/afterEnd at
// >=, undo at now <= anchor+window (08 §1.1).
export function evaluateGuard(
  rule: TransitionRule,
  ctxValues: GuardContext,
): GuardEvaluation {
  const availableFrom = openingInstant(rule, ctxValues);
  if (rule.managerOnly && !isManagerRole(ctxValues.actorRole)) {
    return {
      allowed: false,
      availableFrom,
      blockedReason: 'Manager confirmation required.',
    };
  }
  const now = instant(ctxValues.now);
  switch (rule.guard ?? 'none') {
    case 'none':
      return { allowed: true, availableFrom, blockedReason: null };
    case 'inCheckInWindow': {
      const opens = instant(ctxValues.startAt).subtract({
        hours: CHECK_IN_WINDOW_HOURS,
      });
      const closes = instant(ctxValues.endAt).add({
        hours: CHECK_IN_WINDOW_HOURS,
      });
      if (now.epochNanoseconds < opens.epochNanoseconds) {
        // Not yet open: availableFrom carries the reason.
        return { allowed: false, availableFrom, blockedReason: null };
      }
      if (now.epochNanoseconds > closes.epochNanoseconds) {
        return {
          allowed: false,
          availableFrom,
          blockedReason: 'Check-in window has closed.',
        };
      }
      if (ctxValues.hasFormOutstanding) {
        return {
          allowed: false,
          availableFrom,
          blockedReason: 'Form outstanding',
        };
      }
      return { allowed: true, availableFrom, blockedReason: null };
    }
    case 'afterStart':
      return {
        allowed:
          now.epochNanoseconds >= instant(ctxValues.startAt).epochNanoseconds,
        availableFrom,
        blockedReason: null,
      };
    case 'afterEnd':
      return {
        allowed:
          now.epochNanoseconds >= instant(ctxValues.endAt).epochNanoseconds,
        availableFrom,
        blockedReason: null,
      };
    case 'undoWindow24h': {
      const anchor =
        rule.from === 'completed'
          ? ctxValues.completedAt
          : rule.from === 'no_show'
            ? ctxValues.noShowAt
            : null;
      if (!anchor) {
        return {
          allowed: false,
          availableFrom,
          blockedReason: 'Undo window has closed.',
        };
      }
      const closes = instant(anchor).add({ hours: UNDO_WINDOW_HOURS });
      if (now.epochNanoseconds > closes.epochNanoseconds) {
        return {
          allowed: false,
          availableFrom,
          blockedReason: 'Undo window has closed.',
        };
      }
      return { allowed: true, availableFrom, blockedReason: null };
    }
    case 'undoWindow7dAuto': {
      // Inapplicable (not blocked) unless the row was auto-completed:
      // the ordinary 24h rule governs manual completions.
      if (!ctxValues.autoCompleted || !ctxValues.completedAt) {
        return { allowed: false, availableFrom, blockedReason: null };
      }
      // Instant.add rejects date units; 7 days as hours.
      const closes = instant(ctxValues.completedAt).add({
        hours: AUTO_UNDO_WINDOW_DAYS * 24,
      });
      if (now.epochNanoseconds > closes.epochNanoseconds) {
        return {
          allowed: false,
          availableFrom,
          blockedReason: 'Undo window has closed.',
        };
      }
      return { allowed: true, availableFrom, blockedReason: null };
    }
  }
}
