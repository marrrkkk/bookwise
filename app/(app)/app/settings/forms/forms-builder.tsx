'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  archiveFormAction,
  createFormAction,
  getFormWithFieldsAction,
  saveFormFieldsAction,
} from '@/lib/actions/forms';
import type { FormSummary } from '@/lib/domain/forms/forms';
import {
  FormRenderer,
  type FormRendererFieldType,
} from '@/components/forms/FormRenderer';
import { cn } from '@/components/ui/cn';

// Intake-form builder (workflow 06 §3.1): list + create + field rows
// (type/label/help/required/sensitive/options/validation, ↑↓ order,
// add/remove) + renderer Preview + Save. Once a form has a
// submission its structure freezes (Ruling 7): the notice below
// mirrors the server refusal verbatim and every structure control
// disables; archive + recreate is the path the domain enforces.

const FIELD_TYPES: ReadonlyArray<{
  value: FormRendererFieldType;
  label: string;
}> = [
  { value: 'text', label: 'Text' },
  { value: 'textarea', label: 'Textarea' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Select' },
  { value: 'multiselect', label: 'Multiselect' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'consent', label: 'Consent' },
];

interface FieldDraft {
  key: string;
  id?: string;
  type: FormRendererFieldType;
  label: string;
  helpText: string;
  isRequired: boolean;
  isSensitive: boolean;
  optionsText: string;
  min: string;
  max: string;
  maxLength: string;
  pattern: string;
}

function parseOptions(
  text: string,
  type: FormRendererFieldType,
): Array<{ value: string; label: string }> | null {
  if (type !== 'select' && type !== 'multiselect') return null;
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const pipe = line.indexOf('|');
      return pipe >= 0
        ? {
            value: line.slice(0, pipe).trim(),
            label: line.slice(pipe + 1).trim(),
          }
        : { value: line, label: line };
    })
    .filter((option) => option.value !== '');
}

function validationFor(draft: FieldDraft) {
  const validation: Record<string, string | number> = {};
  if (draft.min.trim() !== '') {
    validation.min =
      draft.type === 'number' ? Number(draft.min.trim()) : draft.min.trim();
  }
  if (draft.max.trim() !== '') {
    validation.max =
      draft.type === 'number' ? Number(draft.max.trim()) : draft.max.trim();
  }
  if (draft.maxLength.trim() !== '') {
    validation.maxLength = Number(draft.maxLength.trim());
  }
  if (draft.pattern.trim() !== '') {
    validation.pattern = draft.pattern.trim();
  }
  return Object.keys(validation).length > 0 ? validation : null;
}

