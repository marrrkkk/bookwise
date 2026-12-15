import { Temporal } from 'temporal-polyfill';
import type {
  MaterialisedWindow,
  PlainWindowInput,
  ResolvedWallTime,
  ZonedParts,
} from './types';

// Wall-clock -> instant materialisation (05-scheduling-engine §2,
// Ruling 7). Fall-back overlaps resolve to the earlier occurrence
// (disambiguation 'earlier'/'later' are compared explicitly, never
// the polyfill default). Spring-forward gaps clamp to the
// transition edge instant: the first valid instant after the gap,
// which is also the end of the last valid instant before it.

function plainTimeString(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}

function wallEchoes(
  zoned: Temporal.ZonedDateTime,
  plain: Temporal.PlainDateTime,
): boolean {
  return zoned.toPlainDateTime().equals(plain);
}

// First instant at which the zone offset becomes the later one.
// Invariant: the offset at lo is the earlier offset, at hi the
// later offset; bisection finds the single transition between.
function transitionEdgeInstant(
  earlier: Temporal.ZonedDateTime,
  later: Temporal.ZonedDateTime,
  timeZone: string,
): string {
  const laterOffset = later.offset;
  let lo = earlier.epochNanoseconds;
  let hi = later.epochNanoseconds;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    const midOffset = Temporal.Instant.fromEpochNanoseconds(mid)
      .toZonedDateTimeISO(timeZone).offset;
    if (midOffset === laterOffset) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return Temporal.Instant.fromEpochNanoseconds(hi).toString();
}

export function resolveWallTime(
  date: string,
  time: string,
  timeZone: string,
): ResolvedWallTime {
  const plain = Temporal.PlainDateTime.from(
    `${date}T${plainTimeString(time)}`,
  );
  const earlier = plain.toZonedDateTime(timeZone, {
    disambiguation: 'earlier',
  });
  const later = plain.toZonedDateTime(timeZone, {
    disambiguation: 'later',
  });
  if (earlier.epochNanoseconds === later.epochNanoseconds) {
    return {
      instant: earlier.toInstant().toString(),
      dstAmbiguous: false,
      inGap: false,
    };
  }
  if (wallEchoes(earlier, plain) && wallEchoes(later, plain)) {
    return {
      instant: earlier.toInstant().toString(),
      dstAmbiguous: true,
      inGap: false,
    };
  }
  return {
    instant: transitionEdgeInstant(earlier, later, timeZone),
    dstAmbiguous: false,
    inGap: true,
  };
}

// One wall-clock rule on one plain day -> [startInstant, endInstant)
// in the location zone. Null when the window is empty after
// clamping (end <= start), e.g. a rule wholly inside a gap.
export function materialiseWindow(
  input: PlainWindowInput,
): MaterialisedWindow | null {
  const start = resolveWallTime(input.date, input.startTime, input.timeZone);
  const end = resolveWallTime(input.date, input.endTime, input.timeZone);
  const startNs = Temporal.Instant.from(start.instant).epochNanoseconds;
  const endNs = Temporal.Instant.from(end.instant).epochNanoseconds;
  if (endNs <= startNs) {
    return null;
  }
  return {
    startInstant: start.instant,
    endInstant: end.instant,
    dstAmbiguous: start.dstAmbiguous || end.dstAmbiguous,
  };
}

// Elapsed-minute arithmetic on an instant: a 60-minute service is
// 60 elapsed minutes across any transition (§2.3).
export function addElapsedMinutes(
  instantISO: string,
  minutes: number,
): string {
  return Temporal.Instant.from(instantISO)
    .add({ minutes })
    .toString();
}

export function instantToZonedParts(
  instantISO: string,
  timeZone: string,
): ZonedParts {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
  const plainDay = zoned.toPlainDate();
  const date = plainDay.toString();
  return {
    date,
    time: zoned.toPlainTime().toString(),
    year: plainDay.year,
    month: plainDay.month,
    day: plainDay.day,
    hour: zoned.hour,
    minute: zoned.minute,
    second: zoned.second,
    weekday: weekdayOf(date),
  };
}

// Smallest anchor + k * granularity (k >= 0) that is >= the instant,
// stepping in elapsed minutes from the anchor (Ruling 7).
export function ceilToGranularity(
  instantISO: string,
  granularityMinutes: number,
  anchorISO: string,
): string {
  if (!Number.isInteger(granularityMinutes) || granularityMinutes <= 0) {
    throw new RangeError('granularityMinutes must be a positive integer');
  }
  const anchor = Temporal.Instant.from(anchorISO);
  const target = Temporal.Instant.from(instantISO);
  if (target.epochNanoseconds <= anchor.epochNanoseconds) {
    return anchor.toString();
  }
  const stepNs = BigInt(granularityMinutes) * 60_000_000_000n;
  const diffNs = target.epochNanoseconds - anchor.epochNanoseconds;
  const steps = (diffNs + stepNs - 1n) / stepNs;
  return anchor
    .add({ minutes: Number(steps) * granularityMinutes })
    .toString();
}

// Postgres dow convention downstream: 0 = Sunday .. 6 = Saturday.
// Temporal reports 1 = Monday .. 7 = Sunday, hence the modulo.
export function weekdayOf(plainDate: string): number {
  return Temporal.PlainDate.from(plainDate).dayOfWeek % 7;
}
