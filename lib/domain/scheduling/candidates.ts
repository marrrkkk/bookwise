import { Temporal } from 'temporal-polyfill';
import { buildOccupiedInterval } from './occupied';
import {
  addElapsedMinutes,
  ceilToGranularity,
  instantToZonedParts,
  resolveWallTime,
} from './time';
import type {
  BusyInterval,
  Candidate,
  GenerateCandidatesInput,
} from './types';

// Pure candidate generation (§3.2 S4) and its bookability predicate.
// M3 (assertSlotBookable) reuses isCandidateBookable so generation
// and assert can never disagree; generation itself uses the same
// range core with busy ranges parsed once per call, not per
// candidate (sched-perf-01 budget).

interface NumericRange {
  startNs: bigint;
  endNs: bigint;
}

function instantNs(instantISO: string): bigint {
  return Temporal.Instant.from(instantISO).epochNanoseconds;
}

function toRange(busy: BusyInterval): NumericRange {
  return { startNs: instantNs(busy.startAt), endNs: instantNs(busy.endAt) };
}

// Half-open overlap: back-to-back intervals that only touch pass.
function overlapsAny(
  startNs: bigint,
  endNs: bigint,
  ranges: readonly NumericRange[],
): boolean {
  return ranges.some(
    (range) => startNs < range.endNs && range.startNs < endNs,
  );
}

function rangesBookable(
  startNs: bigint,
  endNs: bigint,
  staffRanges: readonly NumericRange[],
  requiredRanges: readonly NumericRange[],
): boolean {
  return (
    !overlapsAny(startNs, endNs, staffRanges) &&
    !overlapsAny(startNs, endNs, requiredRanges)
  );
}

export function isCandidateBookable(
  candidateOccupied: { occupiedStartAt: string; occupiedEndAt: string },
  staffBusy: readonly BusyInterval[],
  requiredResourceBusy: readonly BusyInterval[],
): boolean {
  return rangesBookable(
    instantNs(candidateOccupied.occupiedStartAt),
    instantNs(candidateOccupied.occupiedEndAt),
    staffBusy.map(toRange),
    requiredResourceBusy.map(toRange),
  );
}

// Steps each window by elapsed granularity from its start instant
// (occupied starts; displayed start = occupied + bufferBefore).
// A candidate is accepted only when its occupied interval fits the
// window, its displayed start is at/after now + notice, its local
// date (location zone) is within max advance, it overlaps neither
// the staff busy set nor the required-resource busy set, and the
// staff daily cap (when set) is not already reached for the date.
// Callers pass windows for one staff member and one local date when
// dailyCount applies (M3 S4 shape).
export function generateCandidates(
  input: GenerateCandidatesInput,
): Candidate[] {
  if (input.closedAllDay) {
    return [];
  }
  if (
    input.maxDailyAppointments != null &&
    (input.dailyCount ?? 0) >= input.maxDailyAppointments
  ) {
    return [];
  }
  const staffRanges = (
    input.busyByStaff.get(input.staffProfileId) ?? []
  ).map(toRange);
  const requiredRanges = input.requiredResourceBusy.map(toRange);
  const earliestStartNs = instantNs(
    addElapsedMinutes(input.nowInstant, input.minNoticeMinutes),
  );
  const maxDate = Temporal.PlainDate.from(
    instantToZonedParts(input.nowInstant, input.timeZone).date,
  )
    .add({ days: input.maxAdvanceDays })
    .toString();

  const candidates: Candidate[] = [];
  for (const window of input.windows) {
    const windowEndNs = instantNs(window.endInstant);
    let occupiedStart = ceilToGranularity(
      window.startInstant,
      input.granularityMinutes,
      window.startInstant,
    );
    for (;;) {
      const startAt = addElapsedMinutes(
        occupiedStart,
        input.bufferBeforeMinutes,
      );
      const occupied = buildOccupiedInterval({
        startAt,
        durationMinutes: input.durationMinutes,
        bufferBeforeMinutes: input.bufferBeforeMinutes,
        bufferAfterMinutes: input.bufferAfterMinutes,
        addonDurationMinutes: input.addonDurationMinutes,
      });
      if (instantNs(occupied.occupiedEndAt) > windowEndNs) {
        break;
      }
      occupiedStart = addElapsedMinutes(
        occupiedStart,
        input.granularityMinutes,
      );
      if (instantNs(startAt) < earliestStartNs) {
        continue;
      }
      const parts = instantToZonedParts(startAt, input.timeZone);
      if (parts.date > maxDate) {
        continue;
      }
      if (
        !rangesBookable(
          instantNs(occupied.occupiedStartAt),
          instantNs(occupied.occupiedEndAt),
          staffRanges,
          requiredRanges,
        )
      ) {
        continue;
      }
      candidates.push({
        startAt,
        occupiedStartAt: occupied.occupiedStartAt,
        occupiedEndAt: occupied.occupiedEndAt,
        endAt: occupied.endAt,
        staffProfileId: input.staffProfileId,
        dstAmbiguous: resolveWallTime(
          parts.date,
          parts.time,
          input.timeZone,
        ).dstAmbiguous,
      });
    }
  }
  return candidates;
}
