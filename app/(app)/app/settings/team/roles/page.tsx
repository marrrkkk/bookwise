import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Section } from '@/components/ui/section';
import {
  ALL_CAPABILITIES,
  capabilitiesForRole,
  ROLES,
} from '@/lib/domain/tenancy/permissions';
import { requireTenantContext } from '../../../guard';

// Team roles (v1 read-only matrix, inventory): every role's
// capabilities rendered from the canonical permissions matrix —
// the same source the RLS SQL is generated from, so this page can
// never drift from enforcement. Grouped by capability prefix.

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

const ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: 'Full control, including billing, payments and deleting the business.',
  manager:
    'Runs the business day to day. Cannot access billing or delete the business.',
  staff: 'Own appointments and own clients; can offer bookable services.',
  front_desk:
    'Books and manages appointments and clients for the whole business.',
  readonly: 'Can look at everything listed, change nothing.',
};

function groupLabel(capability: string): string {
  const prefix = capability.split(':')[0] ?? capability;
  const labels: Record<string, string> = {
    appointment: 'Appointments',
    client: 'Clients',
    sale: 'Sales',
    service: 'Services',
    availability: 'Availability',
    team: 'Team',
    settings: 'Settings',
    platform: 'Platform',
    insights: 'Insights',
  };
  return labels[prefix] ?? prefix;
}

export default async function TeamRolesPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (role !== 'owner' && role !== 'manager') {
    return (
      <EmptyState
        title="Role details are for owners and managers"
        message="Your own account settings are under Settings → Account."
      />
    );
  }

  const groups = [...new Set(ALL_CAPABILITIES.map(groupLabel))];

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Team roles"
        description="What each role can do. This matrix is read-only — role changes happen on the Team page."
      />
      {ROLES.map((roleName) => {
        const capabilities = capabilitiesForRole(roleName);
        return (
          <Section
            key={roleName}
            heading={ROLE_LABELS[roleName] ?? roleName}
            description={ROLE_DESCRIPTIONS[roleName]}
          >
            <div className="flex flex-col gap-4">
              {groups.map((group) => {
                const inGroup = ALL_CAPABILITIES.filter(
                  (capability) =>
                    groupLabel(capability) === group &&
                    capabilities.includes(capability),
                );
                if (inGroup.length === 0) {
                  return null;
                }
                return (
                  <div key={group} className="flex flex-col gap-1">
                    <h3 className="text-sm font-medium text-text-primary">
                      {group}
                    </h3>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1">
                      {inGroup.map((capability) => (
                        <li
                          key={capability}
                          className="font-mono text-xs text-text-secondary"
                        >
                          {capability}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </Section>
        );
      })}
    </div>
  );
}
