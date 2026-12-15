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
import { createSupabaseBrowserClient } from '@/lib/auth/supabase/client';
import {
  requestResetInput,
  signInInput,
  type SignInInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Login form (server page passes the actions as props so this stays
// render-testable with fakes in node). Two modes share the email
// field: password (signInInput) and magic link (email-only, validated
// through requestResetInput on submit — same email rule, no dynamic
// resolver switch). Inputs carry text-lg: the auth shell is a
// public/touch surface and iOS zooms below 16px (typography §2).
export interface LoginFormProps {
  signInAction: (raw: unknown) => Promise<ActionResult<{ userId: string }>>;
  requestMagicLinkAction: (
    raw: unknown,
  ) => Promise<ActionResult<null>>;
  next: string;
  authError?: boolean;
  resetDone?: boolean;
}

type LoginMode = 'password' | 'magic';

export function LoginForm({
  signInAction,
  requestMagicLinkAction,
  next,
  authError,
  resetDone,
}: LoginFormProps) {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>('password');
  const [formError, setFormError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    getValues,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<SignInInput>({
    resolver: zodResolver(signInInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { email: '', password: '' },
  });

  const mapError = (field: string, message: string) =>
    setError(field as FieldPath<SignInInput>, { message });

  function switchMode(nextMode: LoginMode) {
    setMode(nextMode);
    setFormError(null);
    setMagicSent(false);
    clearErrors();
  }

  function onPasswordSubmit(values: SignInInput) {
    setFormError(null);
    startTransition(async () => {
      const result = await signInAction(values);
      const message = applyActionError(result, mapError, [
        'email',
        'password',
      ]);
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        router.push(next);
        router.refresh();
      }
    });
  }

  function onMagicSubmit() {
    setFormError(null);
    setMagicSent(false);
    const parsed = requestResetInput.safeParse({
      email: getValues('email'),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError('email', { message: issue?.message ?? 'Enter your email' });
      return;
    }
    startTransition(async () => {
      // `next` rides along (the `next` prop was sanitized server-side
      // by the page via safeNextPath; the handler re-validates it).
      const result = await requestMagicLinkAction({
        email: parsed.data.email,
        next,
      });
      const message = applyActionError(result, mapError, ['email']);
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setMagicSent(true);
      }
    });
  }

  function onGoogle() {
    setFormError(null);
    setGooglePending(true);
    startTransition(async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        // `next` is the page-sanitized value (safeNextPath server-side),
        // encoded the same way the magic-link handler encodes it.
        const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo },
        });
        if (error || !data.url) {
          setFormError(
            'Could not start Google sign-in. Try again, or sign in with email.',
          );
          setGooglePending(false);
          return;
        }
        // OAuth hand-off is the one legitimate window.location
        // navigation in the auth screens (full-page redirect to the
        // provider is the protocol, not client routing).
        window.location.href = data.url;
      } catch {
        setFormError(
          'Google sign-in is not available right now. Try signing in with email.',
        );
        setGooglePending(false);
      }
    });
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-text-primary">Sign in</h1>
      <p className="mt-1 text-sm text-text-secondary">
        Welcome back. Sign in to your workspace.
      </p>

      {resetDone ? (
        <Alert variant="success" className="mt-4">
          Your password has been updated. Sign in with your new password.
        </Alert>
      ) : null}
      {authError ? (
        <Alert variant="danger" className="mt-4">
          That sign-in link did not work. Sign in again, or request a new
          link below.
        </Alert>
      ) : null}
      {magicSent ? (
        <Alert variant="success" className="mt-4">
          If an account exists for that email, a sign-in link is on its
          way. It expires soon, so open it on this device if you can.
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
        onSubmit={(event) => {
          // Enter in the email field submits the form: in magic mode
          // that means the magic-link request, not password sign-in.
          if (mode === 'magic') {
            event.preventDefault();
            onMagicSubmit();
            return;
          }
          void handleSubmit(onPasswordSubmit)(event);
        }}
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

        {mode === 'password' ? (
          <Field
            id="password"
            label="Password"
            required
            error={errors.password?.message}
          >
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              className="text-lg"
              {...register('password')}
            />
          </Field>
        ) : null}

        {mode === 'password' ? (
          <Button
            type="submit"
            size="touch"
            className="w-full"
            loading={pending}
          >
            Sign in
          </Button>
        ) : (
          <Button
            type="button"
            size="touch"
            className="w-full"
            loading={pending}
            onClick={onMagicSubmit}
          >
            Email me a sign-in link
          </Button>
        )}
      </form>

      <div className="mt-3 flex flex-col gap-2">
        {mode === 'password' ? (
          <Button
            type="button"
            variant="outline"
            size="touch"
            className="w-full"
            onClick={() => switchMode('magic')}
          >
            Email me a sign-in link instead
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="touch"
            className="w-full"
            onClick={() => switchMode('password')}
          >
            Sign in with a password instead
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          size="touch"
          className="w-full"
          loading={googlePending}
          onClick={onGoogle}
        >
          Continue with Google
        </Button>
      </div>

      <div className="mt-6 flex flex-col gap-2 text-sm text-text-secondary">
        <p>
          No workspace yet?{' '}
          <Link
            href="/signup"
            className="rounded-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
          >
            Create an account
          </Link>
        </p>
        <p>
          <Link
            href="/forgot-password"
            className="rounded-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
          >
            Forgot your password?
          </Link>
        </p>
      </div>
    </div>
  );
}
