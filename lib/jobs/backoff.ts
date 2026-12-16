import type { JobKind } from './types';

// Retry timing (07-jobs-and-notifications §3): exponential from 1s,
// capped at 1 hour, ±20% jitter. Pure — the rng is injected so tests
// can assert exact delays.
const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 3_600_000;
const JITTER_FRACTION = 0.2;

export function nextDelayMs(
  attempt: number,
  kind: JobKind,
  rng: () => number = Math.random,
): number {
  void kind;
  const step = Math.max(0, Math.floor(attempt));
  const base = Math.min(2 ** step * BASE_DELAY_MS, MAX_DELAY_MS);
  const roll = Math.min(1, Math.max(0, rng()));
  const factor = 1 - JITTER_FRACTION + roll * 2 * JITTER_FRACTION;
  return Math.round(base * factor);
}

// Max attempts by kind class (§3 table): money jobs get 3 (a repeated
// off-session charge must not be automatic), sync 12, everything else
// (notifications included) 8. The parameter stays widened to string
// so future kinds classify by prefix before joining the union.
export function maxAttemptsFor(kind: JobKind | string): number {
  if (kind.startsWith('payments.')) {
    return 3;
  }
  if (kind.startsWith('sync.')) {
    return 12;
  }
  return 8;
}
