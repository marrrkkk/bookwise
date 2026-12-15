// Calendar-local time formatting (Temporal math, manual wall-clock
// labels). No shared time formatter exists in lib/format yet (only
// money/duration live there); the public booking client duplicates
// the same shape locally, so the calendar keeps its own small helper
// beside its components until a shared one lands. Anchored labels
// use the LOCATION zone from the appointment/loader, never the
// viewer's clock zone, per S07/S08.

import { Temporal } from 'temporal-polyfill';

export const WEEKDAY_SHORT = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;
export const WEEKDAY_LONG = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function zoned(instantISO: string, timeZone: string) {
  return Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
}

/** Plain date (YYYY-MM-DD) of an instant in the given zone. */
export function plainDateOf(instantISO: string, timeZone: string): string {
  return zoned(instantISO, timeZone).toPlainDate().toString();
}

/** Minutes since local midnight for an instant in the zone (grid positioning). */
export function minutesOfDay(instantISO: string, timeZone: string): number {
  const parts = zoned(instantISO, timeZone);
  return parts.hour * 60 + parts.minute;
}

export function wallTimeLabel(parts: { hour: number; minute: number }): string {
  const suffix = parts.hour < 12 ? 'am' : 'pm';
  const hour = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  return `${hour}:${pad2(parts.minute)} ${suffix}`;
}

export function timeLabel(instantISO: string, timeZone: string): string {
  return wallTimeLabel(zoned(instantISO, timeZone));
}

export function timeRangeLabel(
  startAt: string,
  endAt: string,
  timeZone: string,
): string {
  return `${timeLabel(startAt, timeZone)} – ${timeLabel(endAt, timeZone)}`;
}

/** `9 am` gutter label for an hour-of-day (S07 wireframe). */
export function hourLabel(hour: number): string {
  if (hour === 0) return '12 am';
  if (hour === 12) return '12 pm';
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}

export function dateShortLabel(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_SHORT[date.dayOfWeek - 1]} ${date.day} ${MONTH_SHORT[date.month - 1]}`;
}

export function dateLongLabel(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_LONG[date.dayOfWeek - 1]} ${date.day} ${MONTH_LONG[date.month - 1]}`;
}

export function weekdayLabel(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return WEEKDAY_LONG[date.dayOfWeek - 1] as string;
}

export function monthLabel(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${MONTH_LONG[date.month - 1]} ${date.year}`;
}

/** Elapsed minutes between two instants (may be fractional at sub-minute edges; truncated). */
export function elapsedMinutes(startISO: string, endISO: string): number {
  const diffNs =
    Temporal.Instant.from(endISO).epochNanoseconds -
    Temporal.Instant.from(startISO).epochNanoseconds;
  return Number(diffNs / 60_000_000_000n);
}

export function addMinutes(instantISO: string, minutes: number): string {
  return Temporal.Instant.from(instantISO).add({ minutes }).toString();
}

/** Snap an instant down to a wall-clock granularity grid in the zone. */
export function snapInstantDown(
  instantISO: string,
  timeZone: string,
  granularityMinutes: number,
): string {
  const parts = zoned(instantISO, timeZone);
  const snappedMinute =
    Math.floor(parts.minute / granularityMinutes) * granularityMinutes;
  return parts
    .with({
      minute: snappedMinute,
      second: 0,
      millisecond: 0,
      microsecond: 0,
      nanosecond: 0,
    })
    .toInstant()
    .toString();
}

export function snapInstantUp(
  instantISO: string,
  timeZone: string,
  granularityMinutes: number,
): string {
  const down = snapInstantDown(instantISO, timeZone, granularityMinutes);
  if (Temporal.Instant.from(down).equals(Temporal.Instant.from(instantISO))) {
    return instantISO;
  }
  return addMinutes(down, granularityMinutes);
}

/** Instant at a plain date + minutes-of-day in the zone (grid drop targets). */
export function instantAtMinutes(
  plainDate: string,
  minutes: number,
  timeZone: string,
): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return Temporal.PlainDateTime.from(
    `${plainDate}T${pad2(hour)}:${pad2(minute)}:00`,
  )
    .toZonedDateTime(timeZone)
    .toInstant()
    .toString();
}

/** Hold countdown `9:41 left` (minutes:seconds), `0:00 left` once expired. */
export function countdownLabel(expiresAt: string, nowISO: string): string {
  const diffNs =
    Temporal.Instant.from(expiresAt).epochNanoseconds -
    Temporal.Instant.from(nowISO).epochNanoseconds;
  const totalSeconds = diffNs <= 0n ? 0 : Number(diffNs / 1_000_000_000n);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${pad2(seconds)} left`;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] as string).charAt(0).toUpperCase();
  return `${(parts[0] as string).charAt(0)}${(parts[parts.length - 1] as string).charAt(0)}`.toUpperCase();
}

/** Monday-start week containing a plain date (ISO weeks, Mon–Sun). */
export function weekStartOf(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return date.subtract({ days: date.dayOfWeek - 1 }).toString();
}

export function addPlainDays(plainDate: string, days: number): string {
  return Temporal.PlainDate.from(plainDate).add({ days }).toString();
}

/** `HH:mm` wall time of an instant in the zone (native time inputs). */
export function wallClockValue(instantISO: string, timeZone: string): string {
  const parts = zoned(instantISO, timeZone);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** Instant from a plain date + `HH:mm` wall time in the zone (native inputs). */
export function instantFromWall(
  plainDate: string,
  wallTime: string,
  timeZone: string,
): string {
  return Temporal.PlainDateTime.from(`${plainDate}T${wallTime}:00`)
    .toZonedDateTime(timeZone)
    .toInstant()
    .toString();
}
