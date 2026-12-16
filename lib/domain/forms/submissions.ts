import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { BookingError, FormValidationError } from '../booking/errors';
import { decryptAnswer, encryptAnswer, isEncryptedValue } from './crypto';
import {
  getFormWithFields,
  type FormFieldRecord,
  type FormsContext,
} from './forms';

// Intake submissions (Phase 7 F3, workflow 06 §3): per-type answer
// validation, field-level encryption of sensitive answers at rest
// (ADR-0012), masked reads, and the audited reveal. Stored shape is
// form_submissions.answers jsonb: {"<fieldId>": {"value": ...}} with
// ciphertext strings for sensitive fields and encrypted=true iff the
// form has any sensitive field. Sensitive non-string values are
// JSON-encoded before encryption (arrays/objects via JSON.stringify;
// numbers/booleans likewise); the reveal decodes a plaintext starting
// with '[' or '{' back via JSON.parse (shortcut: a sensitive *text*
// answer literally starting with '['/'{' and valid JSON would decode
// as JSON — acceptable, and unambiguous for the structured types).
// Plaintext sensitive values never reach logs or error messages.

export interface RevealContext extends FormsContext {
  userId?: string | null;
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

// Phase 7 absence semantics (plan Ruling 2), moved verbatim from
// lib/domain/appointments/transitions.ts hasFormOutstanding: the
// appointment's service has a REQUIRED intake form and NO
// form_submissions row exists for (appointment, form). Absent table
// (pre-0031 DB) ⇒ never blocked. Any other query failure fails CLOSED
// (blocked) — the refusal rolls the transaction back.
export async function hasOutstandingRequiredForm(
  ctx: FormsContext,
  appointmentId: string,
): Promise<boolean> {
  const tables = (await ctx.db.execute(sql`
    select 1 as present
      from pg_tables
     where schemaname = 'public' and tablename = 'form_submissions'
     limit 1
  `)) as unknown as unknown[];
  if (tables.length === 0) {
    return false;
  }
  try {
    const rows = (await ctx.db.execute(sql`
      select 1 as outstanding
        from public.appointments a
        join public.services s
          on s.id = a.service_id and s.tenant_id = a.tenant_id
        join public.forms f
          on f.id = s.intake_form_id and f.tenant_id = a.tenant_id
       where a.id = ${appointmentId}
         and a.tenant_id = ${ctx.tenantId}
         and f.is_required
         and not exists (
           select 1 from public.form_submissions fs
            where fs.appointment_id = a.id
              and fs.form_id = f.id
              and fs.tenant_id = a.tenant_id
         )
       limit 1
    `)) as unknown as unknown[];
    return rows.length > 0;
  } catch {
    return true;
  }
}

export interface NormalizedAnswers {
  fieldErrors: Record<string, string>;
  values: Record<string, unknown>;
}

const REQUIRED_MESSAGE = 'This field is required';
const TEXT_DEFAULT_MAX = 2000;
const TEXTAREA_DEFAULT_MAX = 10000;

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

function plainDateBound(value: unknown): Temporal.PlainDate | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  try {
    return Temporal.PlainDate.from(value.trim());
  } catch {
    return undefined;
  }
}

function isMissing(raw: unknown): boolean {
  return raw === undefined || raw === null;
}

