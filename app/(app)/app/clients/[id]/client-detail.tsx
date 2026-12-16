'use client';

import { Temporal } from 'temporal-polyfill';
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  addClientNoteAction,
  anonymiseClientAction,
  deleteClientNoteAction,
  setClientBlockedAction,
  updateClientAction,
} from '@/lib/actions/clients';
import {
  getAppointmentSubmissionAction,
  getFormWithFieldsAction,
  revealAnswerAction,
} from '@/lib/actions/forms';
import type { ClientDetail } from '@/lib/domain/clients/detail';
import type { FormFieldRecord } from '@/lib/domain/forms/forms';
import type { MaskedSubmission } from '@/lib/domain/forms/submissions';
import { formatMoney } from '@/lib/format/money';
import {
  dateShortLabel,
  plainDateOf,
  timeLabel,
  timeRangeLabel,
} from '@/components/calendar/format';

// Client record (S10 detail tabs, workflow 06 §1): header facts +
// flags (row only when a flag is set), Book (plain calendar link —
// composer consumption is out of scope) and NO Message button until
// Phase 8. Tabs: Overview | History | Notes | Forms (Payments/Files
// hidden until Phases 9+, Ruling 9). The detail loader carries no
// appointment timezone or staff/allied names, so times render in the
// viewer's zone and author/preferred-staff names arrive as resolved
// props from the server page.

const STATUS_META: Record<string, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  in_progress: { label: 'In progress', tone: 'brand' },
  completed: { label: 'Completed', tone: 'neutral' },
  no_show: { label: 'No-show', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  rescheduled: { label: 'Moved', tone: 'neutral' },
};

function statusBadge(status: string) {
  const meta = STATUS_META[status] ?? {
    label: status,
    tone: 'neutral' as const,
  };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

/** Median gap (days) between rhythmDates; null under 3 dates. */
function usualGapDays(dates: readonly string[]): number | null {
  if (dates.length < 3) return null;
  const gaps: number[] = [];
  for (let index = 1; index < dates.length; index += 1) {
    // Instant durations reject date units: hours in, days out.
    const gap =
      Temporal.Instant.from(dates[index - 1] as string)
        .until(Temporal.Instant.from(dates[index] as string), {
          largestUnit: 'hours',
        })
        .total({ unit: 'hours' }) / 24;
    gaps.push(Math.abs(gap));
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 1
      ? (gaps[mid] as number)
      : ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2;
  return Math.round(median);
}

function optionLabel(
  field: FormFieldRecord | undefined,
  value: string,
): string {
  const option = field?.options.find((candidate) => candidate.value === value);
  return option ? option.label : value;
}

function answerText(
  field: FormFieldRecord | undefined,
  value: unknown,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    const text = value
      .map((item) => optionLabel(field, String(item)))
      .join(', ');
    return text === '' ? '—' : text;
  }
  if (typeof value === 'object') {
    const record = value as { value?: unknown };
    if ('value' in record) return answerText(field, record.value);
    return '—';
  }
  if (field?.type === 'select') return optionLabel(field, String(value));
  return String(value);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2 last:border-b-0">
      <dt className="text-sm text-text-secondary">{label}</dt>
      <dd className="text-right text-base text-text-primary">{children}</dd>
    </div>
  );
}

export interface ClientDetailViewProps {
  data: ClientDetail;
  currency: string;
  preferredStaffName: string | null;
  authorNames: Record<string, string>;
  canWrite: boolean;
  canDelete: boolean;
  canReveal: boolean;
}

interface EditValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  countryCode: string;
  birthDate: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  region: string;
  postalCode: string;
}

interface RevealTarget {
  summaryId: string;
  submissionId: string;
  fieldId: string;
  fieldLabel: string;
}

