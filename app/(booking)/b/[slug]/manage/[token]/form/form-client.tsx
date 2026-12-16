'use client';

import { useEffect, useState } from 'react';
import { submitIntakeFormAction } from '@/lib/actions/booking';
import type { GetFormByTokenData } from '@/lib/actions/booking-handlers';
import type { MaskedSubmission } from '@/lib/domain/forms/submissions';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormRenderer } from '@/components/forms/FormRenderer';

// Public intake form client (§3.3 rendering): single-column renderer,
// error summary first (focus moves to the first invalid field, the
// steps-client pattern), one submit button. An existing submission
// renders the masked summary read-only — sensitive answers show
// masked and never their plaintext (server-side withholding).

type FormData = NonNullable<GetFormByTokenData['form']>;

function initialValues(
  existing: MaskedSubmission | null,
): Record<string, unknown> {
  if (!existing) return {};
  const values: Record<string, unknown> = {};
  for (const [fieldId, answer] of Object.entries(existing.answers)) {
    const value = answer.value;
    // Consent answers store {value: true, termsHash?} — unwrap so
    // the summary checkbox reads checked.
    values[fieldId] =
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'value' in (value as Record<string, unknown>)
        ? (value as { value: unknown }).value
        : value;
  }
  return values;
}

function isFilled(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

export function FormClient({
  token,
  form,
  existingSubmission,
}: {
  token: string;
  form: FormData;
  existingSubmission: MaskedSubmission | null;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    initialValues(existingSubmission),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const erroredFields = form.fields.filter((field) => errors[field.id]);

  // Focus the first invalid field after a failed submit renders its
  // inline error (steps-client pattern; the summary links do the
  // same on demand).
  useEffect(() => {
    if (erroredFields.length === 0) return;
    const first = erroredFields[0] as FormData['fields'][number];
    document.getElementById(`form-field-${first.id}`)?.focus();
    // erroredFields identity follows the errors state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors]);

  if (submitted) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Thanks — we've got your form.
        </h1>
        <p className="text-base text-text-secondary">
          You can close this page now.
        </p>
      </div>
    );
  }

  if (existingSubmission) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold text-text-primary">
            Thanks — we've got your form.
          </h1>
          <p className="text-base text-text-secondary">
            This is the form you submitted{form.description ? '' : '.'}
          </p>
          {form.description ? (
            <p className="text-base text-text-secondary">{form.description}</p>
          ) : null}
        </div>
        <FormRenderer fields={form.fields} values={values} disabled />
        <p className="text-sm text-text-secondary">
          Sensitive answers are hidden.
        </p>
      </div>
    );
  }

  const filledCount = form.fields.filter((field) =>
    isFilled(values[field.id]),
  ).length;
  const showProgress = form.fields.length > 8;

  async function submit() {
    setSubmitting(true);
    setFormError(null);
    const answers: Record<string, unknown> = {};
    for (const [fieldId, value] of Object.entries(values)) {
      if (value !== undefined) answers[fieldId] = value;
    }
    const result = await submitIntakeFormAction({ token, answers });
    setSubmitting(false);
    if (result.ok) {
      setSubmitted(true);
      return;
    }
    if (result.fieldErrors) {
      setErrors(result.fieldErrors);
    }
    if (result.code !== 'validation_failed' || !result.fieldErrors) {
      setFormError(result.message);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-text-primary">{form.name}</h1>
        {form.description ? (
          <p className="text-base text-text-secondary">{form.description}</p>
        ) : null}
      </div>

      {showProgress ? (
        <div className="flex flex-col gap-1">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={form.fields.length}
            aria-valuenow={filledCount}
            aria-label="Form progress"
            className="h-2 overflow-hidden rounded-full bg-bg-subtle"
          >
            <div
              className="h-full bg-accent-solid"
              style={{
                width: `${Math.round((filledCount / form.fields.length) * 100)}%`,
              }}
            />
          </div>
          <p className="text-xs text-text-tertiary">
            {filledCount} of {form.fields.length} fields completed
          </p>
        </div>
      ) : null}

      {erroredFields.length > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-border-danger bg-danger-subtle p-3"
        >
          <p className="text-sm font-medium text-text-primary">
            {erroredFields.length === 1
              ? 'Check 1 field'
              : `Check ${erroredFields.length} fields`}
          </p>
          <ul className="flex flex-col">
            {erroredFields.map((field) => (
              <li key={field.id}>
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById(`form-field-${field.id}`)?.focus()
                  }
                  className="text-sm text-text-brand underline"
                >
                  {field.label}: {errors[field.id]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {formError ? <Alert variant="danger">{formError}</Alert> : null}

      <FormRenderer
        fields={form.fields}
        values={values}
        errors={errors}
        onChange={(fieldId, value) => {
          setValues((current) => ({ ...current, [fieldId]: value }));
          setErrors((current) => {
            if (!current[fieldId]) return current;
            const next = { ...current };
            delete next[fieldId];
            return next;
          });
        }}
      />

      <div>
        <Button
          type="submit"
          size="lg"
          loading={submitting}
          data-testid="intake-form-submit"
        >
          Submit form
        </Button>
      </div>
    </form>
  );
}
