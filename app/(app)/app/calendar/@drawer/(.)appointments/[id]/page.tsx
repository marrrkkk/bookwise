import { AppointmentDrawerRoute } from '../../../../drawer-route';

// Intercepted drawer: soft-navigating to
// /app/calendar/appointments/{id} from the calendar renders the
// appointment panel over the grid (scroll/focus preserved by the
// parallel-route pattern; close is router.back()).

export default async function InterceptedAppointmentDrawerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AppointmentDrawerRoute id={id} variant="panel" />;
}