export function FormsBuilder({
  initialForms,
}: {
  initialForms: FormSummary[];
}) {
  const router = useRouter();
  const [forms, setForms] = useState<FormSummary[]>(initialForms);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialForms[0]?.id ?? null,
  );
  const [createName, setCreateName] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createRequired, setCreateRequired] = useState(true);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<FieldDraft[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const [fieldsError, setFieldsError] = useState<string | null>(null);
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>(
    {},
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const keyCounter = useRef(0);

  useEffect(() => {
    setForms(initialForms);
    setSelectedId((current) => {
      if (current && initialForms.some((form) => form.id === current)) {
        return current;
      }
      return initialForms[0]?.id ?? null;
    });
  }, [initialForms]);

  useEffect(() => {
    if (!selectedId) {
      setDrafts([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      setLoadingFields(true);
      setFieldsError(null);
      setSaveError(null);
      setSaveSuccess(null);
      const result = await getFormWithFieldsAction({ formId: selectedId });
      if (cancelled) return;
      setLoadingFields(false);
      if (!result.ok) {
        setFieldsError(result.message);
        setDrafts([]);
        return;
      }
      setDrafts(
        result.data.fields.map((field) => ({
          key: `field-${(keyCounter.current += 1)}`,
          id: field.id,
          type: field.type,
          label: field.label,
          helpText: field.helpText ?? '',
          isRequired: field.isRequired,
          isSensitive: field.isSensitive,
          optionsText: field.options
            .map((option) => `${option.value}|${option.label}`)
            .join('\n'),
          min:
            field.validation?.min != null ? String(field.validation.min) : '',
          max:
            field.validation?.max != null ? String(field.validation.max) : '',
          maxLength:
            field.validation?.maxLength != null
              ? String(field.validation.maxLength)
              : '',
          pattern: field.validation?.pattern ?? '',
        })),
      );
      setPreviewValues({});
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const selectedForm = forms.find((form) => form.id === selectedId) ?? null;
  const frozen = (selectedForm?.submissionCount ?? 0) > 0;

  async function createForm() {
    setCreateBusy(true);
    setCreateError(null);
    const result = await createFormAction({
      name: createName.trim(),
      description: createDescription.trim() ? createDescription.trim() : null,
      isRequired: createRequired,
    });
    setCreateBusy(false);
    if (!result.ok) {
      setCreateError(result.message);
      return;
    }
    setCreateName('');
    setCreateDescription('');
    setCreateRequired(true);
    setSelectedId(result.data.formId);
    router.refresh();
  }

  function updateDraft(key: string, patch: Partial<FieldDraft>) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.key === key ? { ...draft, ...patch } : draft,
      ),
    );
  }

  function moveDraft(key: string, direction: -1 | 1) {
    setDrafts((current) => {
      const index = current.findIndex((draft) => draft.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved as FieldDraft);
      return next;
    });
  }

  function addField() {
    setDrafts((current) => [
      ...current,
      {
        key: `field-${(keyCounter.current += 1)}`,
        type: 'text',
        label: '',
        helpText: '',
        isRequired: false,
        isSensitive: false,
        optionsText: '',
        min: '',
        max: '',
        maxLength: '',
        pattern: '',
      },
    ]);
  }

  async function saveFields() {
    if (!selectedId) return;
    setSaveBusy(true);
    setSaveError(null);
    setSaveSuccess(null);
    const result = await saveFormFieldsAction({
      formId: selectedId,
      fields: drafts.map((draft, index) => ({
        ...(draft.id ? { id: draft.id } : {}),
        type: draft.type,
        label: draft.label,
        helpText: draft.helpText.trim() ? draft.helpText.trim() : null,
        isRequired: draft.isRequired,
        isSensitive: draft.isSensitive,
        options: parseOptions(draft.optionsText, draft.type),
        validation: validationFor(draft),
        position: index,
      })),
    });
    setSaveBusy(false);
    if (!result.ok) {
      // Server refusal verbatim (incl. the Ruling 7 freeze message).
      setSaveError(result.message);
      return;
    }
    setSaveSuccess('Form fields saved.');
    router.refresh();
  }

  async function archiveSelected() {
    if (!selectedId) return;
    setSaveBusy(true);
    setSaveError(null);
    const result = await archiveFormAction({ formId: selectedId });
    setSaveBusy(false);
    setArchiveOpen(false);
    if (!result.ok) {
      setSaveError(result.message);
      return;
    }
    setSelectedId(null);
    router.refresh();
  }

  const previewFields = drafts.map((draft) => ({
    id: draft.key,
    type: draft.type,
    label: draft.label.trim() ? draft.label : 'Field',
    helpText: draft.helpText.trim() ? draft.helpText : null,
    isRequired: draft.isRequired,
    isSensitive: draft.isSensitive,
    options: parseOptions(draft.optionsText, draft.type),
    validation: validationFor(draft) as {
      min?: string | number | null;
      max?: string | number | null;
      pattern?: string | null;
      maxLength?: number | null;
    } | null,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-text-primary">Forms</h2>
        {forms.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No forms yet. Create one below, then add its fields.
          </p>
        ) : (
          <ul className="flex flex-col overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {forms.map((form) => (
              <li key={form.id}>
                <button
                  type="button"
                  aria-pressed={form.id === selectedId}
                  data-testid="form-row"
                  onClick={() => setSelectedId(form.id)}
                  className={cn(
                    'flex w-full flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2 text-left last:border-b-0 hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus',
                    form.id === selectedId && 'bg-bg-selected',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate text-base text-text-primary">
                    {form.name}
                  </span>
                  <span className="text-xs text-text-secondary">
                    {form.fieldCount} field{form.fieldCount === 1 ? '' : 's'} ·{' '}
                    {form.submissionCount} submission
                    {form.submissionCount === 1 ? '' : 's'}
                  </span>
                  {form.isRequired ? (
                    <Badge tone="warning">Required</Badge>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form
        noValidate
        className="flex flex-col gap-3 rounded-md border border-border-subtle bg-bg-surface px-4 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          void createForm();
        }}
      >
        <h3 className="text-sm font-medium text-text-primary">New form</h3>
        {createError ? <Alert variant="danger">{createError}</Alert> : null}
        <Field id="new-form-name" label="Form name" required>
          <Input
            id="new-form-name"
            value={createName}
            maxLength={120}
            placeholder="New client consultation"
            onChange={(event) => setCreateName(event.target.value)}
          />
        </Field>
        <Field id="new-form-description" label="Description (optional)">
          <Textarea
            id="new-form-description"
            rows={2}
            value={createDescription}
            maxLength={2000}
            onChange={(event) => setCreateDescription(event.target.value)}
          />
        </Field>
        <div className="flex items-center gap-2">
          <Checkbox
            id="new-form-required"
            checked={createRequired}
            aria-label="Required"
            onCheckedChange={(checked) => setCreateRequired(checked === true)}
          />
          <label
            htmlFor="new-form-required"
            className="text-sm text-text-primary"
          >
            Required — check-in is blocked until it is submitted
          </label>
        </div>
        <div>
          <Button
            type="submit"
            loading={createBusy}
            disabled={!createName.trim()}
            data-testid="form-create-btn"
          >
            Create form
          </Button>
        </div>
      </form>

      {selectedForm ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 flex-1 text-base font-semibold text-text-primary">
              {selectedForm.name}
            </h2>
            {selectedForm.isRequired ? (
              <Badge tone="warning">Required</Badge>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              aria-expanded={previewOpen}
              data-testid="form-preview-btn"
              onClick={() => setPreviewOpen((open) => !open)}
            >
              {previewOpen ? 'Hide preview' : 'Preview'}
            </Button>
            <Button
              type="button"
              variant="danger-ghost"
              data-testid="form-archive-btn"
              onClick={() => setArchiveOpen(true)}
            >
              Archive
            </Button>
          </div>

          {frozen ? (
            <Alert variant="warning">
              This form already has responses — archive it and create a new one
              to change its fields.
            </Alert>
          ) : null}
          {fieldsError ? <Alert variant="danger">{fieldsError}</Alert> : null}
          {saveError ? <Alert variant="danger">{saveError}</Alert> : null}
          {saveSuccess ? <Alert variant="success">{saveSuccess}</Alert> : null}

          {loadingFields ? (
            <p className="text-sm text-text-secondary">Loading fields…</p>
          ) : (
            <div className="flex flex-col gap-3">
              {drafts.map((draft, index) => (
                <fieldset
                  key={draft.key}
                  disabled={frozen}
                  className="flex flex-col gap-3 rounded-md border border-border-subtle bg-bg-surface px-4 py-3"
                >
                  <legend className="sr-only">{`Field ${index + 1}`}</legend>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field id={`${draft.key}-type`} label="Type">
                      <Select
                        id={`${draft.key}-type`}
                        value={draft.type}
                        disabled={frozen}
                        onChange={(event) =>
                          updateDraft(draft.key, {
                            type: event.target.value as FormRendererFieldType,
                          })
                        }
                      >
                        {FIELD_TYPES.map((type) => (
                          <option key={type.value} value={type.value}>
                            {type.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field id={`${draft.key}-label`} label="Label" required>
                      <Input
                        id={`${draft.key}-label`}
                        value={draft.label}
                        maxLength={200}
                        disabled={frozen}
                        onChange={(event) =>
                          updateDraft(draft.key, { label: event.target.value })
                        }
                      />
                    </Field>
                    <Field
                      id={`${draft.key}-help`}
                      label="Help text (optional)"
                    >
                      <Input
                        id={`${draft.key}-help`}
                        value={draft.helpText}
                        maxLength={500}
                        disabled={frozen}
                        onChange={(event) =>
                          updateDraft(draft.key, {
                            helpText: event.target.value,
                          })
                        }
                      />
                    </Field>
                  </div>

                  {draft.type === 'select' || draft.type === 'multiselect' ? (
                    <Field
                      id={`${draft.key}-options`}
                      label="Options (one per line, value|label)"
                      helper="Leave the label off to use the value as its label."
                    >
                      <Textarea
                        id={`${draft.key}-options`}
                        rows={3}
                        value={draft.optionsText}
                        disabled={frozen}
                        placeholder={'skin|Skin concern'}
                        onChange={(event) =>
                          updateDraft(draft.key, {
                            optionsText: event.target.value,
                          })
                        }
                      />
                    </Field>
                  ) : null}

                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <Field id={`${draft.key}-min`} label="Min (optional)">
                      <Input
                        id={`${draft.key}-min`}
                        value={draft.min}
                        disabled={frozen}
                        placeholder={draft.type === 'date' ? 'YYYY-MM-DD' : '0'}
                        onChange={(event) =>
                          updateDraft(draft.key, { min: event.target.value })
                        }
                      />
                    </Field>
                    <Field id={`${draft.key}-max`} label="Max (optional)">
                      <Input
                        id={`${draft.key}-max`}
                        value={draft.max}
                        disabled={frozen}
                        placeholder={
                          draft.type === 'date' ? 'YYYY-MM-DD' : '100'
                        }
                        onChange={(event) =>
                          updateDraft(draft.key, { max: event.target.value })
                        }
                      />
                    </Field>
                    <Field
                      id={`${draft.key}-maxlength`}
                      label="Max length (optional)"
                    >
                      <Input
                        id={`${draft.key}-maxlength`}
                        type="number"
                        min={1}
                        value={draft.maxLength}
                        disabled={frozen}
                        onChange={(event) =>
                          updateDraft(draft.key, {
                            maxLength: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field
                      id={`${draft.key}-pattern`}
                      label="Pattern (optional)"
                    >
                      <Input
                        id={`${draft.key}-pattern`}
                        value={draft.pattern}
                        disabled={frozen}
                        onChange={(event) =>
                          updateDraft(draft.key, {
                            pattern: event.target.value,
                          })
                        }
                      />
                    </Field>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <span className="flex items-center gap-2">
                      <Checkbox
                        id={`${draft.key}-required`}
                        checked={draft.isRequired}
                        disabled={frozen}
                        aria-label="Required"
                        onCheckedChange={(checked) =>
                          updateDraft(draft.key, {
                            isRequired: checked === true,
                          })
                        }
                      />
                      <label
                        htmlFor={`${draft.key}-required`}
                        className="text-sm text-text-primary"
                      >
                        Required
                      </label>
                    </span>
                    <span className="flex items-center gap-2">
                      <Checkbox
                        id={`${draft.key}-sensitive`}
                        checked={draft.isSensitive}
                        disabled={frozen}
                        aria-label="Sensitive"
                        onCheckedChange={(checked) =>
                          updateDraft(draft.key, {
                            isSensitive: checked === true,
                          })
                        }
                      />
                      <label
                        htmlFor={`${draft.key}-sensitive`}
                        className="text-sm text-text-primary"
                      >
                        Sensitive (encrypted)
                      </label>
                    </span>
                    <span className="ml-auto flex items-center gap-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={frozen || index === 0}
                        aria-label="Move field up"
                        data-testid={`field-up-${index}`}
                        onClick={() => moveDraft(draft.key, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={frozen || index === drafts.length - 1}
                        aria-label="Move field down"
                        data-testid={`field-down-${index}`}
                        onClick={() => moveDraft(draft.key, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        type="button"
                        variant="danger-ghost"
                        size="sm"
                        disabled={frozen}
                        data-testid={`field-remove-${index}`}
                        onClick={() =>
                          setDrafts((current) =>
                            current.filter(
                              (draftRow) => draftRow.key !== draft.key,
                            ),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </span>
                  </div>
                </fieldset>
              ))}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={frozen}
                  data-testid="field-add-btn"
                  onClick={addField}
                >
                  Add field
                </Button>
                <span className="ml-auto">
                  <Button
                    type="button"
                    loading={saveBusy}
                    disabled={frozen}
                    data-testid="form-save-btn"
                    onClick={() => void saveFields()}
                  >
                    Save fields
                  </Button>
                </span>
              </div>
            </div>
          )}

          {previewOpen ? (
            <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
              <h3 className="text-sm font-medium text-text-primary">Preview</h3>
              <FormRenderer
                fields={previewFields}
                values={previewValues}
                idPrefix="preview-field"
                onChange={(fieldId, value) =>
                  setPreviewValues((current) => ({
                    ...current,
                    [fieldId]: value,
                  }))
                }
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="Archive this form?"
        description="Archived forms disappear from this list and can no longer be attached to a service. Submissions already collected stay on the client record."
        confirmLabel="Archive form"
        cancelLabel="Keep form"
        variant="danger"
        confirmLoading={saveBusy}
        onConfirm={() => void archiveSelected()}
      />
    </div>
  );
}
