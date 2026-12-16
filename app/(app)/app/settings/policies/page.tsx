import { Temporal } from 'temporal-polyfill';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { loadPolicySettingsData } from '@/lib/actions/policy-handlers';
import { can } from '@/lib/domain/tenancy/permissions';
import { requireTenantContext } from '../../guard';
import { PoliciesClient } from './policies-client';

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

function formatDayMonthYear(instantISO: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO('UTC');
  return `${zoned.day} ${MONTH_SHORT[zoned.month - 1]} ${zoned.year}`;
}

// Policy editor with consequence (S14): current version card, the
// fields form with a live client-facing preview, the enforcement
// warning, and the version history. Saving NEVER edits a version in
// place — it creates the next one (createPolicyVersionAction).
export default async function PoliciesSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!can(role, 'settings:read')) {
    return (
      <EmptyState
        title="Only owners and managers can view policy settings"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  const data = await loadPolicySettingsData();
  const currentWithCount =
    data.versions.find((version) => version.id === data.current?.id) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Policies"
        description="Cancellation and no-show terms your clients see — and the fees behind them."
      />

      {data.current ? (
        <p className="text-base text-text-primary">
          Current policy · v{data.current.version} · since{' '}
          {formatDayMonthYear(data.current.effective_from)}
        </p>
      ) : (
        <p className="text-base text-text-primary">
          No policy version yet — saving creates version 1.
        </p>
      )}

      <PoliciesClient
        key={data.current?.id ?? 'none'}
        current={currentWithCount}
        canWrite={can(role, 'settings:write')}
      />

      <section
        aria-label="Policy version history"
        className="flex flex-col gap-2"
      >
        <h2 className="text-base font-semibold text-text-primary">
          Version history
        </h2>
        {data.versions.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No versions yet. The first booking creates the default terms
            automatically if you save nothing here.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {data.versions.map((version) => (
              <li key={version.id} className="text-sm text-text-secondary">
                v{version.version} · since{' '}
                {formatDayMonthYear(version.effective_from)} ·{' '}
                {version.appointmentCount}{' '}
                {version.appointmentCount === 1
                  ? 'appointment keeps'
                  : 'appointments keep'}{' '}
                this version
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
