import type { ReactNode } from 'react';
import Link from 'next/link';
import { getMyPortalHandler } from '@/lib/actions/me-handlers';
import { loadPublicBookingData } from '@/lib/actions/booking-handlers';
import type { MyAppointment } from '@/lib/domain/me/portal';
import { MagicLinkForm } from '../magic-link-form';
import { formatWhen } from '../format';

// /me home (workflow §9: next appointment card, then past, then
// account). Server component over the handler core; a signed-out or
// unlinked visit renders the magic-link form in place — the callback
// claim (auth/callback) is what links the account. Staff/location
// names ride the public booking loader, manage-page style.
export default async function MyPortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { slug } = await params;
  const { error } = await searchParams;
  const [portal, booking] = await Promise.all([
    getMyPortalHandler({}, { slug }).catch(() => null),
    loadPublicBookingData({}, slug).catch(() => null),
  ]);

  const notice =
    error === 'account-not-found'
      ? "We couldn't find a booking account for that email at this business. Use the email you booked with, then request a new link."
      : error === 'link-invalid'
        ? 'That sign-in link is invalid or has expired. Request a new one below.'
        : null;

  const businessName = booking?.tenant.name ?? null;

  if (!booking) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your bookings
        </h1>
        <p className="text-base text-text-secondary">
          This business is not available.
        </p>
      </div>
    );
  }

  if (!portal?.ok || !portal.data.client) {
    return (
      <div className="flex flex-col gap-4">
        {businessName ? (
          <p className="text-base text-text-secondary">{businessName}</p>
        ) : null}
        <MagicLinkForm slug={slug} notice={notice} />
      </div>
    );
  }

  const staffNameById: Record<string, string> = {};
  const locationById: Record<string, string> = {};
  for (const members of Object.values(booking.staffByService)) {
    for (const member of members) {
      staffNameById[member.staffProfileId] = member.displayName;
    }
  }
  for (const location of booking.locations) {
    locationById[location.id] = location.name;
  }

  const { upcoming, past } = portal.data;
  const [next, ...restUpcoming] = upcoming;

  function appointmentLine(appt: MyAppointment): ReactNode {
    const staffName = staffNameById[appt.staffProfileId];
    const locationName = locationById[appt.locationId];
    return (
      <>
        <span className="text-base text-text-primary">
          {appt.serviceName}
          {staffName ? ` with ${staffName}` : ''}
        </span>{' '}
        <span className="text-base text-text-secondary">
          · {formatWhen(appt.startAt, appt.endAt, appt.timezone)}
          {locationName ? ` · ${locationName}` : ''}
        </span>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-text-primary">
          Your bookings{businessName ? ` at ${businessName}` : ''}
        </h1>
        <p className="text-base text-text-secondary">
          Signed in as {portal.data.client.email ?? 'your booking email'}.
        </p>
      </div>

      {next ? (
        <section
          aria-label="Next appointment"
          data-testid="me-next-card"
          className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-surface p-4"
        >
          <p className="text-sm font-semibold text-text-primary">
            Next appointment
          </p>
          <p>{appointmentLine(next)}</p>
          <p>
            <Link
              className="text-text-brand underline"
              href={`/me/${slug}/appointments/${next.id}`}
            >
              Manage this appointment
            </Link>
          </p>
        </section>
      ) : (
        <p className="text-base text-text-secondary">
          No upcoming appointments. When you book, it will appear here.
        </p>
      )}

      {restUpcoming.length > 0 ? (
        <section
          aria-label="More upcoming appointments"
          className="flex flex-col gap-2"
        >
          <h2 className="text-base font-semibold text-text-primary">
            Coming up
          </h2>
          <ul className="flex flex-col gap-1">
            {restUpcoming.map((appt) => (
              <li key={appt.id}>
                <Link
                  className="text-text-brand underline"
                  href={`/me/${slug}/appointments/${appt.id}`}
                >
                  {appointmentLine(appt)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {past.length > 0 ? (
        <section aria-label="Past appointments" className="flex flex-col gap-2">
          <h2 className="text-base font-semibold text-text-primary">
            Past appointments
          </h2>
          <ul className="flex flex-col gap-1">
            {past.map((appt) => (
              <li key={appt.id} className="text-base text-text-secondary">
                {appointmentLine(appt)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p>
        <Link
          className="text-text-brand underline"
          href={`/me/${slug}/account`}
        >
          Your account
        </Link>
      </p>
    </div>
  );
}
