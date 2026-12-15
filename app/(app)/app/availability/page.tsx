import {
  loadAvailabilityEditorData,
  loadLocationsPageData,
} from '@/lib/actions/handlers';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../guard';
import { AvailabilityEditor } from './availability-editor';

// Availability editor (S11): server page resolves the viewer (own
// staff profile first, ?staff= deep link honoured), loads the
// editor data for that member plus the location list, and hands
// everything to the client island. Capability-derived visibility
// (canEdit/canApprove) comes from the session role here; the
// handlers re-check authorisation on every write regardless.
export default async function AvailabilityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!canAccess(role, 'availability')) {
    return (
      <EmptyState
        title="You don't have access to availability"
        message="Ask an owner if you need a change."
      />
    );
  }

  const query = await searchParams;
  const staffParam =
    typeof query.staff === 'string' && query.staff !== ''
      ? query.staff
      : null;

  const [base, locationsData] = await Promise.all([
    loadAvailabilityEditorData({}),
    loadLocationsPageData(),
  ]);
  const ownStaffProfileId =
    base.staff.find((member) => member.memberId === ctx.memberId)?.id ??
    null;
  const selectedStaffProfileId =
    (staffParam &&
      base.staff.some((member) => member.id === staffParam) &&
      staffParam) ||
    ownStaffProfileId ||
    base.staff[0]?.id ||
    null;
  const data = selectedStaffProfileId
    ? await loadAvailabilityEditorData({}, selectedStaffProfileId)
    : base;

  const canEdit =
    can(role, 'availability:write:own') ||
    can(role, 'availability:write:all');
  const canApprove = can(role, 'availability:write:all');

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader
        title="Availability"
        description="Weekly hours, date overrides and time off."
      />
      <AvailabilityEditor
        staff={data.staff}
        staffProfileId={selectedStaffProfileId}
        rulesByWeekday={data.rulesByWeekday}
        overrides={data.overrides}
        timeOff={data.timeOff}
        locations={locationsData.locations.map((location) => ({
          id: location.id,
          name: location.name,
        }))}
        canEdit={canEdit}
        canApprove={canApprove}
        ownStaffProfileId={ownStaffProfileId}
      />
    </div>
  );
}
