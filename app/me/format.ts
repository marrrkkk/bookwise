import { Temporal } from 'temporal-polyfill';

// /me date labels (Temporal only, mirroring manage-client.tsx): the
// appointment's stored zone names the wall time it was booked in.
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
const WEEKDAY_SHORT = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function wall12(hour: number, minute: number): string {
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad2(minute)} ${suffix}`;
}

export function formatDateTime(instantISO: string, timeZone: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[zoned.dayOfWeek - 1]} ${zoned.day} ${MONTH_SHORT[zoned.month - 1]}, ${wall12(zoned.hour, zoned.minute)}`;
}

export function formatPlainDate(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_SHORT[date.dayOfWeek - 1]} ${date.day} ${MONTH_SHORT[date.month - 1]}`;
}

export function formatWhen(
  startISO: string,
  endISO: string,
  timeZone: string,
): string {
  const start = Temporal.Instant.from(startISO).toZonedDateTimeISO(timeZone);
  const end = Temporal.Instant.from(endISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[start.dayOfWeek - 1]} ${start.day} ${MONTH_SHORT[start.month - 1]} · ${wall12(start.hour, start.minute)} – ${wall12(end.hour, end.minute)} (${timeZone})`;
}

export function formatDayMonthYear(instantISO: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO('UTC');
  return `${zoned.day} ${MONTH_SHORT[zoned.month - 1]} ${zoned.year}`;
}
