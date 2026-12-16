import Link from 'next/link';
import {
  loadAvailabilityEditorData,
  loadBusinessSettingsPageData,
  loadClientDetailData,
} from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { BookingError } from '@/lib/domain/booking/errors';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import { ClientDetailView } from './client-detail';

// Client record route: the detail loader throws NOT_FOUND for an
// anonymised or foreign-tenant client (F2 detail.ts) — that renders
// the removed-state panel; any other failure renders a retry panel.
// Currency, staff names (preferred staff + note authors) resolve
// through the existing plain loaders, tolerating their failure so
// the record itself still renders.

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  const { id } = await params;

  if (!canAccess(role, 'clients')) {
    return (
      <EmptyState
        title="You don't have access to clients"
        message="Ask an owner if you need a change."
      />
    );
  }

  let data: Awaited<ReturnType<typeof loadClientDetailData>>;
  try {
    data = await loadClientDetailData({}, id);
  } catch (error) {
    if (error instanceof BookingError && error.code === 'NOT_FOUND') {
      return (
        <div className="flex w-full max-w-180 flex-col items-start gap-4">
          <Alert variant="danger">
            Client not found in this workspace. They may have been removed.
          </Alert>
          <Button asChild variant="secondary">
            <Link href="/app/clients">Back to clients</Link>
          </Button>
        </div>
      );
    }
    return (
      <div className="flex w-full max-w-180 flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load this client</Alert>
        <Button asChild variant="secondary">
          <Link href={`/app/clients/${id}`}>Try again</Link>
        </Button>
      </div>
    );
  }

  const [settingsData, staffData] = await Promise.all([
    loadBusinessSettingsPageData().catch(() => null),
    loadAvailabilityEditorData({}).catch(() => null),
  ]);
  const currency = settingsData?.settings?.currency ?? 'USD';
  const staff = staffData?.staff ?? [];
  const preferredStaffName =
    staff.find((member) => member.id === data.client.preferredStaffProfileId)
      ?.name ?? null;
  const authorNames: Record<string, string> = {};
  for (const member of staff) {
    authorNames[member.memberId] = member.name;
  }

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <ClientDetailView
        data={data}
        currency={currency}
        preferredStaffName={preferredStaffName}
        authorNames={authorNames}
        canWrite={can(role, 'client:write')}
        canDelete={can(role, 'client:delete')}
        canReveal={can(role, 'client:read:all')}
      />
    </div>
  );
}
