'use client';

import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CopyField } from '@/components/ui/copy-field';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { ActionResult } from '@/lib/actions/result';
import {
  inviteMemberInput,
  type InviteMemberInput,
} from '@/lib/domain/tenancy/schema';
import { ROLES } from '@/lib/domain/tenancy/permissions';
import { applyActionError } from '@/app/form-utils';

// Invite dialog (inventory: /app/team/invite is a Dialog): email +
// role → inviteMemberAction. On success the acceptance link is
// shown once via CopyField (email delivery lands Phase 8 — the
// link display is the honest dev/CI path, see the Phase 3 report).

export interface InviteDialogProps {
  appUrl: string;
  inviteMemberAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ token: string; invitationId: string }>>;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

export function InviteDialog({
  appUrl,
  inviteMemberAction,
}: InviteDialogProps) {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<InviteMemberInput>({
    resolver: zodResolver(inviteMemberInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { email: '', role: 'staff' },
  });

  function onSubmit(values: InviteMemberInput) {
    setFormError(null);
    startTransition(async () => {
      const result = await inviteMemberAction(values);
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<InviteMemberInput>, {
            message: fieldMessage,
          }),
        ['email', 'role'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setInviteLink(`${appUrl}/invite/${result.data.token}`);
      }
    });
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setInviteLink(null);
      setFormError(null);
    }
  }

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        Invite member
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent size="sm">
          <DialogHeader
            title="Invite a team member"
            description="They get an email with a link to join. The invitation expires in 7 days."
          />
          {inviteLink ? (
            <div className="flex flex-col gap-4">
              <Alert variant="success">
                Invitation created. Share this link with them:
              </Alert>
              <CopyField
                id="new-invite-link"
                label="Invitation link"
                value={inviteLink}
              />
              <DialogFooter>
                <Button type="button" onClick={() => handleOpenChange(false)}>
                  Done
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={handleSubmit(onSubmit)}
            >
              {formError ? <Alert variant="danger">{formError}</Alert> : null}
              <Field
                id="invite-email"
                label="Email"
                required
                error={errors.email?.message}
              >
                <Input
                  id="invite-email"
                  type="email"
                  autoComplete="email"
                  {...register('email')}
                />
              </Field>
              <Field
                id="inv-role"
                label="Role"
                required
                error={errors.role?.message}
              >
                <Select id="inv-role" {...register('role')}>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </Select>
              </Field>
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={pending}>
                  Send invitation
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
