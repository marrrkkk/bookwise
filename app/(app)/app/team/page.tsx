import { Users } from 'lucide-react';
import { inviteMemberAction } from '@/lib/actions/team';
import { loadTeamData } from '@/lib/actions/handlers';
import { getServerEnv } from '@/lib/config/env';
import { Avatar, type AvatarColor } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ListRow } from '@/components/ui/list-row';
import { PageHeader } from '@/components/ui/page-header';
import { canAccess, DESTINATIONS, primaryActionFor } from '@/lib/ui/nav';
import { requireTenantContext } from '../guard';
import { InviteDialog } from './invite-dialog';

// Team list (inventory §3.1: staff/front_desk hidden — the guard
// and the nav agree via lib/ui/nav). Readonly sees the list with
// primary actions ABSENT (no Invite button, one shell notice).

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

export default async function TeamPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!canAccess(role, 'team')) {
    return (
      <EmptyState
        icon={<Users aria-hidden="true" className="h-10 w-10" />}
        title="You don't have access to the team page"
        message="Owners and managers manage the team. Ask an owner if you need a change."
      />
    );
  }

  const { members } = await loadTeamData();
  const teamDestination = DESTINATIONS.find((d) => d.id === 'team');
  const inviteAction = teamDestination
    ? primaryActionFor(role, teamDestination)
    : undefined;
  const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Team"
        description="Everyone who works here, their role and services."
        actions={
          inviteAction ? (
            <InviteDialog
              appUrl={appUrl}
              inviteMemberAction={inviteMemberAction}
            />
          ) : undefined
        }
      />
      {members.length === 0 ? (
        <EmptyState
          icon={<Users aria-hidden="true" className="h-10 w-10" />}
          title="No team members yet"
          message="Invite your first colleague to share the calendar."
        />
      ) : (
        <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
          {members.map((member) => (
            <ListRow
              key={member.id}
              href={`/app/team/${member.id}`}
              leading={
                <Avatar
                  name={member.displayName}
                  color={(member.color ?? undefined) as AvatarColor | undefined}
                  size={32}
                />
              }
              primary={
                <span
                  className={
                    member.deactivatedAt ? 'text-text-tertiary' : undefined
                  }
                >
                  {member.displayName}
                </span>
              }
              secondary={`${member.email} · ${member.serviceCount} service${member.serviceCount === 1 ? '' : 's'}`}
              trailing={
                <>
                  <Badge tone="neutral">
                    {ROLE_LABELS[member.role] ?? member.role}
                  </Badge>
                  {member.deactivatedAt ? (
                    <Badge tone="warning">Deactivated</Badge>
                  ) : null}
                </>
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
