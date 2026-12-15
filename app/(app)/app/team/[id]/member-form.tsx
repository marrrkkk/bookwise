'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Avatar, type AvatarColor } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Section } from '@/components/ui/section';
import { Select } from '@/components/ui/select';
import type { ActionResult } from '@/lib/actions/result';
import type { MemberRecord } from '@/lib/domain/tenancy/members';
import {
  capabilitiesForRole,
  ROLES,
  type Role,
} from '@/lib/domain/tenancy/permissions';
import { STAFF_COLORS } from '@/lib/domain/tenancy/schema';

// Member detail sections (07-workflows/05 §2.8/§3): profile facts,
// role change with the capability delta stated, services checklist,
// and deactivate/reactivate with its consequence. Each section
// saves explicitly through its own action; domain errors (last
// owner, self-role) surface verbatim in the section's alert.

export interface MemberFormProps {
  member: MemberRecord;
  services: Array<{ id: string; name: string }>;
  ownerCount: number;
  isSelf: boolean;
  canWriteTeam: boolean;
  canChangeRole: boolean;
  updateMemberAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ memberId: string }>>;
  changeMemberRoleAction: (raw: unknown) => Promise<
    ActionResult<{
      memberId: string;
      previousRole: string;
      role: string;
      added: string[];
      removed: string[];
    }>
  >;
  setStaffServicesAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ memberId: string; serviceIds: string[] }>>;
  deactivateMemberAction: (raw: unknown) => Promise<
    ActionResult<{
      memberId: string;
      alreadyDeactivated: boolean;
      sessionEnd: boolean;
    }>
  >;
  reactivateMemberAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ memberId: string; alreadyActive: boolean }>>;
  signOutAction: () => Promise<ActionResult<null>>;
}

const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

function roleDeltaText(member: MemberRecord, next: Role): string {
  const before = new Set(capabilitiesForRole(member.role));
  const after = new Set(capabilitiesForRole(next));
  const added = [...after].filter((c) => !before.has(c));
  const removed = [...before].filter((c) => !after.has(c));
  const parts: string[] = [];
  if (next === 'manager' && member.role !== 'manager') {
    parts.push(
      "Managers can see all appointments, all clients and revenue, and change settings. They can't access billing or delete the business.",
    );
  }
  if (next === 'owner') {
    parts.push(
      'Owners can delete the business and manage billing and payments.',
    );
  }
  if (added.length > 0) {
    parts.push(`Adds: ${added.join(', ')}.`);
  }
  if (removed.length > 0) {
    parts.push(`Removes: ${removed.join(', ')}.`);
  }
  return parts.join(' ');
}

