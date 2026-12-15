'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useDensity } from '@/components/ui/density-provider';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  useTheme,
  type ThemeContextValue,
} from '@/components/ui/theme-provider';
import type { ActionResult } from '@/lib/actions/result';
import type { AccountMember } from '@/lib/actions/handlers';
import {
  resetPasswordInput,
  updateProfileInput,
  type UpdateProfileInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Account client islands: profile (member row), preferences
// (provider setters + member-row persist when a tenant exists),
// password change, and sign-out-others. All saves go through the
// server actions; the strict updateProfile schema is the only
// shape the profile form can send (never role/email).

export function ProfileForm({
  member,
  timeZones,
  updateAccountAction,
}: {
  member: AccountMember;
  timeZones: string[];
  updateAccountAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ updated: boolean }>>;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<UpdateProfileInput>({
    resolver: zodResolver(updateProfileInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      displayName: member.displayName,
      timezone: member.timezone ?? undefined,
      locale: member.locale ?? undefined,
    },
  });

  function onSubmit(values: UpdateProfileInput) {
    setFormError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await updateAccountAction({
        displayName: values.displayName,
        timezone: values.timezone || undefined,
        locale: values.locale || undefined,
      });
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<UpdateProfileInput>, {
            message: fieldMessage,
          }),
        ['displayName', 'timezone', 'locale'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setNotice('Profile saved.');
        router.refresh();
      }
    });
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={handleSubmit(onSubmit)}
    >
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <Field
        id="acct-name"
        label="Display name"
        required
        error={errors.displayName?.message}
      >
        <Input
          id="acct-name"
          type="text"
          autoComplete="name"
          {...register('displayName')}
        />
      </Field>
      <Field id="acct-tz" label="Time zone" error={errors.timezone?.message}>
        <Select id="acct-tz" {...register('timezone')}>
          <option value="">Same as business</option>
          {timeZones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="acct-locale" label="Locale" error={errors.locale?.message}>
        <Input id="acct-locale" type="text" {...register('locale')} />
      </Field>
      <div>
        <Button type="submit" loading={pending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

export function PreferencesForm({
  hasMember,
  updateAccountAction,
}: {
  hasMember: boolean;
  updateAccountAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ updated: boolean }>>;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme() as ThemeContextValue;
  const { density, setDensity } = useDensity();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function persist(patch: UpdateProfileInput) {
    if (!hasMember) {
      return;
    }
    startTransition(async () => {
      const result = await updateAccountAction(patch);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {pending ? <p className="text-sm text-text-secondary">Saving…</p> : null}
      <Field id="pref-theme" label="Theme">
        <Select
          id="pref-theme"
          value={theme}
          onChange={(event) => {
            const next = event.target.value as 'light' | 'dark' | 'system';
            setTheme(next);
            persist({ theme: next });
          }}
        >
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="system">System</option>
        </Select>
      </Field>
      <Field id="pref-density" label="Density">
        <Select
          id="pref-density"
          value={density}
          onChange={(event) => {
            const next = event.target.value as 'compact' | 'default' | 'touch';
            setDensity(next);
            persist({ density: next });
          }}
        >
          <option value="compact">Compact</option>
          <option value="default">Default</option>
          <option value="touch">Touch</option>
        </Select>
      </Field>
    </div>
  );
}

export function PasswordForm({
  changePasswordAction,
}: {
  changePasswordAction: (raw: unknown) => Promise<ActionResult<null>>;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<{ password: string; confirm: string }>({
    resolver: zodResolver(
      z.object({
        password: resetPasswordInput.shape.password,
        confirm: resetPasswordInput.shape.password,
      }),
    ),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { password: '', confirm: '' },
  });

  function onSubmit(values: { password: string; confirm: string }) {
    setFormError(null);
    setNotice(null);
    if (values.password !== values.confirm) {
      setError('confirm', { message: 'Passwords do not match' });
      return;
    }
    startTransition(async () => {
      const result = await changePasswordAction({ password: values.password });
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      setNotice('Password updated.');
    });
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={handleSubmit(onSubmit)}
    >
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <Field
        id="pw-new"
        label="New password"
        required
        error={errors.password?.message}
      >
        <Input
          id="pw-new"
          type="password"
          autoComplete="new-password"
          {...register('password')}
        />
      </Field>
      <Field
        id="pw-confirm"
        label="Repeat new password"
        required
        error={errors.confirm?.message}
      >
        <Input
          id="pw-confirm"
          type="password"
          autoComplete="new-password"
          {...register('confirm')}
        />
      </Field>
      <div>
        <Button type="submit" loading={pending}>
          Update password
        </Button>
      </div>
    </form>
  );
}

export function SignOutOthersButton({
  signOutOtherDevicesAction,
}: {
  signOutOtherDevicesAction: () => Promise<ActionResult<null>>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-col gap-3">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <div>
        <Button
          type="button"
          variant="secondary"
          loading={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              setNotice(null);
              const result = await signOutOtherDevicesAction();
              if (!result.ok) {
                setError(result.message);
                return;
              }
              setNotice(
                'Other sessions signed out. This browser stays signed in.',
              );
            })
          }
        >
          Sign out everywhere else
        </Button>
      </div>
    </div>
  );
}
