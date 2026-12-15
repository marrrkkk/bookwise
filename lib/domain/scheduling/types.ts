// Scheduling boundary types (Phase 5, Ruling 7). Instants cross
// these APIs as ISO strings and wall-clock rules as 'YYYY-MM-DD' /
// 'HH:mm' strings: Temporal objects stay inside the functions that
// compute with them, so callers never need one to state a value.

export interface PlainWindowInput {
  // 'YYYY-MM-DD', a plain calendar day in the location zone.
  date: string;
  // 'HH:mm' wall-clock start in the location zone.
  startTime: string;
  // 'HH:mm' wall-clock end (exclusive) in the location zone.
  endTime: string;
  // IANA zone of the location whose wall clock the rule speaks.
  timeZone: string;
}

export interface MaterialisedWindow {
  startInstant: string;
  endInstant: string;
  // True when the start or end wall time falls in a fall-back
  // overlap (the earlier occurrence was used). Always populated.
  dstAmbiguous?: boolean;
}

export interface ResolvedWallTime {
  instant: string;
  // True when the wall time occurs twice (fall-back overlap).
  dstAmbiguous: boolean;
  // True when the wall time does not exist (spring-forward gap);
  // the instant is then the transition edge.
  inGap: boolean;
}

export interface ZonedParts {
  // 'YYYY-MM-DD' in the requested zone.
  date: string;
  // 'HH:mm:ss' in the requested zone.
  time: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  // 0 = Sunday .. 6 = Saturday (Postgres dow convention).
  weekday: number;
}

export interface OccupiedInput {
  // ISO instant the customer is told: the service start.
  startAt: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  // Add-on durations extend the service before buffers (Ruling 7).
  addonDurationMinutes?: number;
}

export interface OccupiedInterval {
  occupiedStartAt: string;
  occupiedEndAt: string;
  // Service end (before the after-buffer): start + duration + addons.
  endAt: string;
}

export interface BusyInterval {
  // Half-open [startAt, endAt) ISO instants, already occupied
  // (buffers included) by an appointment, block, hold or session.
  startAt: string;
  endAt: string;
}

export interface Candidate {
  // Display/service start = occupied start + bufferBefore.
  startAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  endAt: string;
  staffProfileId: string;
  // True when the display wall time occurs twice in the zone.
  dstAmbiguous?: boolean;
}

export interface GenerateCandidatesInput {
  // Materialised [startInstant, endInstant) windows; a closed day
  // is represented by no windows, never by a wall-clock rule here.
  windows: readonly MaterialisedWindow[];
  // Occupied busy intervals keyed by staff profile id.
  busyByStaff: ReadonlyMap<string, readonly BusyInterval[]>;
  // Busy intervals unioned by the caller over REQUIRED resources
  // only. Optional resources are never passed: they never filter.
  requiredResourceBusy: readonly BusyInterval[];
  staffProfileId: string;
  // Per-staff service duration (override already resolved by the
  // caller), before add-ons.
  durationMinutes: number;
  addonDurationMinutes?: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  granularityMinutes: number;
  // The database now() as an ISO instant; never a local clock.
  nowInstant: string;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  // Location zone, used for the max-advance local-date math. There
  // is deliberately no tenant/viewer zone field (sched-tz-02).
  timeZone: string;
  // Appointments already held by this staff member on the local
  // date of the windows (maxDailyAppointments cap, Ruling 9).
  dailyCount?: number;
  maxDailyAppointments?: number | null;
  // True closes the day outright; empty windows already mean this,
  // so the flag only wins over a contradictory non-empty input.
  closedAllDay?: boolean;
}
