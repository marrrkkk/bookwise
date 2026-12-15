import { AppointmentDrawerRoute } from '../../drawer-route';

// Hard-navigation fallback for the intercepted URL: refreshing or
// sharing /app/calendar/appointments/{id} renders the drawer as a
// full page (the @drawer slot shows its default null). The
// canonical /app/appointments/{id} page renders the same content.

export default async function CalendarAppointmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AppointmentDrawerRoute id={id} variant="page" />;
}
