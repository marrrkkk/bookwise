import Link from 'next/link';
import { signOutAction } from '@/lib/actions/auth';
import {
  changeMemberRoleAction,
  deactivateMemberAction,
  reactivateMemberAction,
  setStaffServicesAction,
  updateMemberAction,
} from '@/lib/actions/team';
import { loadMemberData } from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import { MemberForm } from './member-form';

// Member detail (inventory: profile, role, services, colour).
// Same §3.1 guard as the list; role editing needs team:role and
// never applies to your own row (auth-09 UI leg — the domain
// refuses regardless).

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

export default async function MemberDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  const { id } = await params;

  if (!canAccess(role, 'team')) {
    return (
      <EmptyState
        title="You don't have access to the team page"
        message="Owners and managers manage the team. Ask an owner if you need a change."
      />
    );
  }

  const data = await loadMemberData({}, id);

  if (!data.member) {
    return (
      <div className="flex w-full max-w-180 flex-col gap-4">
        <PageHeader title="Team member" />
        <Alert variant="danger">
          Member not found in this workspace.{' '}
          <Link
            href="/app/team"
            className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
          >
            Back to the team list
          </Link>
        </Alert>
      </div>
    );
  }

  const member = data.member;

  return (
    <div className="flex w-full max-w-180 flex-col gap-6">
      <PageHeader
        title={member.displayName}
        description={member.email}
        actions={
          <span className="flex items-center gap-2">
            <Badge tone="neutral">
              {ROLE_LABELS[member.role] ?? member.role}
            </Badge>
            {member.deactivatedAt ? (
              <Badge tone="warning">Deactivated</Badge>
            ) : null}
          </span>
        }
      />
      <MemberForm
        member={member}
        services={data.services}
        ownerCount={data.ownerCount}
        isSelf={member.id === data.actorMemberId}
        canWriteTeam={can(role, 'team:write')}
        canChangeRole={can(role, 'team:role')}
        updateMemberAction={updateMemberAction}
        changeMemberRoleAction={changeMemberRoleAction}
        setStaffServicesAction={setStaffServicesAction}
        deactivateMemberAction={deactivateMemberAction}
        reactivateMemberAction={reactivateMemberAction}
        signOutAction={signOutAction}
      />
    </div>
  );
}
