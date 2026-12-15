'use client';

import { useRef } from 'react';
import { useForm } from 'react-hook-form';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { signInInput, type SignInInput } from '@/lib/domain/tenancy/schema';
import { Button } from './button';
import { Field } from './field';
import {
  FormErrorSummary,
  appFormOptions,
  fieldErrorMessage,
} from './form';
import { Input } from './input';

// Form primitives (05-components §2.12, 06 §8): Default is a live
// react-hook-form mini form wired exactly like the auth forms —
// appFormOptions (mode onBlur / reValidateMode onChange), errors fed
// to Field via fieldErrorMessage, and the invalid-submit callback
// focusing the summary. Submit empty to see the summary appear and
// take focus; click a summary entry to jump to its field. Tabbing
// out of a field with a bad value shows its inline error on blur
// (never while still typing the first time).
function LiveFormDemo() {
  const summaryRef = useRef<HTMLDivElement>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignInInput>({
    ...appFormOptions<SignInInput>(signInInput),
    defaultValues: { email: '', password: '' },
  });

  return (
    <div className="w-full max-w-sm bg-bg-canvas p-6">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          void handleSubmit(
            () => undefined,
            // 06 §8: submitting with errors focuses the error summary.
            () => summaryRef.current?.focus(),
          )(event);
        }}
      >
        <FormErrorSummary
          ref={summaryRef}
          errors={errors}
          fieldLabels={{ email: 'Email', password: 'Password' }}
        />
        <Field
          id="email"
          label="Email"
          required
          error={fieldErrorMessage(errors, 'email')}
        >
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@yourbusiness.com"
            {...register('email')}
          />
        </Field>
        <Field
          id="password"
          label="Password"
          required
          error={fieldErrorMessage(errors, 'password')}
        >
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            {...register('password')}
          />
        </Field>
        <Button type="submit" className="w-full">
          Sign in
        </Button>
      </form>
    </div>
  );
}

// WithErrors: the after-a-failed-submit visual without simulating
// typing — preset errors on the summary and the matching inline
// Field errors, controls inert inside a disabled fieldset.
function WithErrorsDemo() {
  const errors = {
    email: { message: 'Enter an email we can reach you on' },
    password: { message: 'Use at least 8 characters' },
  };
  return (
    <div className="w-full max-w-sm bg-bg-canvas p-6">
      <form noValidate className="flex flex-col gap-4">
        <fieldset disabled className="flex flex-col gap-4">
          <FormErrorSummary
            errors={errors}
            fieldLabels={{ email: 'Email', password: 'Password' }}
          />
          <Field
            id="email"
            label="Email"
            required
            error={fieldErrorMessage(errors, 'email')}
          >
            <Input
              id="email"
              type="email"
              autoComplete="email"
              defaultValue="not-an-email"
            />
          </Field>
          <Field
            id="password"
            label="Password"
            required
            error={fieldErrorMessage(errors, 'password')}
          >
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              defaultValue="short"
            />
          </Field>
          <Button type="submit" className="w-full">
            Sign in
          </Button>
        </fieldset>
      </form>
    </div>
  );
}

// SummaryOnly: the component on its own — one error, singular heading
// ("Check 1 field", 09-ui-screen-specs S04 copy table).
function SummaryOnlyDemo() {
  return (
    <div className="w-full max-w-sm bg-bg-canvas p-6">
      <FormErrorSummary
        errors={{ email: { message: 'Enter an email we can reach you on' } }}
        fieldLabels={{ email: 'Email' }}
      />
    </div>
  );
}

// Empty: no errors → the summary renders nothing at all.
function EmptyDemo() {
  return (
    <div className="w-full max-w-sm bg-bg-canvas p-6 text-sm text-text-secondary">
      <FormErrorSummary errors={{}} />
      <p>
        Nothing renders above this line: with no field errors the summary
        mounts no element.
      </p>
    </div>
  );
}

const meta = {
  title: 'UI/Form',
  component: LiveFormDemo,
} satisfies Meta<typeof LiveFormDemo>;

export default meta;

type Story = StoryObj<typeof LiveFormDemo>;

export const Default: Story = {};

export const WithErrors: Story = {
  render: () => <WithErrorsDemo />,
};

export const SummaryOnly: Story = {
  render: () => <SummaryOnlyDemo />,
};

export const Empty: Story = {
  render: () => <EmptyDemo />,
};
