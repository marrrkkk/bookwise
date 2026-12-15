'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/lib/actions/result';
import {
  acceptInvitationInput,
  type AcceptInvitationInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Invitation acceptance form: email is read-only from the invitation
// (the server derives it from the token, never from this form). On
// success the sign-up inside the action usually leaves a session, so
// /app is the target; when it does not, the proxy bounces to
// /login?next=/app and the same destination is reached after sign-in.
export interface InviteAcceptFormProps {
  token: string;
  email: string;
  role: string;
  tenantName: string | null;
  acceptInvitationAction: (
    raw: unknown,
  ) => Promise<
    ActionResult<{ tenantId: string; memberId: string; role: string }>
  >;
}

export function InviteAcceptForm({
  token,
  email,
  role,
  tenantName,
  acceptInvitationAction,
}: InviteAcceptFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AcceptInvitationInput>({
    resolver: zodResolver(acceptInvitationInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { token, displayName: '', password: '' },
  });

  function onSubmit(values: AcceptInvitationInput) {
    setFormError(null);
    startTransition(async () => {
      const result = await acceptInvitationAction({
        token,
        displayName: values.displayName,
        password: values.password,
      });
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<AcceptInvitationInput>, {
            message: fieldMessage,
          }),
        // email is rendered (read-only) so its conflicts bind to the
        // field; anything unrendered (e.g. token) surfaces form-level.
        ['displayName', 'email', 'password'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        router.push('/app');
        router.refresh();
      }
    });
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-text-primary">
        Accept your invitation
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        {tenantName
          ? `You have been invited to join ${tenantName} as ${role}.`
          : `You have been invited to join a workspace as ${role}.`}{' '}
        Create your account to continue.
      </p>

      {formError ? (
        <Alert variant="danger" className="mt-4">
          {formError}
        </Alert>
      ) : null}

      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit(onSubmit)}
      >
        <Field
          id="displayName"
          label="Your name"
          required
          error={errors.displayName?.message}
        >
          <Input
            id="displayName"
            type="text"
            autoComplete="name"
            placeholder="Ada Lovelace"
            className="text-lg"
            {...register('displayName')}
          />
        </Field>
        <Field
          id="invite-email"
          label="Email"
          error={
            // Server fieldErrors may name `email` (already-registered
            // conflict) though it is not in the client schema.
            (errors as Record<string, { message?: string } | undefined>)[
              'email'
            ]?.message
          }
        >
          <Input
            id="invite-email"
            type="email"
            autoComplete="email"
            className="text-lg"
            value={email}
            readOnly
          />
        </Field>
        <Field
          id="password"
          label="Password"
          required
          helper="At least 8 characters."
          error={errors.password?.message}
        >
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            className="text-lg"
            {...register('password')}
          />
        </Field>

        <Button type="submit" size="touch" className="w-full" loading={pending}>
          Accept invitation
        </Button>
      </form>
    </div>
  );
}
