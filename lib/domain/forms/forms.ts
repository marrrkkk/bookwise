import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { BookingError } from '../booking/errors';
import type { Tx } from '../tenancy/context';

// Intake forms domain (Phase 7 F3, blueprint 07-workflows/06 §3.1):
// forms + fields CRUD under one tenant pin. Lifecycle is archived_at
// only (0031 header): no status column, and "outstanding" is absence
// of a submission row (Ruling 2). Field structure freezes once a form
// has any submission (Ruling 7) — answers are keyed by field id, so a
// post-submission edit would strand them; archive + recreate instead.
// Every function takes the structural {tenantId, db} subset shared by
// TenantContext (member path) and BookingContext (public path).

export interface FormsContext {
  tenantId: string;
  db: Tx;
}

export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'multiselect',
  'checkbox',
  'consent',
] as const;

export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export interface FormFieldOption {
  value: string;
  label: string;
}

// Stored in form_fields.validation jsonb (0031 DDL comment shape).
// min/max are numbers for number fields, YYYY-MM-DD strings for date.
export interface FormFieldValidation {
  min?: number | string | null;
  max?: number | string | null;
  pattern?: string | null;
  maxLength?: number | null;
}

export interface FormFieldInput {
  id?: string;
  type: FormFieldType;
  label: string;
  helpText?: string | null;
  placeholder?: string | null;
  isRequired?: boolean;
  isSensitive?: boolean;
  options?: FormFieldOption[] | null;
  validation?: FormFieldValidation | null;
  position?: number;
}

export interface FormFieldRecord {
  id: string;
  type: FormFieldType;
  label: string;
  helpText: string | null;
  placeholder: string | null;
  isRequired: boolean;
  isSensitive: boolean;
  options: FormFieldOption[];
  validation: FormFieldValidation | null;
  position: number;
}

export interface FormSummary {
  id: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  createdAt: string;
  fieldCount: number;
  submissionCount: number;
}

export interface FormWithFields {
  id: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  archivedAt: string | null;
  createdAt: string;
  fields: FormFieldRecord[];
}

const MAX_FIELDS_PER_FORM = 100;
const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 2000;

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

function parseJsonText<T>(value: unknown): T | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

function toOptions(value: unknown): FormFieldOption[] {
  const parsed = parseJsonText<unknown[]>(value);
  if (!Array.isArray(parsed)) {
    return [];
  }
  const options: FormFieldOption[] = [];
  for (const item of parsed) {
    if (item && typeof item === 'object') {
      const record = item as { value?: unknown; label?: unknown };
      if (
        typeof record.value === 'string' &&
        typeof record.label === 'string'
      ) {
        options.push({ value: record.value, label: record.label });
      }
    }
  }
  return options;
}

function toValidation(value: unknown): FormFieldValidation | null {
  const parsed = parseJsonText<Record<string, unknown>>(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const validation: FormFieldValidation = {};
  if (typeof parsed.min === 'number' || typeof parsed.min === 'string') {
    validation.min = parsed.min;
  }
  if (typeof parsed.max === 'number' || typeof parsed.max === 'string') {
    validation.max = parsed.max;
  }
  if (typeof parsed.pattern === 'string') {
    validation.pattern = parsed.pattern;
  }
  if (typeof parsed.maxLength === 'number') {
    validation.maxLength = parsed.maxLength;
  }
  return Object.keys(validation).length > 0 ? validation : null;
}

interface FormRow {
  id: string;
  name: string;
  description: string | null;
  is_required: boolean;
  archived_at: string | null;
  created_at: string;
}

interface FormFieldRow {
  id: string;
  type: string;
  label: string;
  help_text: string | null;
  placeholder: string | null;
  is_required: boolean;
  is_sensitive: boolean;
  options_text: unknown;
  validation_text: unknown;
  position: number;
}

function toFieldRecord(row: FormFieldRow): FormFieldRecord {
  return {
    id: row.id,
    type: row.type as FormFieldType,
    label: row.label,
    helpText: row.help_text,
    placeholder: row.placeholder,
    isRequired: row.is_required,
    isSensitive: row.is_sensitive,
    options: toOptions(row.options_text),
    validation: toValidation(row.validation_text),
    position: row.position,
  };
}

const FORM_COLUMNS = sql`
  id::text as id, name, description, is_required,
  case when archived_at is null then null
       else to_char(archived_at at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as archived_at,
  ${iso('created_at', 'created_at')}
`;

export async function listForms(ctx: FormsContext): Promise<FormSummary[]> {
  const rows = (await ctx.db.execute(sql`
    select ${FORM_COLUMNS},
           (select count(*)::int from public.form_fields ff
             where ff.form_id = f.id and ff.tenant_id = f.tenant_id) as field_count,
           (select count(*)::int from public.form_submissions fs
             where fs.form_id = f.id and fs.tenant_id = f.tenant_id) as submission_count
      from public.forms f
     where f.tenant_id = ${ctx.tenantId} and f.archived_at is null
     order by f.created_at desc, f.id desc
  `)) as unknown as Array<
    FormRow & { field_count: number; submission_count: number }
  >;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    isRequired: row.is_required,
    createdAt: row.created_at,
    fieldCount: row.field_count,
    submissionCount: row.submission_count,
  }));
}

