'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/lib/actions/result';
import { resetPasswordInput } from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Reset-password form: the domain schema owns the password rule; the
// confirm field + match refinement are client-only composition here
// (the server re-validates the password alone, as before). The
// recovery session arrives via the emailed link's /auth/callback
// exchange, so resetPasswordAction runs authenticated-but-tenantless.
export interface ResetPasswordFormProps {
  resetPasswordAction: (raw: unknown) => Promise<ActionResult<null>>;
}

const resetPasswordFormSchema = resetPasswordInput
  .extend({ confirmPassword: z.string() })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

type ResetPasswordFormValues = z.infer<typeof resetPasswordFormSchema>;

export function ResetPasswordForm({
  resetPasswordAction,
}: ResetPasswordFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordFormSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { password: '', confirmPassword: '' },
  });

  function onSubmit(values: ResetPasswordFormValues) {
    setFormError(null);
    setUnauthenticated(false);
    startTransition(async () => {
      const result = await resetPasswordAction({
        password: values.password,
      });
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<ResetPasswordFormValues>, {
            message: fieldMessage,
          }),
        ['password', 'confirmPassword'],
      );
      if (!result.ok && result.code === 'unauthenticated') {
        // No recovery session (link expired/already used): the way
        // forward is a fresh reset link, linked right in the alert.
        setUnauthenticated(true);
      }
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        router.push('/login?reset=1');
        router.refresh();
      }
    });
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-text-primary">
        Choose a new password
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        At least 8 characters.
      </p>

      {formError ? (
        <Alert variant="danger" className="mt-4">
          {formError}
          {unauthenticated ? (
            <>
              {' '}
              <Link
                href="/forgot-password"
                className="rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                Request a new reset link
              </Link>
            </>
          ) : null}
        </Alert>
      ) : null}

      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit(onSubmit)}
      >
        <Field
          id="password"
          label="New password"
          required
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
        <Field
          id="confirmPassword"
          label="Confirm new password"
          required
          error={errors.confirmPassword?.message}
        >
          <Input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            className="text-lg"
            {...register('confirmPassword')}
          />
        </Field>

        <Button type="submit" size="touch" className="w-full" loading={pending}>
          Set new password
        </Button>
      </form>
    </div>
  );
}
