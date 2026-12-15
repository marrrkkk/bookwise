import { addElapsedMinutes } from './time';
import type { OccupiedInput, OccupiedInterval } from './types';

// The occupied interval is [start - bufferBefore, end + bufferAfter)
// where end already includes add-on durations (glossary, Ruling 7).
// Every step is elapsed minutes, so a service keeps its duration
// across a transition (sched-dst-05).
export function buildOccupiedInterval(
  input: OccupiedInput,
): OccupiedInterval {
  const endAt = addElapsedMinutes(
    input.startAt,
    input.durationMinutes + (input.addonDurationMinutes ?? 0),
  );
  return {
    occupiedStartAt: addElapsedMinutes(
      input.startAt,
      -input.bufferBeforeMinutes,
    ),
    occupiedEndAt: addElapsedMinutes(endAt, input.bufferAfterMinutes),
    endAt,
  };
}
