'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { forwardRef, useId } from 'react';
import type { FieldValues, UseFormProps } from 'react-hook-form';
import { cn } from './cn';
import { focusRing } from './focus';

// Form primitives (05-components §2.12 + 04-architecture §6 + 06 §4/§8):
// the error summary, the blur-validation wiring, and the per-field
// error extractor. There is deliberately NO <form> wrapper component —
// forms already compose their own <form noValidate onSubmit> element in
// app/ (e.g. app/(auth)/login/form.tsx), and a wrapper would force a
// refactor of every existing auth form for zero behaviour gain.
//
// Blur-validation contract (05-components §3 rule 6, 06 §4): validate
// on blur, re-validate on change once a field has been blurred, never
// show an error while the user is still typing the first time. Those
// are exactly react-hook-form v7's `mode: 'onBlur'` +
// `reValidateMode: 'onChange'` option semantics (the same pair the
// auth forms already pass inline to useForm; appFormOptions just
// centralises them so every new form wires the same timing).
// Submit state stays useTransition's pending flag in the caller
// (§6 forms table) — nothing here owns or reports submitting.
//
// Focus contract (06 §8 "Submitting a form with errors"): the CALLER
// focuses this summary (tabIndex -1, forwardRef below) from its invalid
// -submit callback, e.g. `onInvalid: () => summaryRef.current?.focus()`.
// The summary does not auto-focus when it appears: blur-triggered
// errors also make it appear, and stealing focus mid-typing would
// break §3 rule 6. role="alert" still announces it assertively
// (07 SC 4.1.3: assertive reserved for errors that block).
// Clicking a summary entry focuses that field (06 §4.2 rule 5): the
// entry name IS the input id by the convention every auth form
// already uses (Field id === registered field name).

export type FormFieldErrors = Readonly<
  Record<string, { message?: string } | undefined>
>;

export interface FormErrorSummaryProps {
  errors: FormFieldErrors;
  fieldLabels?: Readonly<Record<string, string>>;
  onFocusField?: (fieldName: string) => void;
  className?: string;
}

function prettifyFieldName(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced === ''
    ? name
    : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export const FormErrorSummary = forwardRef<
  HTMLDivElement,
  FormErrorSummaryProps
>(function FormErrorSummary(
  { errors, fieldLabels, onFocusField, className },
  ref,
) {
  const headingId = useId();
  const entries = Object.entries(errors).filter(
    (entry): entry is [string, { message?: string }] =>
      Boolean(entry[1]?.message),
  );
  if (entries.length === 0) {
    return null;
  }

  const focusField = (fieldName: string) => {
    onFocusField?.(fieldName);
    document.getElementById(fieldName)?.focus();
  };

  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      aria-labelledby={headingId}
      className={cn(
        'rounded-md border border-danger-border bg-danger-subtle px-3 py-2 text-danger-text',
        focusRing,
        className,
      )}
    >
      {/* Heading copy: 09-ui-screen-specs.md S04 copy table —
          Error summary: `Check 2 fields` and each field as a link. */}
      <h2 id={headingId} className="text-sm font-semibold">
        {`Check ${entries.length} field${entries.length === 1 ? '' : 's'}`}
      </h2>
      <ul className="mt-1 flex flex-col">
        {entries.map(([fieldName, error]) => {
          const label =
            fieldLabels?.[fieldName] ?? prettifyFieldName(fieldName);
          return (
            <li key={fieldName}>
              <button
                type="button"
                onClick={() => focusField(fieldName)}
                className={cn(
                  'flex min-h-6 items-center text-left text-sm text-danger-text underline underline-offset-2',
                  focusRing,
                )}
              >
                {`${label}: ${error.message ?? ''}`}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
});

// Shared useForm options: one schema, two consumers (§6) — the caller
// passes the same zod schema the server action parses. Typed loosely
// for RHF v7 + zod v4: the schema parameter is whatever zodResolver
// accepts, and the resolver is cast to the caller's UseFormProps so
// `useForm<T>({ ...appFormOptions(schema), defaultValues })` typechecks
// without the caller re-deriving resolver generics per form.
export function appFormOptions<TFieldValues extends FieldValues>(
  schema: Parameters<typeof zodResolver>[0],
): UseFormProps<TFieldValues> {
  return {
    resolver: zodResolver(
      schema,
    ) as unknown as UseFormProps<TFieldValues>['resolver'],
    mode: 'onBlur',
    reValidateMode: 'onChange',
  };
}

// errors[name].message for a Field `error` prop, so call sites read
// `error={fieldErrorMessage(errors, 'email')}` instead of repeating
// the optional chain. Flat, top-level field names only (the auth-form
// convention); nested/array error trees are not flattened here.
export function fieldErrorMessage(
  errors: FormFieldErrors,
  name: string,
): string | undefined {
  return errors[name]?.message;
}