export function MemberForm(props: MemberFormProps) {
  const { member, services, ownerCount, isSelf } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [displayName, setDisplayName] = useState(member.displayName);
  const [color, setColor] = useState<AvatarColor>(
    (member.color ?? 'data-1') as AvatarColor,
  );
  const [selectedRole, setSelectedRole] = useState<Role>(member.role);
  const [serviceIds, setServiceIds] = useState<string[]>(member.serviceIds);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [servicesNotice, setServicesNotice] = useState<string | null>(null);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [confirmingDeactivate, setConfirmingDeactivate] = useState(false);

  const roleChanged = selectedRole !== member.role;
  const isLastOwner =
    member.role === 'owner' && ownerCount <= 1 && !member.deactivatedAt;

  function saveProfile() {
    setProfileError(null);
    setProfileNotice(null);
    startTransition(async () => {
      const result = await props.updateMemberAction({
        memberId: member.id,
        displayName: displayName.trim(),
        ...(member.staffProfileId ? { color } : {}),
      });
      if (!result.ok) {
        setProfileError(result.message);
        return;
      }
      setProfileNotice('Profile saved.');
      router.refresh();
    });
  }

  function saveRole() {
    setRoleError(null);
    setRoleNotice(null);
    startTransition(async () => {
      const result = await props.changeMemberRoleAction({
        memberId: member.id,
        role: selectedRole,
      });
      if (!result.ok) {
        setRoleError(result.message);
        return;
      }
      const added = result.data.added.join(', ');
      const removed = result.data.removed.join(', ');
      setRoleNotice(
        `Role changed to ${ROLE_LABELS[selectedRole as Role]}.` +
          (added ? ` Added: ${added}.` : '') +
          (removed ? ` Removed: ${removed}.` : ''),
      );
      router.refresh();
    });
  }

  function saveServices() {
    setServicesError(null);
    setServicesNotice(null);
    startTransition(async () => {
      const result = await props.setStaffServicesAction({
        memberId: member.id,
        serviceIds,
      });
      if (!result.ok) {
        setServicesError(result.message);
        return;
      }
      setServicesNotice('Services saved.');
      router.refresh();
    });
  }

  function deactivate() {
    setLifecycleError(null);
    startTransition(async () => {
      const result = await props.deactivateMemberAction({
        memberId: member.id,
      });
      if (!result.ok) {
        setLifecycleError(result.message);
        setConfirmingDeactivate(false);
        return;
      }
      if (result.data.sessionEnd) {
        await props.signOutAction();
        router.push('/login');
        return;
      }
      router.refresh();
    });
  }

  function reactivate() {
    setLifecycleError(null);
    startTransition(async () => {
      const result = await props.reactivateMemberAction({
        memberId: member.id,
      });
      if (!result.ok) {
        setLifecycleError(result.message);
        return;
      }
      router.refresh();
    });
  }

  if (!props.canWriteTeam && !props.canChangeRole) {
    return (
      <div className="flex flex-col gap-6">
        <Section heading="Profile">
          <p className="text-sm text-text-secondary">
            {member.displayName} · {member.email} · {ROLE_LABELS[member.role]}
          </p>
        </Section>
        <Section heading="Services">
          <p className="text-sm text-text-secondary">
            {member.staffProfileId
              ? member.serviceIds.length > 0
                ? `Offers ${member.serviceIds
                    .map((id) => services.find((s) => s.id === id)?.name ?? id)
                    .join(', ')}.`
                : 'No services assigned yet.'
              : 'This member is not bookable, so services do not apply.'}
          </p>
        </Section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <Section
        heading="Profile"
        description="Name shown across the workspace and booking page."
      >
        <div className="flex flex-col gap-4">
          {profileError ? <Alert variant="danger">{profileError}</Alert> : null}
          {profileNotice ? (
            <Alert variant="success">{profileNotice}</Alert>
          ) : null}
          <Field id="member-name" label="Display name" required>
            <Input
              id="member-name"
              type="text"
              value={displayName}
              disabled={!props.canWriteTeam || pending}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </Field>
          {member.staffProfileId ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-text-primary">Colour</p>
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Staff colour"
              >
                {STAFF_COLORS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-label={`Colour ${option}`}
                    aria-pressed={color === option}
                    disabled={!props.canWriteTeam || pending}
                    onClick={() => setColor(option)}
                    className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed"
                  >
                    <Avatar
                      name={member.displayName}
                      color={option}
                      size={32}
                    />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {props.canWriteTeam ? (
            <div>
              <Button type="button" loading={pending} onClick={saveProfile}>
                Save profile
              </Button>
            </div>
          ) : null}
        </div>
      </Section>

      <Section
        heading="Role"
        description="Changing a role explains what changes before you save."
      >
        <div className="flex flex-col gap-4">
          {roleError ? <Alert variant="danger">{roleError}</Alert> : null}
          {roleNotice ? <Alert variant="success">{roleNotice}</Alert> : null}
          <Field
            id="member-role"
            label="Role"
            required
            helper={
              isSelf
                ? "You can't change your own role. Ask another owner to change it."
                : undefined
            }
          >
            <Select
              id="member-role"
              value={selectedRole}
              disabled={isSelf || !props.canChangeRole || pending}
              onChange={(e) => setSelectedRole(e.target.value as Role)}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </Select>
          </Field>
          {roleChanged ? (
            <Alert variant="info">
              {member.displayName} is a {ROLE_LABELS[member.role].toLowerCase()}
              . {roleDeltaText(member, selectedRole)}
            </Alert>
          ) : null}
          {isLastOwner && roleChanged && selectedRole !== 'owner' ? (
            <Alert variant="warning">
              This business must keep at least one active owner. Promote another
              owner first.
            </Alert>
          ) : null}
          {props.canChangeRole && !isSelf && roleChanged ? (
            <div>
              <Button type="button" loading={pending} onClick={saveRole}>
                Change role to {ROLE_LABELS[selectedRole]}
              </Button>
            </div>
          ) : null}
        </div>
      </Section>

      <Section
        heading="Services"
        description="Services this member can be booked for."
      >
        <div className="flex flex-col gap-4">
          {servicesError ? (
            <Alert variant="danger">{servicesError}</Alert>
          ) : null}
          {servicesNotice ? (
            <Alert variant="success">{servicesNotice}</Alert>
          ) : null}
          {member.staffProfileId ? (
            <>
              <div className="flex flex-col gap-2">
                {services.length === 0 ? (
                  <p className="text-sm text-text-secondary">
                    No services exist yet. Add one from onboarding or Services.
                  </p>
                ) : (
                  services.map((service) => (
                    <Checkbox
                      key={service.id}
                      id={`srv-${service.id}`}
                      label={service.name}
                      checked={serviceIds.includes(service.id)}
                      disabled={!props.canWriteTeam || pending}
                      onCheckedChange={(checked) =>
                        setServiceIds((current) =>
                          checked === true
                            ? [...current, service.id]
                            : current.filter((id) => id !== service.id),
                        )
                      }
                    />
                  ))
                )}
              </div>
              {props.canWriteTeam && services.length > 0 ? (
                <div>
                  <Button
                    type="button"
                    loading={pending}
                    onClick={saveServices}
                  >
                    Save services
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-text-secondary">
              This member is not bookable, so services do not apply.
            </p>
          )}
        </div>
      </Section>

      <Section heading="Access">
        <div className="flex flex-col gap-4">
          {lifecycleError ? (
            <Alert variant="danger">{lifecycleError}</Alert>
          ) : null}
          {member.deactivatedAt ? (
            <>
              <p className="text-sm text-text-secondary">
                This member is deactivated and cannot sign in or be booked.
              </p>
              {props.canWriteTeam ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={pending}
                    onClick={reactivate}
                  >
                    Reactivate member
                  </Button>
                </div>
              ) : null}
            </>
          ) : confirmingDeactivate ? (
            <>
              <Alert variant="warning">
                Deactivate {member.displayName}? They will no longer be able to
                sign in or be booked. Their past appointments stay.
                {isSelf ? ' Your session will end.' : ''}
              </Alert>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => setConfirmingDeactivate(false)}
                >
                  Keep member
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  loading={pending}
                  onClick={deactivate}
                >
                  Deactivate member
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button
                type="button"
                variant="danger"
                disabled={!props.canWriteTeam || pending}
                onClick={() => setConfirmingDeactivate(true)}
              >
                Deactivate member
              </Button>
              {isSelf ? (
                <p className="mt-2 text-sm text-text-secondary">
                  Deactivating yourself ends your session.
                </p>
              ) : null}
              {isLastOwner ? (
                <p className="mt-2 text-sm text-text-secondary">
                  This business must keep at least one active owner.
                </p>
              ) : null}
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}
