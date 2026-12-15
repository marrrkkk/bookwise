'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/lib/actions/result';
import {
  requestResetInput,
  type RequestResetInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Verify-email screen: static explanation + resend form. The resend
// action always resolves ok (rate-limited server-side, keyed
// `resend:<email>`), so the success copy never confirms whether the
// email has an account.
export interface VerifyEmailFormProps {
  resendConfirmationAction: (raw: unknown) => Promise<ActionResult<null>>;
  initialEmail?: string;
}

export function VerifyEmailForm({
  resendConfirmationAction,
  initialEmail,
}: VerifyEmailFormProps) {
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    getValues,
    setError,
    formState: { errors },
  } = useForm<RequestResetInput>({
    resolver: zodResolver(requestResetInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { email: initialEmail ?? '' },
  });

  function onSubmit(values: RequestResetInput) {
    setFormError(null);
    setSent(false);
    startTransition(async () => {
      const result = await resendConfirmationAction(values);
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<RequestResetInput>, {
            message: fieldMessage,
          }),
        ['email'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setSent(true);
      }
    });
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-text-primary">
        Check your email
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        We sent a verification link to finish setting up your account.
        Open it to continue — if it does not arrive within a few
        minutes, check spam, or resend it below.
      </p>

      {sent ? (
        <Alert variant="success" className="mt-4">
          If an account exists for {getValues('email')}, a new
          verification link is on its way.
        </Alert>
      ) : null}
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
          id="email"
          label="Email"
          required
          error={errors.email?.message}
        >
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@yourbusiness.com"
            className="text-lg"
            {...register('email')}
          />
        </Field>

        <Button type="submit" size="touch" className="w-full" loading={pending}>
          Resend verification email
        </Button>
      </form>

      <p className="mt-6 text-sm text-text-secondary">
        Already verified?{' '}
        <Link
          href="/login"
          className="rounded-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