export function validateAndNormalizeAnswers(
  fields: readonly FormFieldRecord[],
  answersInput: Record<string, unknown>,
): NormalizedAnswers {
  const fieldErrors: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const byId = new Map(fields.map((field) => [field.id, field]));

  for (const key of Object.keys(answersInput)) {
    if (!byId.has(key)) {
      fieldErrors[key] = 'Unknown field';
    }
  }

  for (const field of fields) {
    const raw = answersInput[field.id];
    const required =
      field.type === 'consent' ? true : field.isRequired;
    const fail = (message: string) => {
      if (!Object.hasOwn(fieldErrors, field.id)) {
        fieldErrors[field.id] = message;
      }
    };

    switch (field.type) {
      case 'text':
      case 'textarea': {
        if (isMissing(raw) || raw === '') {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        if (typeof raw !== 'string') {
          fail('Enter text in this field');
          break;
        }
        const value = raw.trim();
        if (!value) {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        const cap =
          field.validation?.maxLength ??
          (field.type === 'text' ? TEXT_DEFAULT_MAX : TEXTAREA_DEFAULT_MAX);
        if (value.length > cap) {
          fail(`Keep this under ${cap} characters`);
          break;
        }
        const pattern = field.validation?.pattern;
        if (pattern) {
          let regex: RegExp | undefined;
          try {
            regex = new RegExp(pattern);
          } catch {
            regex = undefined;
          }
          if (regex && !regex.test(value)) {
            fail('Enter this in the requested format');
            break;
          }
        }
        values[field.id] = value;
        break;
      }
      case 'number': {
        if (isMissing(raw) || raw === '') {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        const parsed =
          typeof raw === 'number'
            ? raw
            : typeof raw === 'string'
              ? Number(raw.trim())
              : Number.NaN;
        if (!Number.isFinite(parsed)) {
          fail('Enter a number');
          break;
        }
        const min = numericBound(field.validation?.min);
        const max = numericBound(field.validation?.max);
        if (min !== undefined && parsed < min) {
          fail(`Enter ${min} or more`);
          break;
        }
        if (max !== undefined && parsed > max) {
          fail(`Enter ${max} or less`);
          break;
        }
        values[field.id] = parsed;
        break;
      }
      case 'date': {
        if (isMissing(raw) || raw === '') {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
          fail('Enter a date as YYYY-MM-DD');
          break;
        }
        const value = raw.trim();
        let date: Temporal.PlainDate;
        try {
          date = Temporal.PlainDate.from(value);
        } catch {
          fail('Enter a valid date');
          break;
        }
        const min = plainDateBound(field.validation?.min);
        const max = plainDateBound(field.validation?.max);
        if (min && Temporal.PlainDate.compare(date, min) < 0) {
          fail(`Enter a date on or after ${min.toString()}`);
          break;
        }
        if (max && Temporal.PlainDate.compare(date, max) > 0) {
          fail(`Enter a date on or before ${max.toString()}`);
          break;
        }
        values[field.id] = value;
        break;
      }
      case 'select': {
        if (isMissing(raw) || raw === '') {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        const allowed = new Set(field.options.map((option) => option.value));
        if (typeof raw !== 'string' || !allowed.has(raw)) {
          fail('Choose one of the options');
          break;
        }
        values[field.id] = raw;
        break;
      }
      case 'multiselect': {
        if (isMissing(raw)) {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        if (!Array.isArray(raw)) {
          fail('Choose options from the list');
          break;
        }
        const allowed = new Set(field.options.map((option) => option.value));
        const deduped: string[] = [];
        let invalid = false;
        for (const item of raw) {
          if (typeof item !== 'string' || !allowed.has(item)) {
            invalid = true;
            break;
          }
          if (!deduped.includes(item)) {
            deduped.push(item);
          }
        }
        if (invalid) {
          fail('Choose options from the list');
          break;
        }
        if (required && deduped.length === 0) {
          fail(REQUIRED_MESSAGE);
          break;
        }
        values[field.id] = deduped;
        break;
      }
      case 'checkbox': {
        if (isMissing(raw)) {
          if (required) fail(REQUIRED_MESSAGE);
          break;
        }
        const checked =
          raw === true || raw === 'true'
            ? true
            : raw === false || raw === 'false'
              ? false
              : undefined;
        if (checked === undefined) {
          fail('Answer yes or no in this field');
          break;
        }
        if (required && checked !== true) {
          fail('This field must be checked');
          break;
        }
        values[field.id] = checked;
        break;
      }
      case 'consent': {
        let agreed = raw === true || raw === 'true';
        let termsHash: string | undefined;
        let passthrough = false;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const record = raw as { value?: unknown; termsHash?: unknown };
          agreed = record.value === true || record.value === 'true';
          passthrough = true;
          if (typeof record.termsHash === 'string' && record.termsHash) {
            termsHash = record.termsHash;
          }
        }
        if (!agreed) {
          fail('Please agree to continue');
          break;
        }
        values[field.id] = passthrough
          ? { value: true, ...(termsHash ? { termsHash } : {}) }
          : true;
        break;
      }
    }
  }

  return { fieldErrors, values };
}

export function validateAnswers(
  fields: readonly FormFieldRecord[],
  answersInput: Record<string, unknown>,
): Record<string, string> {
  return validateAndNormalizeAnswers(fields, answersInput).fieldErrors;
}

function encodeSensitive(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function decodeSensitive(plaintext: string): unknown {
  if (plaintext.startsWith('[') || plaintext.startsWith('{')) {
    try {
      return JSON.parse(plaintext) as unknown;
    } catch {
      return plaintext;
    }
  }
  return plaintext;
}

export interface SubmitFormAnswersInput {
  appointmentId: string;
  formId: string;
  clientId: string;
  answers: Record<string, unknown>;
}

export async function submitFormAnswers(
  ctx: FormsContext,
  input: SubmitFormAnswersInput,
): Promise<{ submissionId: string }> {
  const form = await getFormWithFields(ctx, input.formId);
  if (form.archivedAt !== null) {
    throw new BookingError('NOT_FOUND', 'Form not found in this workspace.');
  }
  const appointmentRows = (await ctx.db.execute(sql`
    select client_id::text as client_id
      from public.appointments
     where id = ${input.appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ client_id: string }>;
  const appointment = appointmentRows[0];
  if (!appointment) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  if (appointment.client_id !== input.clientId) {
    throw new BookingError(
      'CONFLICT',
      'That appointment does not belong to this client.',
    );
  }

  const { fieldErrors, values } = validateAndNormalizeAnswers(
    form.fields,
    input.answers,
  );
  if (Object.keys(fieldErrors).length > 0) {
    throw new FormValidationError(fieldErrors);
  }

  const stored: Record<string, { value: unknown }> = {};
  for (const field of form.fields) {
    if (!Object.hasOwn(values, field.id)) {
      continue;
    }
    const value = values[field.id];
    stored[field.id] = {
      value: field.isSensitive
        ? encryptAnswer(encodeSensitive(value))
        : value,
    };
  }
  const encrypted = form.fields.some((field) => field.isSensitive);

  const inserted = (await ctx.db.execute(sql`
    insert into public.form_submissions (
      tenant_id, form_id, client_id, appointment_id, answers, encrypted
    )
    values (
      ${ctx.tenantId}, ${input.formId}, ${input.clientId},
      ${input.appointmentId}, ${JSON.stringify(stored)}::jsonb, ${encrypted}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const submissionId = inserted[0]?.id;
  if (!submissionId) {
    throw new Error('submitFormAnswers: insert returned no row');
  }
  return { submissionId };
}

export interface MaskedAnswer {
  value: unknown;
  sensitive: boolean;
  masked?: true;
}

export interface MaskedSubmission {
  submissionId: string;
  formId: string;
  submittedAt: string;
  encrypted: boolean;
  answers: Record<string, MaskedAnswer>;
}

function parseStoredAnswers(
  value: unknown,
): Record<string, { value: unknown }> {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const out: Record<string, { value: unknown }> = {};
  for (const [key, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      out[key] = { value: (entry as { value?: unknown }).value ?? null };
    }
  }
  return out;
}

export async function getAppointmentSubmission(
  ctx: FormsContext,
  appointmentId: string,
): Promise<MaskedSubmission | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, form_id::text as form_id,
           answers::text as answers_text, encrypted,
           ${iso('submitted_at', 'submitted_at')}
      from public.form_submissions
     where appointment_id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     order by submitted_at desc, id desc
     limit 1
  `)) as unknown as Array<{
    id: string;
    form_id: string;
    answers_text: unknown;
    encrypted: boolean;
    submitted_at: string;
  }>;
  const row = rows[0];
  if (!row) {
    return null;
  }
  const form = await getFormWithFields(ctx, row.form_id);
  const stored = parseStoredAnswers(row.answers_text);
  const answers: Record<string, MaskedAnswer> = {};
  for (const field of form.fields) {
    const storedValue = stored[field.id]?.value ?? null;
    if (field.isSensitive || isEncryptedValue(storedValue)) {
      answers[field.id] = { value: null, sensitive: true, masked: true };
    } else {
      answers[field.id] = { value: storedValue, sensitive: false };
    }
  }
  return {
    submissionId: row.id,
    formId: row.form_id,
    submittedAt: row.submitted_at,
    encrypted: row.encrypted,
    answers,
  };
}

export async function revealSubmissionAnswer(
  ctx: RevealContext,
  input: {
    submissionId: string;
    fieldId: string;
    actorMemberId: string;
  },
): Promise<{ value: unknown }> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, form_id::text as form_id,
           answers::text as answers_text
      from public.form_submissions
     where id = ${input.submissionId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    id: string;
    form_id: string;
    answers_text: unknown;
  }>;
  const row = rows[0];
  if (!row) {
    throw new BookingError(
      'NOT_FOUND',
      'Submission not found in this workspace.',
    );
  }
  const form = await getFormWithFields(ctx, row.form_id);
  const field = form.fields.find((candidate) => candidate.id === input.fieldId);
  if (!field) {
    throw new BookingError(
      'NOT_FOUND',
      'Field not found on this form.',
    );
  }
  if (!field.isSensitive) {
    throw new BookingError('CONFLICT', 'This answer is not sensitive.');
  }
  const storedValue = parseStoredAnswers(row.answers_text)[field.id]?.value;
  if (typeof storedValue !== 'string' || !isEncryptedValue(storedValue)) {
    throw new BookingError('CONFLICT', 'This answer is not encrypted.');
  }
  const value = decodeSensitive(decryptAnswer(storedValue));
  // Same transaction as the decrypt: a failed audit insert rolls the
  // reveal back with it, so plaintext never crosses unsent.
  await ctx.db.execute(sql`
    insert into public.audit_log (
      tenant_id, actor_member_id, actor_user_id,
      action, entity_type, entity_id, metadata
    )
    values (
      ${ctx.tenantId}, ${input.actorMemberId}, ${ctx.userId ?? null},
      'form.reveal', 'form_submission', ${row.id},
      ${JSON.stringify({ fieldId: field.id, formId: row.form_id })}::jsonb
    )
  `);
  return { value };
}
