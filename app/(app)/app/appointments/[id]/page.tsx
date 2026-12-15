import { EmptyState } from '@/components/ui/empty-state';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import { AppointmentDrawerRoute } from '../../calendar/drawer-route';

// Full-page fallback for /app/appointments/{id} (04 §2.3 canonical
// URL): direct visits, refreshes and shared links render the same
// drawer content as a page instead of a panel.

export default async function AppointmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  if (!canAccess(role, 'calendar')) {
    return (
      <EmptyState
        title="You don't have access to appointments"
        message="Ask an owner if you need a change."
      />
    );
  }
  const { id } = await params;
  return <AppointmentDrawerRoute id={id} variant="page" />;
}
