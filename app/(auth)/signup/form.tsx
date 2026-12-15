'use client';

import Link from 'next/link';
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
  signUpInput,
  type SignUpInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Signup form: display name + email + password -> signUpAction.
// Redirect branches on the result's userId: a non-null id means the
// provider created the account AND a session exists, so go straight
// to /app (which shows create-workspace for a tenant-less user). A
// null id means confirmation is pending (no session yet) -> verify
// page. Hosted variance: with email confirmation ON, an
// already-registered email returns a success-shaped fake user the
// action surface cannot distinguish (identitiesCount is not exposed
// there), so that case follows the /app branch and the proxy bounces
// it to /login?next=/app — acceptable, never a dead end.
export interface SignupFormProps {
  signUpAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ userId: string | null }>>;
}

export function SignupForm({ signUpAction }: SignupFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<SignUpInput>({
    resolver: zodResolver(signUpInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { displayName: '', email: '', password: '' },
  });

  function onSubmit(values: SignUpInput) {
    setFormError(null);
    startTransition(async () => {
      const result = await signUpAction(values);
      const message = applyActionError(result, (field, fieldMessage) =>
        setError(field as FieldPath<SignUpInput>, { message: fieldMessage }),
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        if (result.data.userId) {
          router.push('/app');
        } else {
          router.push(
            `/verify-email?email=${encodeURIComponent(values.email)}`,
          );
        }
        router.refresh();
      }
    });
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-text-primary">
        Create your account
      </h1>
      <p className="mt-1 text-sm text-text-secondary">
        Set up your workspace in a couple of minutes.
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
          Create account
        </Button>
      </form>

      <p className="mt-6 text-sm text-text-secondary">
        Already have an account?{' '}
        <Link
          href="/login"
          className="text-text-brand underline underline-offset-2"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