export async function createForm(
  ctx: FormsContext,
  input: { name: string; description?: string | null; isRequired?: boolean },
): Promise<{ formId: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) {
    throw new BookingError(
      'VALIDATION',
      'Give the form a name between 1 and 120 characters.',
    );
  }
  const description = input.description?.trim() ?? '';
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new BookingError('VALIDATION', 'Form description is too long.');
  }
  const inserted = (await ctx.db.execute(sql`
    insert into public.forms (tenant_id, name, description, is_required)
    values (
      ${ctx.tenantId}, ${name}, ${description ? description : null},
      ${input.isRequired ?? true}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const formId = inserted[0]?.id;
  if (!formId) {
    throw new Error('createForm: insert returned no row');
  }
  return { formId };
}

export async function archiveForm(
  ctx: FormsContext,
  formId: string,
): Promise<{ formId: string; archived: true }> {
  const updated = (await ctx.db.execute(sql`
    update public.forms
       set archived_at = now()
     where id = ${formId} and tenant_id = ${ctx.tenantId}
       and archived_at is null
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (updated[0]) {
    return { formId, archived: true };
  }
  // Idempotent: an already-archived form of this tenant is a no-op;
  // a missing/foreign form is NOT_FOUND.
  const existing = (await ctx.db.execute(sql`
    select id::text as id
      from public.forms
     where id = ${formId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!existing[0]) {
    throw new BookingError('NOT_FOUND', 'Form not found in this workspace.');
  }
  return { formId, archived: true };
}

interface NormalizedField {
  type: FormFieldType;
  label: string;
  helpText: string | null;
  placeholder: string | null;
  isRequired: boolean;
  isSensitive: boolean;
  options: FormFieldOption[] | null;
  validation: FormFieldValidation | null;
  sortKey: number;
  index: number;
}

function isPlainDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  try {
    Temporal.PlainDate.from(value);
    return true;
  } catch {
    return false;
  }
}

function numericBound(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function normalizeValidation(
  type: FormFieldType,
  raw: FormFieldValidation | null | undefined,
): FormFieldValidation | null {
  if (!raw) {
    return null;
  }
  const validation: FormFieldValidation = {};
  if (raw.maxLength !== null && raw.maxLength !== undefined) {
    if (
      !Number.isInteger(raw.maxLength) ||
      raw.maxLength < 1 ||
      raw.maxLength > 10000
    ) {
      throw new BookingError(
        'VALIDATION',
        'One field has an invalid maximum length.',
      );
    }
    validation.maxLength = raw.maxLength;
  }
  if (raw.pattern !== null && raw.pattern !== undefined) {
    const pattern = raw.pattern.trim();
    if (pattern) {
      try {
        new RegExp(pattern);
      } catch {
        throw new BookingError(
          'VALIDATION',
          'One field has an invalid pattern.',
        );
      }
      validation.pattern = pattern;
    }
  }
  const hasMin = raw.min !== null && raw.min !== undefined;
  const hasMax = raw.max !== null && raw.max !== undefined;
  if (hasMin || hasMax) {
    if (type === 'date') {
      const min = hasMin ? String(raw.min).trim() : undefined;
      const max = hasMax ? String(raw.max).trim() : undefined;
      if (
        (min !== undefined && !isPlainDate(min)) ||
        (max !== undefined && !isPlainDate(max)) ||
        (min !== undefined &&
          max !== undefined &&
          Temporal.PlainDate.compare(
            Temporal.PlainDate.from(min),
            Temporal.PlainDate.from(max),
          ) > 0)
      ) {
        throw new BookingError(
          'VALIDATION',
          'One field has an invalid date range.',
        );
      }
      if (min !== undefined) validation.min = min;
      if (max !== undefined) validation.max = max;
    } else {
      const min = hasMin ? numericBound(raw.min) : undefined;
      const max = hasMax ? numericBound(raw.max) : undefined;
      if (
        (hasMin && min === undefined) ||
        (hasMax && max === undefined) ||
        (min !== undefined && max !== undefined && min > max)
      ) {
        throw new BookingError('VALIDATION', 'One field has an invalid range.');
      }
      if (min !== undefined) validation.min = min;
      if (max !== undefined) validation.max = max;
    }
  }
  return Object.keys(validation).length > 0 ? validation : null;
}

function normalizeField(field: FormFieldInput, index: number): NormalizedField {
  if (!(FORM_FIELD_TYPES as readonly string[]).includes(field.type)) {
    throw new BookingError('VALIDATION', 'Each field needs a valid type.');
  }
  const label = field.label.trim();
  if (label.length < 1 || label.length > 200) {
    throw new BookingError(
      'VALIDATION',
      'Each field needs a label between 1 and 200 characters.',
    );
  }
  const helpText = field.helpText?.trim() ?? '';
  if (helpText.length > 500) {
    throw new BookingError('VALIDATION', 'Field help text is too long.');
  }
  const placeholder = field.placeholder?.trim() ?? '';
  if (placeholder.length > 200) {
    throw new BookingError('VALIDATION', 'Field placeholder is too long.');
  }
  let options: FormFieldOption[] | null = null;
  if (field.type === 'select' || field.type === 'multiselect') {
    if (!field.options || field.options.length === 0) {
      throw new BookingError(
        'VALIDATION',
        'Select fields need a list of options.',
      );
    }
    const seen = new Set<string>();
    options = [];
    for (const option of field.options) {
      const value = option.value.trim();
      const optionLabel = option.label.trim();
      if (
        !value ||
        value.length > 200 ||
        !optionLabel ||
        optionLabel.length > 200
      ) {
        throw new BookingError(
          'VALIDATION',
          'Each option needs a value and a label.',
        );
      }
      if (seen.has(value)) {
        throw new BookingError(
          'VALIDATION',
          'Field options must have unique values.',
        );
      }
      seen.add(value);
      options.push({ value, label: optionLabel });
    }
  }
  return {
    type: field.type,
    label,
    helpText: helpText ? helpText : null,
    placeholder: placeholder ? placeholder : null,
    isRequired: field.isRequired ?? false,
    isSensitive: field.isSensitive ?? false,
    options,
    validation: normalizeValidation(field.type, field.validation),
    sortKey: field.position ?? index,
    index,
  };
}

export async function saveFormFields(
  ctx: FormsContext,
  formId: string,
  fields: FormFieldInput[],
): Promise<{ formId: string; fieldCount: number }> {
  const formRows = (await ctx.db.execute(sql`
    select id::text as id, (archived_at is not null) as is_archived
      from public.forms
     where id = ${formId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string; is_archived: boolean }>;
  const form = formRows[0];
  if (!form) {
    throw new BookingError('NOT_FOUND', 'Form not found in this workspace.');
  }
  if (form.is_archived) {
    throw new BookingError(
      'CONFLICT',
      'This form is archived — create a new form to change its fields.',
    );
  }
  // Ruling 7 freeze: any submission locks the whole structure (labels,
  // options, sensitivity — answers are keyed by field id).
  const submissionRows = (await ctx.db.execute(sql`
    select 1 as present
      from public.form_submissions
     where form_id = ${formId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as unknown[];
  if (submissionRows.length > 0) {
    throw new BookingError(
      'CONFLICT',
      'This form already has responses — archive it and create a new one to change its fields.',
    );
  }
  if (fields.length > MAX_FIELDS_PER_FORM) {
    throw new BookingError(
      'VALIDATION',
      `A form can have at most ${MAX_FIELDS_PER_FORM} fields.`,
    );
  }
  const normalized = fields
    .map((field, index) => normalizeField(field, index))
    .sort((a, b) => a.sortKey - b.sortKey || a.index - b.index);

  await ctx.db.execute(sql`
    delete from public.form_fields
     where form_id = ${formId} and tenant_id = ${ctx.tenantId}
  `);
  for (let position = 0; position < normalized.length; position += 1) {
    const field = normalized[position]!;
    const optionsJson = field.options ? JSON.stringify(field.options) : null;
    const validationJson = field.validation
      ? JSON.stringify(field.validation)
      : null;
    await ctx.db.execute(sql`
      insert into public.form_fields (
        tenant_id, form_id, type, label, help_text, placeholder,
        is_required, options, validation, is_sensitive, position
      )
      values (
        ${ctx.tenantId}, ${formId}, ${field.type}, ${field.label},
        ${field.helpText}, ${field.placeholder}, ${field.isRequired},
        ${optionsJson}::jsonb, ${validationJson}::jsonb,
        ${field.isSensitive}, ${position}
      )
    `);
  }
  return { formId, fieldCount: normalized.length };
}

export async function attachIntakeForm(
  ctx: FormsContext,
  input: { serviceId: string; formId: string | null },
): Promise<{ serviceId: string }> {
  const serviceRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.services
     where id = ${input.serviceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!serviceRows[0]) {
    throw new BookingError('NOT_FOUND', 'Service not found in this workspace.');
  }
  if (input.formId !== null) {
    const formRows = (await ctx.db.execute(sql`
      select id::text as id, (archived_at is not null) as is_archived
        from public.forms
       where id = ${input.formId} and tenant_id = ${ctx.tenantId}
       limit 1
    `)) as unknown as Array<{ id: string; is_archived: boolean }>;
    const form = formRows[0];
    if (!form) {
      throw new BookingError('NOT_FOUND', 'Form not found in this workspace.');
    }
    if (form.is_archived) {
      throw new BookingError(
        'CONFLICT',
        'That form is archived — choose an active form or none.',
      );
    }
  }
  await ctx.db.execute(sql`
    update public.services
       set intake_form_id = ${input.formId}
     where id = ${input.serviceId} and tenant_id = ${ctx.tenantId}
  `);
  return { serviceId: input.serviceId };
}

export async function getFormWithFields(
  ctx: FormsContext,
  formId: string,
): Promise<FormWithFields> {
  const formRows = (await ctx.db.execute(sql`
    select ${FORM_COLUMNS}
      from public.forms f
     where f.id = ${formId} and f.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as FormRow[];
  const form = formRows[0];
  if (!form) {
    throw new BookingError('NOT_FOUND', 'Form not found in this workspace.');
  }
  const fieldRows = (await ctx.db.execute(sql`
    select id::text as id, type::text as type, label, help_text, placeholder,
           is_required, is_sensitive,
           options::text as options_text, validation::text as validation_text,
           position
      from public.form_fields
     where form_id = ${formId} and tenant_id = ${ctx.tenantId}
     order by position asc, created_at asc, id asc
  `)) as unknown as FormFieldRow[];
  return {
    id: form.id,
    name: form.name,
    description: form.description,
    isRequired: form.is_required,
    archivedAt: form.archived_at,
    createdAt: form.created_at,
    fields: fieldRows.map(toFieldRecord),
  };
}
