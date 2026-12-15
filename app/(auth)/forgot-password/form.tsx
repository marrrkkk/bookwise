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

// Forgot-password form: the action always resolves ok, so the
// success copy never reveals whether the email has an account.
export interface ForgotPasswordFormProps {
  requestPasswordResetAction: (
    raw: unknown,
  ) => Promise<ActionResult<null>>;
}

export function ForgotPasswordForm({
  requestPasswordResetAction,
}: ForgotPasswordFormProps) {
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
    defaultValues: { email: '' },
  });

  function onSubmit(values: RequestResetInput) {
    setFormError(null);
    setSent(false);
    startTransition(async () => {
      const result = await requestPasswordResetAction(values);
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
        Reset your password
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        Enter your email and we will send you a link to choose a new
        password.
      </p>

      {sent ? (
        <Alert variant="success" className="mt-4">
          Check your email. If an account exists for {getValues('email')},
          a password reset link is on its way.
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
          Send reset link
        </Button>
      </form>

      <p className="mt-6 text-sm text-text-secondary">
        Remembered it?{' '}
        <Link
          href="/login"
          className="rounded-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
