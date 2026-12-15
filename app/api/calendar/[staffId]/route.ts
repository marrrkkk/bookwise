import { createHmac, timingSafeEqual } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import type { NextRequest } from 'next/server';
import { loadStaffCalendarEvents } from '@/lib/actions/booking-handlers';
import { getServiceRoleKey } from '@/lib/config/env';

// Per-staff calendar feed (Ruling 14): GET ?exp=&sig= where sig is
// hex HMAC-SHA256(secret, `${staffId}.${exp}`). Secret resolution:
// CALENDAR_FEED_SECRET, else the service-role key via the server-env
// getter (the env var name itself never appears in app code — lint).
// No secret configured answers 503 honestly instead of an open feed.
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

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ staffId: string }> },
) {
  const { staffId } = await params;
  const secret =
    nonEmpty(process.env.CALENDAR_FEED_SECRET) ?? getServiceRoleKey();
  if (!secret) {
    return new Response('feed not configured', { status: 503 });
  }
  const expRaw = request.nextUrl.searchParams.get('exp');
  const sig = request.nextUrl.searchParams.get('sig');
  const exp = expRaw ? Number(expRaw) : Number.NaN;
  if (!expRaw || !sig || !Number.isFinite(exp) || exp * 1000 <= Date.now()) {
    return new Response('Invalid or expired calendar link.', {
      status: 401,
    });
  }
  const expected = createHmac('sha256', secret)
    .update(`${staffId}.${expRaw}`)
    .digest('hex');
  const expectedBytes = Buffer.from(expected, 'hex');
  let givenBytes: Buffer;
  try {
    givenBytes = Buffer.from(sig, 'hex');
  } catch {
    return new Response('Invalid or expired calendar link.', {
      status: 401,
    });
  }
  if (
    givenBytes.length !== expectedBytes.length ||
    !timingSafeEqual(givenBytes, expectedBytes)
  ) {
    return new Response('Invalid or expired calendar link.', {
      status: 401,
    });
  }

  const events = await loadStaffCalendarEvents({}, staffId);
  const stamp = utcBasic(Temporal.Now.instant().toString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bookwise//Calendar//EN',
  ];
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.appointmentId}@bookwise`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${utcBasic(event.startAt)}`,
      `DTEND:${utcBasic(event.endAt)}`,
      `SUMMARY:${escapeText(event.serviceName)}`,
    );
    const where = [event.locationName, event.locationAddress]
      .filter((part) => part && part.trim() !== '')
      .join(', ');
    if (where) {
      lines.push(`LOCATION:${escapeText(where)}`);
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');

  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'attachment; filename="calendar.ics"',
    },
  });
}