export function ClientDetailView({
  data,
  currency,
  preferredStaffName,
  authorNames,
  canWrite,
  canDelete,
  canReveal,
}: ClientDetailViewProps) {
  const router = useRouter();
  const { client } = data;
  const tz = Temporal.Now.timeZoneId();
  const fullName = `${client.firstName}${client.lastName ? ` ${client.lastName}` : ''}`;
  const gapDays = usualGapDays(data.rhythmDates);

  const [busy, setBusy] = useState(false);

  // Block / unblock
  const [blockOpen, setBlockOpen] = useState(false);
  const [unblockOpen, setUnblockOpen] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [blockError, setBlockError] = useState<string | null>(null);

  // Anonymise (typed-name confirm)
  const [anonymiseOpen, setAnonymiseOpen] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [anonymiseError, setAnonymiseError] = useState<string | null>(null);

  // Edit contact
  const [editOpen, setEditOpen] = useState(false);
  const [editValues, setEditValues] = useState<EditValues | null>(null);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editError, setEditError] = useState<string | null>(null);

  // Notes
  const [noteVisibility, setNoteVisibility] = useState<
    'internal' | 'client_visible'
  >('internal');
  const [noteBody, setNoteBody] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [deleteNoteId, setDeleteNoteId] = useState<string | null>(null);

  // Forms tab
  const [expanded, setExpanded] = useState<
    Record<string, { masked: MaskedSubmission; fields: FormFieldRecord[] }>
  >({});
  const [fieldsByFormId, setFieldsByFormId] = useState<
    Record<string, FormFieldRecord[]>
  >({});
  const [loadingSubmissionId, setLoadingSubmissionId] = useState<string | null>(
    null,
  );
  const [formsError, setFormsError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealTarget, setRevealTarget] = useState<RevealTarget | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealRecordedFor, setRevealRecordedFor] = useState<string | null>(
    null,
  );

  function shortDate(iso: string): string {
    return dateShortLabel(plainDateOf(iso, tz));
  }

  async function runBlock(blocked: boolean, reason?: string) {
    setBusy(true);
    setBlockError(null);
    const result = await setClientBlockedAction({
      clientId: client.id,
      blocked,
      reason: reason?.trim() ? reason.trim() : null,
    });
    setBusy(false);
    if (!result.ok) {
      setBlockError(result.message);
      return;
    }
    setBlockOpen(false);
    setUnblockOpen(false);
    setBlockReason('');
    router.refresh();
  }

  async function runAnonymise() {
    setBusy(true);
    setAnonymiseError(null);
    const result = await anonymiseClientAction({ clientId: client.id });
    setBusy(false);
    if (!result.ok) {
      setAnonymiseError(result.message);
      return;
    }
    router.push('/app/clients');
    router.refresh();
  }

  function openEdit() {
    setEditValues({
      firstName: client.firstName,
      lastName: client.lastName ?? '',
      email: client.email ?? '',
      phone: client.phone ?? '',
      countryCode: client.countryCode ?? '',
      birthDate: client.birthDate ?? '',
      addressLine1: client.addressLine1 ?? '',
      addressLine2: client.addressLine2 ?? '',
      city: client.city ?? '',
      region: client.region ?? '',
      postalCode: client.postalCode ?? '',
    });
    setEditErrors({});
    setEditError(null);
    setEditOpen(true);
  }

  async function submitEdit() {
    if (!editValues) return;
    setBusy(true);
    setEditError(null);
    setEditErrors({});
    const optional = (value: string) => {
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    };
    const result = await updateClientAction({
      clientId: client.id,
      firstName: editValues.firstName.trim(),
      lastName: optional(editValues.lastName),
      email: optional(editValues.email),
      phone: optional(editValues.phone),
      countryCode: optional(editValues.countryCode),
      birthDate: optional(editValues.birthDate),
      addressLine1: optional(editValues.addressLine1),
      addressLine2: optional(editValues.addressLine2),
      city: optional(editValues.city),
      region: optional(editValues.region),
      postalCode: optional(editValues.postalCode),
    });
    setBusy(false);
    if (!result.ok) {
      setEditErrors(result.fieldErrors ?? {});
      setEditError(
        result.fieldErrors && Object.keys(result.fieldErrors).length > 0
          ? 'Check the highlighted fields'
          : result.message,
      );
      return;
    }
    setEditOpen(false);
    router.refresh();
  }

  async function submitNote() {
    setNoteBusy(true);
    setNoteError(null);
    const result = await addClientNoteAction({
      clientId: client.id,
      visibility: noteVisibility,
      body: noteBody,
    });
    setNoteBusy(false);
    if (!result.ok) {
      setNoteError(result.message);
      return;
    }
    setNoteBody('');
    router.refresh();
  }

  async function runDeleteNote(noteId: string) {
    setNoteBusy(true);
    setNoteError(null);
    const result = await deleteClientNoteAction({ noteId });
    setNoteBusy(false);
    if (!result.ok) {
      setNoteError(result.message);
      setDeleteNoteId(null);
      return;
    }
    setDeleteNoteId(null);
    router.refresh();
  }

  async function toggleSubmission(
    summaryId: string,
    formId: string,
    appointmentId: string | null,
  ) {
    setFormsError(null);
    if (expanded[summaryId]) {
      setExpanded((current) => {
        const next = { ...current };
        delete next[summaryId];
        return next;
      });
      return;
    }
    if (!appointmentId) return;
    setLoadingSubmissionId(summaryId);
    const [maskedResult, fieldsResult] = await Promise.all([
      getAppointmentSubmissionAction({ appointmentId }),
      fieldsByFormId[formId]
        ? Promise.resolve(null)
        : getFormWithFieldsAction({ formId }),
    ]);
    setLoadingSubmissionId(null);
    if (!maskedResult.ok) {
      setFormsError(maskedResult.message);
      return;
    }
    if (!maskedResult.data) {
      setFormsError('No submission found for this appointment.');
      return;
    }
    let fields = fieldsByFormId[formId] ?? [];
    if (fieldsResult?.ok) {
      fields = fieldsResult.data.fields;
      setFieldsByFormId((current) => ({ ...current, [formId]: fields }));
    } else if (fieldsResult && !fieldsResult.ok) {
      // Labels fall back to field ids; answers still render.
      fields = [];
    }
    setExpanded((current) => ({
      ...current,
      [summaryId]: { masked: maskedResult.data as MaskedSubmission, fields },
    }));
  }

  async function runReveal() {
    if (!revealTarget) return;
    setRevealBusy(true);
    setRevealError(null);
    const result = await revealAnswerAction({
      submissionId: revealTarget.submissionId,
      fieldId: revealTarget.fieldId,
    });
    setRevealBusy(false);
    if (!result.ok) {
      setRevealError(result.message);
      return;
    }
    const field = expanded[revealTarget.summaryId]?.fields.find(
      (candidate) => candidate.id === revealTarget.fieldId,
    );
    const key = `${revealTarget.submissionId}:${revealTarget.fieldId}`;
    setRevealed((current) => ({
      ...current,
      [key]: answerText(field, result.data.value),
    }));
    setRevealRecordedFor(key);
    setRevealTarget(null);
  }

  const nextAppointment = data.upcoming[0] ?? null;
  const hasFlags =
    client.isBlocked ||
    client.requiresDeposit ||
    client.noShowCount > 0 ||
    preferredStaffName !== null;

  const contactLine = [client.email, client.phone].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
              {fullName}
            </h1>
            {contactLine ? (
              <p className="text-sm text-text-secondary">{contactLine}</p>
            ) : null}
            <p className="text-sm text-text-secondary">
              Client since {shortDate(client.createdAt)} · {data.visitsCount}{' '}
              visit{data.visitsCount === 1 ? '' : 's'} ·{' '}
              {formatMoney(data.spendMinor, currency)} lifetime
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button asChild>
              <a href="/app/calendar" data-testid="client-book-btn">
                Book
              </a>
            </Button>
          </div>
        </div>
        {hasFlags ? (
          <div className="flex flex-wrap items-center gap-2">
            {client.isBlocked ? (
              <>
                <Badge tone="danger">Blocked</Badge>
                {client.blockedReason ? (
                  <span className="text-sm text-text-secondary">
                    {client.blockedReason}
                  </span>
                ) : null}
              </>
            ) : null}
            {client.requiresDeposit ? (
              <Badge tone="warning">Requires deposit</Badge>
            ) : null}
            {client.noShowCount > 0 ? (
              <Badge tone="warning">
                {client.noShowCount} no-show
                {client.noShowCount === 1 ? '' : 's'}
              </Badge>
            ) : null}
            {preferredStaffName ? (
              <Badge tone="neutral">Preferred: {preferredStaffName}</Badge>
            ) : null}
          </div>
        ) : null}
      </div>

      <Tabs defaultValue="overview">
        <TabsList aria-label="Client record sections">
          <TabsTrigger value="overview" data-testid="client-tab-overview">
            Overview
          </TabsTrigger>
          <TabsTrigger value="history" data-testid="client-tab-history">
            History
          </TabsTrigger>
          <TabsTrigger value="notes" data-testid="client-tab-notes">
            Notes
          </TabsTrigger>
          <TabsTrigger value="forms" data-testid="client-tab-forms">
            Forms
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card>
                <CardBody className="flex flex-col gap-1">
                  <h2 className="text-sm font-medium text-text-secondary">
                    Next appointment
                  </h2>
                  {nextAppointment ? (
                    <a
                      href={`/app/appointments/${nextAppointment.id}`}
                      className="flex flex-col gap-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                    >
                      <span className="text-base text-text-primary">
                        {nextAppointment.serviceName}
                      </span>
                      <span className="text-sm text-text-secondary">
                        {dateShortLabel(
                          plainDateOf(nextAppointment.startAt, tz),
                        )}{' '}
                        ·{' '}
                        {timeRangeLabel(
                          nextAppointment.startAt,
                          nextAppointment.endAt,
                          tz,
                        )}
                      </span>
                      <span>{statusBadge(nextAppointment.status)}</span>
                    </a>
                  ) : (
                    <p className="text-sm text-text-secondary">
                      No upcoming appointments.
                    </p>
                  )}
                </CardBody>
              </Card>
              <Card>
                <CardBody className="flex flex-col gap-1">
                  <h2 className="text-sm font-medium text-text-secondary">
                    Last visit
                  </h2>
                  {data.lastVisit ? (
                    <p className="flex flex-col gap-0.5">
                      <span className="text-base text-text-primary">
                        {data.lastVisit.serviceName}
                      </span>
                      <span className="text-sm text-text-secondary">
                        {dateShortLabel(plainDateOf(data.lastVisit.endAt, tz))}{' '}
                        · {timeLabel(data.lastVisit.endAt, tz)}
                      </span>
                    </p>
                  ) : (
                    <p className="text-sm text-text-secondary">
                      No completed visits yet.
                    </p>
                  )}
                </CardBody>
              </Card>
            </div>

            {gapDays !== null ? (
              <p className="text-sm text-text-secondary">
                Usually every {gapDays} day{gapDays === 1 ? '' : 's'}
              </p>
            ) : null}

            <Card>
              <CardBody>
                <h2 className="pb-1 text-sm font-medium text-text-secondary">
                  Quick facts
                </h2>
                <dl className="flex flex-col">
                  <Fact label="Client since">
                    {shortDate(client.createdAt)}
                  </Fact>
                  {client.countryCode ? (
                    <Fact label="Country">{client.countryCode}</Fact>
                  ) : null}
                  {client.birthDate ? (
                    <Fact label="Birth date">
                      {shortDate(client.birthDate)}
                    </Fact>
                  ) : null}
                  {preferredStaffName ? (
                    <Fact label="Preferred staff">{preferredStaffName}</Fact>
                  ) : null}
                  <Fact label="Visits">{data.visitsCount}</Fact>
                  <Fact label="No-shows">{client.noShowCount}</Fact>
                  <Fact label="Lifetime spend">
                    {formatMoney(data.spendMinor, currency)}
                  </Fact>
                </dl>
              </CardBody>
            </Card>

            {data.upcoming.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h2 className="text-sm font-medium text-text-secondary">
                  Upcoming
                </h2>
                <ul className="flex flex-col overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
                  {data.upcoming.map((appointment) => (
                    <li key={appointment.id}>
                      <a
                        href={`/app/appointments/${appointment.id}`}
                        className="flex items-center gap-3 border-b border-border-subtle px-4 py-2 last:border-b-0 hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-base text-text-primary">
                            {appointment.serviceName}
                          </span>
                          <span className="text-xs text-text-secondary">
                            {dateShortLabel(
                              plainDateOf(appointment.startAt, tz),
                            )}{' '}
                            ·{' '}
                            {timeRangeLabel(
                              appointment.startAt,
                              appointment.endAt,
                              tz,
                            )}
                          </span>
                        </span>
                        {statusBadge(appointment.status)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </TabsContent>

        <TabsContent value="history">
          {data.history.length === 0 ? (
            <p className="text-sm text-text-secondary">No appointments yet.</p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
              {data.history.map((appointment) => (
                <li key={appointment.id}>
                  <a
                    href={`/app/appointments/${appointment.id}`}
                    className="flex items-center gap-3 border-b border-border-subtle px-4 py-2 last:border-b-0 hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-base text-text-primary">
                        {appointment.serviceName}
                      </span>
                      <span className="text-xs text-text-secondary">
                        {dateShortLabel(plainDateOf(appointment.startAt, tz))} ·{' '}
                        {timeRangeLabel(
                          appointment.startAt,
                          appointment.endAt,
                          tz,
                        )}
                      </span>
                    </span>
                    {statusBadge(appointment.status)}
                    <span className="shrink-0 font-numeric text-sm text-text-primary">
                      {formatMoney(
                        appointment.priceMinor + appointment.addonsTotalMinor,
                        currency,
                      )}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="notes">
          <div className="flex flex-col gap-4">
            {noteError ? <Alert variant="danger">{noteError}</Alert> : null}
            {data.notes.length === 0 ? (
              <p className="text-sm text-text-secondary">No notes yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {data.notes.map((note) => (
                  <li
                    key={note.id}
                    className="flex flex-col gap-1 rounded-md border border-border-subtle bg-bg-surface px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-text-primary">
                        {note.authorId
                          ? (authorNames[note.authorId] ?? 'Staff')
                          : 'Staff'}
                      </span>
                      <Badge
                        tone={
                          note.visibility === 'internal' ? 'warning' : 'info'
                        }
                      >
                        {note.visibility === 'internal'
                          ? 'Internal'
                          : 'Client-visible'}
                      </Badge>
                      <span className="text-xs text-text-tertiary">
                        {dateShortLabel(plainDateOf(note.createdAt, tz))} ·{' '}
                        {timeLabel(note.createdAt, tz)}
                      </span>
                    </div>
                    <p className="text-sm whitespace-pre-wrap text-text-primary">
                      {note.body}
                    </p>
                    {canWrite ? (
                      deleteNoteId === note.id ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span className="text-sm text-text-secondary">
                            Delete this note?
                          </span>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            loading={noteBusy}
                            data-testid="note-delete-confirm"
                            onClick={() => void runDeleteNote(note.id)}
                          >
                            Delete note
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={noteBusy}
                            onClick={() => setDeleteNoteId(null)}
                          >
                            Keep note
                          </Button>
                        </div>
                      ) : (
                        <div className="pt-1">
                          <Button
                            type="button"
                            variant="danger-ghost"
                            size="sm"
                            data-testid="note-delete-btn"
                            onClick={() => setDeleteNoteId(note.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {canWrite ? (
              <form
                noValidate
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitNote();
                }}
              >
                <Field id="note-visibility" label="Visible to">
                  <Select
                    id="note-visibility"
                    value={noteVisibility}
                    onChange={(event) =>
                      setNoteVisibility(
                        event.target.value === 'client_visible'
                          ? 'client_visible'
                          : 'internal',
                      )
                    }
                  >
                    <option value="internal">Staff only (internal)</option>
                    <option value="client_visible">Client-visible</option>
                  </Select>
                </Field>
                <Field id="note-body" label="Note">
                  <Textarea
                    id="note-body"
                    rows={3}
                    value={noteBody}
                    maxLength={4000}
                    onChange={(event) => setNoteBody(event.target.value)}
                  />
                </Field>
                <div>
                  <Button
                    type="submit"
                    loading={noteBusy}
                    disabled={!noteBody.trim()}
                    data-testid="note-add-btn"
                  >
                    Add note
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        </TabsContent>

        <TabsContent value="forms">
          <div className="flex flex-col gap-4">
            {formsError ? <Alert variant="danger">{formsError}</Alert> : null}
            {data.submissions.length === 0 ? (
              <p className="text-sm text-text-secondary">
                No form submissions yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {data.submissions.map((submission) => {
                  const open = expanded[submission.id];
                  return (
                    <li
                      key={submission.id}
                      className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-surface px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-medium text-text-primary">
                          {submission.formName}
                        </span>
                        {submission.encrypted ? (
                          <Badge tone="info">Encrypted</Badge>
                        ) : null}
                        <span className="text-xs text-text-tertiary">
                          {dateShortLabel(
                            plainDateOf(submission.submittedAt, tz),
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {submission.appointmentId ? (
                          <a
                            href={`/app/appointments/${submission.appointmentId}`}
                            className="text-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                          >
                            View appointment
                          </a>
                        ) : null}
                        {submission.appointmentId ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={loadingSubmissionId === submission.id}
                            data-testid="form-view-btn"
                            aria-expanded={Boolean(open)}
                            onClick={() =>
                              void toggleSubmission(
                                submission.id,
                                submission.formId,
                                submission.appointmentId,
                              )
                            }
                          >
                            {open ? 'Hide answers' : 'View answers'}
                          </Button>
                        ) : null}
                      </div>
                      {open ? (
                        <dl className="flex flex-col gap-2 border-t border-border-subtle pt-2">
                          {open.fields.length === 0 ? (
                            <p className="text-sm text-text-secondary">
                              Field labels unavailable.
                            </p>
                          ) : (
                            open.fields.map((field) => {
                              const masked = open.masked.answers[field.id];
                              const revealKey = `${open.masked.submissionId}:${field.id}`;
                              const revealedValue = revealed[revealKey];
                              return (
                                <div
                                  key={field.id}
                                  className="flex flex-col gap-0.5"
                                >
                                  <dt className="text-sm font-medium text-text-secondary">
                                    {field.label}
                                  </dt>
                                  <dd className="flex flex-wrap items-center gap-2 text-sm text-text-primary">
                                    {masked?.masked ? (
                                      revealedValue !== undefined ? (
                                        <>
                                          <span>{revealedValue}</span>
                                          {revealRecordedFor === revealKey ? (
                                            <span className="text-xs text-text-tertiary">
                                              Reveal recorded
                                            </span>
                                          ) : null}
                                        </>
                                      ) : (
                                        <>
                                          <span aria-label="Sensitive answer hidden">
                                            ••••
                                          </span>
                                          {canReveal ? (
                                            <Button
                                              type="button"
                                              variant="secondary"
                                              size="sm"
                                              data-testid="form-reveal-btn"
                                              onClick={() =>
                                                setRevealTarget({
                                                  summaryId: submission.id,
                                                  submissionId:
                                                    open.masked.submissionId,
                                                  fieldId: field.id,
                                                  fieldLabel: field.label,
                                                })
                                              }
                                            >
                                              Reveal
                                            </Button>
                                          ) : null}
                                        </>
                                      )
                                    ) : (
                                      <span>
                                        {answerText(field, masked?.value)}
                                      </span>
                                    )}
                                  </dd>
                                </div>
                              );
                            })
                          )}
                        </dl>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
        {canWrite ? (
          <Button
            type="button"
            variant="secondary"
            data-testid="client-edit-btn"
            onClick={openEdit}
          >
            Edit contact
          </Button>
        ) : null}
        {canWrite && client.isBlocked ? (
          <Button
            type="button"
            variant="secondary"
            data-testid="client-unblock-btn"
            onClick={() => setUnblockOpen(true)}
          >
            Unblock
          </Button>
        ) : null}
        {canWrite && !client.isBlocked ? (
          <Button
            type="button"
            variant="secondary"
            data-testid="client-block-btn"
            onClick={() => {
              setBlockError(null);
              setBlockReason('');
              setBlockOpen(true);
            }}
          >
            Block
          </Button>
        ) : null}
        <Button asChild variant="secondary">
          <a href="/app/clients/merge">Merge with another client</a>
        </Button>
        {canDelete ? (
          <Button
            type="button"
            variant="danger-ghost"
            data-testid="client-anonymise-btn"
            onClick={() => {
              setTypedName('');
              setAnonymiseError(null);
              setAnonymiseOpen(true);
            }}
          >
            Anonymise
          </Button>
        ) : null}
      </div>

      <Dialog
        open={blockOpen}
        onOpenChange={(open) => {
          setBlockOpen(open);
          if (!open) setBlockError(null);
        }}
      >
        <DialogContent size="sm">
          <DialogHeader
            title={`Block ${fullName}?`}
            description="A blocked client cannot book. Add a reason — it stays on their record."
          />
          <div className="flex flex-col gap-4">
            {blockError ? <Alert variant="danger">{blockError}</Alert> : null}
            <Field id="client-block-reason" label="Reason" required>
              <Input
                id="client-block-reason"
                value={blockReason}
                maxLength={500}
                onChange={(event) => setBlockReason(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setBlockOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={busy}
                disabled={!blockReason.trim()}
                onClick={() => void runBlock(true, blockReason)}
              >
                Block client
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={unblockOpen}
        onOpenChange={setUnblockOpen}
        title={`Unblock ${fullName}?`}
        description="They will be able to book again."
        confirmLabel="Unblock client"
        cancelLabel="Keep blocked"
        confirmLoading={busy}
        onConfirm={() => void runBlock(false)}
      />

      <Dialog
        open={anonymiseOpen}
        onOpenChange={(open) => {
          setAnonymiseOpen(open);
          if (!open) setAnonymiseError(null);
        }}
      >
        <DialogContent size="sm">
          <DialogHeader
            title={`Anonymise ${fullName}?`}
            description="Their contact details are removed and their name becomes 'Removed'. Appointments are kept. This cannot be undone."
          />
          <div className="flex flex-col gap-4">
            {anonymiseError ? (
              <Alert variant="danger">{anonymiseError}</Alert>
            ) : null}
            <Field
              id="client-anonymise-confirm"
              label={`Type ${client.firstName} to confirm`}
              required
            >
              <Input
                id="client-anonymise-confirm"
                value={typedName}
                autoComplete="off"
                onChange={(event) => setTypedName(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAnonymiseOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={busy}
                disabled={typedName !== client.firstName}
                data-testid="client-anonymise-confirm"
                onClick={() => void runAnonymise()}
              >
                Anonymise client
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={revealTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRevealTarget(null);
            setRevealError(null);
          }
        }}
      >
        <DialogContent size="sm">
          <DialogHeader
            title={
              revealTarget
                ? `Reveal “${revealTarget.fieldLabel}”?`
                : 'Reveal answer'
            }
            description="Revealing a sensitive answer is recorded in the audit log."
          />
          <div className="flex flex-col gap-4">
            {revealError ? <Alert variant="danger">{revealError}</Alert> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setRevealTarget(null);
                  setRevealError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                loading={revealBusy}
                data-testid="form-reveal-confirm"
                onClick={() => void runReveal()}
              >
                Reveal answer
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {editValues ? (
        <Dialog
          open={editOpen}
          onOpenChange={(open) => {
            setEditOpen(open);
            if (!open) {
              setEditError(null);
              setEditErrors({});
            }
          }}
        >
          <DialogContent size="md">
            <DialogHeader
              title="Edit contact"
              description="Names and contact details for this client."
            />
            <form
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void submitEdit();
              }}
            >
              {editError ? <Alert variant="danger">{editError}</Alert> : null}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="edit-first"
                  label="First name"
                  required
                  error={editErrors.firstName}
                >
                  <Input
                    id="edit-first"
                    autoComplete="given-name"
                    value={editValues.firstName}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        firstName: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-last"
                  label="Last name (optional)"
                  error={editErrors.lastName}
                >
                  <Input
                    id="edit-last"
                    autoComplete="family-name"
                    value={editValues.lastName}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        lastName: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-email"
                  label="Email (optional)"
                  error={editErrors.email}
                >
                  <Input
                    id="edit-email"
                    type="email"
                    autoComplete="email"
                    value={editValues.email}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        email: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-phone"
                  label="Phone (optional)"
                  error={editErrors.phone}
                >
                  <Input
                    id="edit-phone"
                    type="tel"
                    autoComplete="tel"
                    value={editValues.phone}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        phone: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-country"
                  label="Country code (optional)"
                  helper="Two letters, e.g. PH"
                  error={editErrors.countryCode}
                >
                  <Input
                    id="edit-country"
                    autoComplete="country"
                    maxLength={2}
                    value={editValues.countryCode}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        countryCode: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-birth"
                  label="Birth date (optional)"
                  error={editErrors.birthDate}
                >
                  <Input
                    id="edit-birth"
                    type="date"
                    value={editValues.birthDate}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        birthDate: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-address1"
                  label="Address line 1 (optional)"
                  error={editErrors.addressLine1}
                >
                  <Input
                    id="edit-address1"
                    autoComplete="address-line1"
                    value={editValues.addressLine1}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        addressLine1: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-address2"
                  label="Address line 2 (optional)"
                  error={editErrors.addressLine2}
                >
                  <Input
                    id="edit-address2"
                    autoComplete="address-line2"
                    value={editValues.addressLine2}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        addressLine2: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-city"
                  label="City (optional)"
                  error={editErrors.city}
                >
                  <Input
                    id="edit-city"
                    autoComplete="address-level2"
                    value={editValues.city}
                    onChange={(event) =>
                      setEditValues({ ...editValues, city: event.target.value })
                    }
                  />
                </Field>
                <Field
                  id="edit-region"
                  label="Region (optional)"
                  error={editErrors.region}
                >
                  <Input
                    id="edit-region"
                    autoComplete="address-level1"
                    value={editValues.region}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        region: event.target.value,
                      })
                    }
                  />
                </Field>
                <Field
                  id="edit-postal"
                  label="Postal code (optional)"
                  error={editErrors.postalCode}
                >
                  <Input
                    id="edit-postal"
                    autoComplete="postal-code"
                    value={editValues.postalCode}
                    onChange={(event) =>
                      setEditValues({
                        ...editValues,
                        postalCode: event.target.value,
                      })
                    }
                  />
                </Field>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  loading={busy}
                  data-testid="client-edit-save"
                >
                  Save changes
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
