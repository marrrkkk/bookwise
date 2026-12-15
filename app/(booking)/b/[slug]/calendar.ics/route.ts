import { Temporal } from 'temporal-polyfill';
import type { NextRequest } from 'next/server';
import {
  loadPublicBookingData,
  previewManageHandler,
} from '@/lib/actions/booking-handlers';

// Single-appointment .ics download (S05, Ruling 14): the token in the
// query is verified through the same preview read the manage page
// uses, and the appointment must match it — a guessed id with someone
// else's token (or vice versa) answers the same 404.
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function utcBasic(instantISO: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO('UTC');
  return `${zoned.year}${pad2(zoned.month)}${pad2(zoned.day)}T${pad2(zoned.hour)}${pad2(zoned.minute)}${pad2(zoned.second)}Z`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const appointmentId = request.nextUrl.searchParams.get('appointment');
  const token = request.nextUrl.searchParams.get('token');
  if (!appointmentId || !token) {
    return new Response('This link is no longer valid.', { status: 404 });
  }
  const preview = await previewManageHandler({}, { token });
  if (!preview.ok || preview.data.appointmentId !== appointmentId) {
    return new Response('This link is no longer valid.', { status: 404 });
  }
  const view = preview.data;
  const data = await loadPublicBookingData({}, slug).catch(() => null);
  const location =
    data?.locations.find((candidate) => candidate.id === view.locationId) ??
    null;
  const staffName = data
    ? Object.values(data.staffByService)
        .flat()
        .find((member) => member.staffProfileId === view.staffProfileId)
        ?.displayName
    : undefined;

  const summary = staffName
    ? `${view.serviceName} with ${staffName}`
    : view.serviceName;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bookwise//Booking//EN',
    'BEGIN:VEVENT',
    `UID:${view.appointmentId}@bookwise`,
    `DTSTAMP:${utcBasic(Temporal.Now.instant().toString())}`,
    `DTSTART:${utcBasic(view.startAt)}`,
    `DTEND:${utcBasic(view.endAt)}`,
    `SUMMARY:${escapeText(summary)}`,
    ...(location
      ? [
          `LOCATION:${escapeText(
            [location.name, location.address].filter(Boolean).join(', '),
          )}`,
        ]
      : []),
    ...(view.freeUntil
      ? [
          `DESCRIPTION:${escapeText(`Free cancellation until ${view.freeUntil}.`)}`,
        ]
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'attachment; filename="booking.ics"',
    },
  });
}
