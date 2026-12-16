'use client';

import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

// Intake-form renderer (workflow 06 §3.3): single column, labels
// above inputs, one fieldset/legend wrapper, per-type native inputs,
// error text under the field with aria-describedby wiring. Present-
// ational only — values/errors/onChange are the caller's; `disabled`
// renders the read-only summary variant (sensitive fields masked,
// never their plaintext — the public already-submitted view and the
// builder preview both mount this).

export type FormRendererFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'checkbox'
  | 'consent';

export interface FormRendererField {
  id: string;
  type: FormRendererFieldType;
  label: string;
  helpText?: string | null;
  placeholder?: string | null;
  isRequired?: boolean;
  isSensitive?: boolean;
  options?: ReadonlyArray<{ value: string; label: string }> | null;
  validation?: {
    min?: number | string | null;
    max?: number | string | null;
    pattern?: string | null;
    maxLength?: number | null;
  } | null;
}

export interface FormRendererProps {
  fields: readonly FormRendererField[];
  values: Record<string, unknown>;
  errors?: Record<string, string>;
  onChange?: (fieldId: string, value: unknown) => void;
  disabled?: boolean;
  /** DOM id prefix; summary/focus code targets `${idPrefix}-${fieldId}`. */
  idPrefix?: string;
  /** Terms slot rendered with each consent field's label. */
  termsText?: ReactNode;
}

function stringValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : String(value);
}

function requiredStar() {
  return (
    <span aria-hidden="true" className="text-text-danger">
      {' *'}
    </span>
  );
}

export function FormRenderer({
  fields,
  values,
  errors,
  onChange,
  disabled = false,
  idPrefix = 'form-field',
  termsText,
}: FormRendererProps) {
  const emit = (fieldId: string, value: unknown) => {
    onChange?.(fieldId, value);
  };

  return (
    <fieldset>
      <legend className="sr-only">Form fields</legend>
      <div className="flex flex-col gap-4">
        {fields.map((field) => {
          const controlId = `${idPrefix}-${field.id}`;
          const error = errors?.[field.id];
          const required =
            field.isRequired === true || field.type === 'consent';
          const value = values[field.id];
          const numericBound = (bound: number | string | null | undefined) =>
            typeof bound === 'number' && Number.isFinite(bound)
              ? bound
              : bound !== null && bound !== undefined && bound !== ''
                ? Number(bound)
                : undefined;
          const dateBound = (bound: number | string | null | undefined) =>
            typeof bound === 'string' && bound !== '' ? bound : undefined;

          // Read-only summary: sensitive answers never render their
          // value, whatever the caller passed in.
          if (disabled && field.isSensitive) {
            return (
              <Field
                key={field.id}
                id={controlId}
                label={field.label}
                required={required}
                helper="Sensitive answer — hidden"
              >
                <Input
                  id={controlId}
                  value="••••"
                  readOnly
                  disabled
                  data-testid={`intake-field-${field.id}`}
                />
              </Field>
            );
          }

          switch (field.type) {
            case 'textarea':
              return (
                <Field
                  key={field.id}
                  id={controlId}
                  label={field.label}
                  required={required}
                  helper={field.helpText ?? undefined}
                  error={error}
                >
                  <Textarea
                    id={controlId}
                    rows={3}
                    value={stringValue(value)}
                    placeholder={field.placeholder ?? undefined}
                    maxLength={field.validation?.maxLength ?? undefined}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onChange={(event) => emit(field.id, event.target.value)}
                  />
                </Field>
              );
            case 'number':
              return (
                <Field
                  key={field.id}
                  id={controlId}
                  label={field.label}
                  required={required}
                  helper={field.helpText ?? undefined}
                  error={error}
                >
                  <Input
                    id={controlId}
                    type="number"
                    inputMode="decimal"
                    value={stringValue(value)}
                    placeholder={field.placeholder ?? undefined}
                    min={numericBound(field.validation?.min)}
                    max={numericBound(field.validation?.max)}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onChange={(event) => emit(field.id, event.target.value)}
                  />
                </Field>
              );
            case 'date':
              return (
                <Field
                  key={field.id}
                  id={controlId}
                  label={field.label}
                  required={required}
                  helper={field.helpText ?? undefined}
                  error={error}
                >
                  <Input
                    id={controlId}
                    type="date"
                    value={stringValue(value)}
                    min={dateBound(field.validation?.min)}
                    max={dateBound(field.validation?.max)}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onChange={(event) => emit(field.id, event.target.value)}
                  />
                </Field>
              );
            case 'select':
              return (
                <Field
                  key={field.id}
                  id={controlId}
                  label={field.label}
                  required={required}
                  helper={field.helpText ?? undefined}
                  error={error}
                >
                  <Select
                    id={controlId}
                    value={stringValue(value)}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onChange={(event) => emit(field.id, event.target.value)}
                  >
                    <option value="">Choose…</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              );
            case 'multiselect': {
              const selected = Array.isArray(value)
                ? value.filter(
                    (item): item is string => typeof item === 'string',
                  )
                : [];
              const errorId = `${controlId}-error`;
              const helpId = `${controlId}-hint`;
              return (
                <fieldset
                  key={field.id}
                  id={controlId}
                  tabIndex={-1}
                  aria-describedby={
                    error ? errorId : field.helpText ? helpId : undefined
                  }
                  aria-invalid={error ? true : undefined}
                  data-testid={`intake-field-${field.id}`}
                >
                  <legend className="text-sm font-medium text-text-primary">
                    {field.label}
                    {required ? requiredStar() : null}
                  </legend>
                  <div className="flex flex-col gap-2 pt-1.5">
                    {(field.options ?? []).map((option) => {
                      const optionId = `${controlId}-${option.value}`;
                      return (
                        <div
                          key={option.value}
                          className="flex items-center gap-2"
                        >
                          <Checkbox
                            id={optionId}
                            checked={selected.includes(option.value)}
                            disabled={disabled}
                            aria-label={option.label}
                            onCheckedChange={(checked) => {
                              const next =
                                checked === true
                                  ? [...selected, option.value]
                                  : selected.filter(
                                      (item) => item !== option.value,
                                    );
                              emit(field.id, next);
                            }}
                          />
                          <label
                            htmlFor={optionId}
                            className="text-sm text-text-primary"
                          >
                            {option.label}
                          </label>
                        </div>
                      );
                    })}
                  </div>
                  {error ? (
                    <p
                      id={errorId}
                      role="alert"
                      className="pt-1.5 text-xs text-text-danger"
                    >
                      {error}
                    </p>
                  ) : field.helpText ? (
                    <p
                      id={helpId}
                      className="pt-1.5 text-xs text-text-secondary"
                    >
                      {field.helpText}
                    </p>
                  ) : null}
                </fieldset>
              );
            }
            case 'checkbox':
              return (
                <div key={field.id}>
                  <Checkbox
                    id={controlId}
                    label={
                      <>
                        {field.label}
                        {required ? requiredStar() : null}
                      </>
                    }
                    description={
                      !error ? (field.helpText ?? undefined) : undefined
                    }
                    error={error}
                    checked={value === true}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onCheckedChange={(checked) =>
                      emit(field.id, checked === true)
                    }
                  />
                </div>
              );
            case 'consent':
              return (
                <div key={field.id}>
                  <Checkbox
                    id={controlId}
                    label={
                      <>
                        {field.label}
                        {requiredStar()}
                      </>
                    }
                    description={
                      !error
                        ? (termsText ?? field.helpText ?? undefined)
                        : undefined
                    }
                    error={error}
                    checked={value === true}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onCheckedChange={(checked) =>
                      emit(field.id, checked === true)
                    }
                  />
                </div>
              );
            default:
              return (
                <Field
                  key={field.id}
                  id={controlId}
                  label={field.label}
                  required={required}
                  helper={field.helpText ?? undefined}
                  error={error}
                >
                  <Input
                    id={controlId}
                    type="text"
                    value={stringValue(value)}
                    placeholder={field.placeholder ?? undefined}
                    maxLength={field.validation?.maxLength ?? undefined}
                    disabled={disabled}
                    data-testid={`intake-field-${field.id}`}
                    onChange={(event) => emit(field.id, event.target.value)}
                  />
                </Field>
              );
          }
        })}
      </div>
    </fieldset>
  );
}
