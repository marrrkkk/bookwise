'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Temporal } from 'temporal-polyfill';
import {
  decideTimeOffAction,
  deleteOverrideAction,
  previewAvailabilityChangeAction,
  requestTimeOffAction,
  saveAvailabilityRulesAction,
  upsertOverrideAction,
} from '@/lib/actions/availability';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { READONLY_NOTICE } from '@/lib/ui/nav';

// Availability editor client (S11): weekly blocks per staff member +
// location (time inputs; drag is Phase 6 calendar work), date
// overrides, own time-off requests and manager decisions. Save runs
// the consequence preview first — affected appointments open a
// dialog whose safe default is keeping the current hours.

interface StaffOption {
  id: string;
  memberId: string;
  name: string;
  title: string | null;
  position: number;
  isBookable: boolean;
}

interface OverrideRow {
  id: string;
  locationId: string | null;
  onDate: string;
  kind: string;
  blocks: unknown;
}

interface TimeOffRow {
  id: string;
  startAt: string;
  endAt: string;
  reason: string | null;
  status: string;
  requestedBy: string | null;
}

interface TimeRange {
  start: string;
  end: string;
}

const WEEK_ROWS: Array<{ weekday: number; label: string }> = [
  { weekday: 1, label: 'Mon' },
  { weekday: 2, label: 'Tue' },
  { weekday: 3, label: 'Wed' },
  { weekday: 4, label: 'Thu' },
  { weekday: 5, label: 'Fri' },
  { weekday: 6, label: 'Sat' },
  { weekday: 0, label: 'Sun' },
];

function sortedRanges(ranges: readonly TimeRange[]): TimeRange[] {
  return [...ranges].sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : 0,
  );
}

function minutesOf(wall: string): number {
  const [hours = '0', minutes = '0'] = wall.split(':');
  return Number(hours) * 60 + Number(minutes);
}

function blocksText(blocks: unknown): string {
  if (!Array.isArray(blocks)) {
    return '';
  }
  return blocks
    .map((block) => {
      if (block && typeof block === 'object') {
        const record = block as Record<string, unknown>;
        if (
          typeof record.start === 'string' &&
          typeof record.end === 'string'
        ) {
          return `${record.start}–${record.end}`;
        }
      }
      return '';
    })
    .filter(Boolean)
    .join(', ');
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatInstant(instantISO: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO('UTC');
  return `${zoned.year}-${pad2(zoned.month)}-${pad2(zoned.day)} ${pad2(zoned.hour)}:${pad2(zoned.minute)}`;
}

function localToInstant(localValue: string): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return Temporal.PlainDateTime.from(localValue)
    .toZonedDateTime(zone)
    .toInstant()
    .toString();
}

export interface AvailabilityEditorProps {
  staff: StaffOption[];
  staffProfileId: string | null;
  rulesByWeekday: Record<
    number,
    Array<{ locationId: string; start: string; end: string }>
  >;
  overrides: OverrideRow[];
  timeOff: TimeOffRow[];
  locations: Array<{ id: string; name: string }>;
  canEdit: boolean;
  canApprove: boolean;
  ownStaffProfileId: string | null;
}

export function AvailabilityEditor({
  staff,
  staffProfileId,
  rulesByWeekday,
  overrides,
  timeOff,
  locations,
  canEdit,
  canApprove,
  ownStaffProfileId,
}: AvailabilityEditorProps) {
  const router = useRouter();
  const firstLocationId = locations[0]?.id ?? '';

  function weekFor(locationId: string): Record<number, TimeRange[]> {
    const week: Record<number, TimeRange[]> = {};
    for (let weekday = 0; weekday < 7; weekday += 1) {
      week[weekday] = (rulesByWeekday[weekday] ?? [])
        .filter((rule) => rule.locationId === locationId)
        .map((rule) => ({ start: rule.start, end: rule.end }));
    }
    return week;
  }

  const [locationId, setLocationId] = useState(firstLocationId);
  const [week, setWeek] = useState<Record<number, TimeRange[]>>(() =>
    weekFor(firstLocationId),
  );
  const [message, setMessage] = useState<{
    kind: 'error' | 'ok';
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{
    affectedCount: number;
    first: Array<{ appointmentId: string; startAt: string }>;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  const [overrideDate, setOverrideDate] = useState('');
  const [overrideKind, setOverrideKind] = useState<'closed' | 'custom'>(
    'closed',
  );
  const [overrideStart, setOverrideStart] = useState('09:00');
  const [overrideEnd, setOverrideEnd] = useState('17:00');

  const [timeOffStart, setTimeOffStart] = useState('');
  const [timeOffEnd, setTimeOffEnd] = useState('');
  const [timeOffReason, setTimeOffReason] = useState('');

  if (!staffProfileId) {
    return (
      <EmptyState
        title="No staff profiles yet"
        message="Availability belongs to a staff member. Add one from the Team page first."
      />
    );
  }

  const initialWeek = weekFor(locationId);
  const sortedWeek: Record<number, TimeRange[]> = {};
  for (let weekday = 0; weekday < 7; weekday += 1) {
    sortedWeek[weekday] = sortedRanges(week[weekday] ?? []);
  }
  const dirty = JSON.stringify(sortedWeek) !== JSON.stringify(initialWeek);
  const totalMinutes = Object.values(sortedWeek)
    .flat()
    .reduce(
      (sum, range) =>
        sum + Math.max(0, minutesOf(range.end) - minutesOf(range.start)),
      0,
    );
  const slotsPerWeek = Math.floor(totalMinutes / 45);

  function changeLocation(nextId: string): void {
    setLocationId(nextId);
    setWeek(weekFor(nextId));
    setMessage(null);
  }

  function updateRange(
    weekday: number,
    index: number,
    field: 'start' | 'end',
    value: string,
  ): void {
    setWeek((current) => {
      const ranges = [...(current[weekday] ?? [])];
      const existing = ranges[index] ?? { start: '09:00', end: '17:00' };
      ranges[index] = { ...existing, [field]: value };
      return { ...current, [weekday]: ranges };
    });
  }

  function addBlock(weekday: number): void {
    setWeek((current) => ({
      ...current,
      [weekday]: [
        ...(current[weekday] ?? []),
        { start: '09:00', end: '17:00' },
      ],
    }));
  }

  function removeBlock(weekday: number, index: number): void {
    setWeek((current) => ({
      ...current,
      [weekday]: (current[weekday] ?? []).filter((_, i) => i !== index),
    }));
  }

  async function persist(): Promise<void> {
    setSaving(true);
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const result = await saveAvailabilityRulesAction({
        staffProfileId,
        locationId,
        weekday,
        ranges: sortedWeek[weekday] ?? [],
      });
      if (!result.ok) {
        setMessage({ kind: 'error', text: result.message });
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    setMessage({ kind: 'ok', text: 'Changes saved.' });
    router.refresh();
  }

  async function saveFlow(): Promise<void> {
    const proposedByWeekday: Record<string, TimeRange[]> = {};
    for (let weekday = 0; weekday < 7; weekday += 1) {
      proposedByWeekday[String(weekday)] = sortedWeek[weekday] ?? [];
    }
    const result = await previewAvailabilityChangeAction({
      staffProfileId,
      locationId,
      proposedByWeekday,
    });
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    if (result.data.affectedCount > 0) {
      setPreview(result.data);
      setPreviewOpen(true);
      return;
    }
    await persist();
  }

  async function onOverrideSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const result = await upsertOverrideAction({
      staffProfileId,
      locationId: locationId || null,
      onDate: overrideDate,
      kind: overrideKind,
      blocks:
        overrideKind === 'closed'
          ? []
          : [{ start: overrideStart, end: overrideEnd }],
    });
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    setMessage({ kind: 'ok', text: 'Date override saved.' });
    router.refresh();
  }

  async function onDeleteOverride(overrideId: string): Promise<void> {
    const result = await deleteOverrideAction({ overrideId });
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    router.refresh();
  }

  async function onTimeOffSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!ownStaffProfileId) {
      return;
    }
    const result = await requestTimeOffAction({
      staffProfileId: ownStaffProfileId,
      startAt: localToInstant(timeOffStart),
      endAt: localToInstant(timeOffEnd),
      reason: timeOffReason.trim() ? timeOffReason.trim() : undefined,
    });
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    setMessage({ kind: 'ok', text: 'Time off requested.' });
    router.refresh();
  }

  async function onDecide(
    timeOffId: string,
    decision: 'approved' | 'declined',
  ): Promise<void> {
    const result = await decideTimeOffAction({ timeOffId, decision });
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      {!canEdit ? <Alert variant="info">{READONLY_NOTICE}</Alert> : null}

      {message ? (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-md border p-3 text-sm ${
            message.kind === 'error'
              ? 'border-border-danger bg-danger-subtle text-text-primary'
              : 'border-success-border bg-success-subtle text-text-primary'
          }`}
        >
          {message.text}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <div className="w-56">
          <Field id="av-staff" label="Staff member">
            <Select
              value={staffProfileId}
              onChange={(event) =>
                router.push(`/app/availability?staff=${event.target.value}`, {
                  scroll: false,
                })
              }
            >
              {staff.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {locations.length > 1 ? (
          <div className="w-56">
            <Field id="av-location" label="Location">
              <Select
                value={locationId}
                onChange={(event) => changeLocation(event.target.value)}
              >
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : locations.length === 1 ? (
          <p className="text-sm text-text-secondary">
            Location: {locations[0]?.name}
          </p>
        ) : (
          <p className="text-sm text-text-secondary">
            No locations yet — add one in Settings first.
          </p>
        )}
        {canEdit ? (
          <div className="ml-auto flex items-center gap-2">
            {dirty ? (
              <span className="text-sm text-text-secondary">
                Unsaved changes
              </span>
            ) : null}
            {dirty ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setWeek(weekFor(locationId))}
              >
                Discard
              </Button>
            ) : null}
            <Button
              type="button"
              loading={saving}
              disabled={!dirty || !locationId}
              onClick={saveFlow}
            >
              Save
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col">
        {WEEK_ROWS.map((row) => {
          const ranges = week[row.weekday] ?? [];
          return (
            <div
              key={row.weekday}
              className="flex items-start gap-4 border-b border-border-subtle py-2"
            >
              <p className="w-12 shrink-0 pt-1 text-sm font-medium text-text-primary">
                {row.label}
              </p>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {ranges.length === 0 ? (
                  <span className="text-sm text-text-secondary">Closed</span>
                ) : canEdit ? (
                  ranges.map((range, index) => (
                    <span key={index} className="flex items-center gap-1">
                      <span className="w-28">
                        <Input
                          type="time"
                          aria-label={`${row.label} block ${index + 1} start`}
                          value={range.start}
                          onChange={(event) =>
                            updateRange(
                              row.weekday,
                              index,
                              'start',
                              event.target.value,
                            )
                          }
                        />
                      </span>
                      <span aria-hidden="true" className="text-text-secondary">
                        –
                      </span>
                      <span className="w-28">
                        <Input
                          type="time"
                          aria-label={`${row.label} block ${index + 1} end`}
                          value={range.end}
                          onChange={(event) =>
                            updateRange(
                              row.weekday,
                              index,
                              'end',
                              event.target.value,
                            )
                          }
                        />
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${row.label} block ${index + 1}`}
                        onClick={() => removeBlock(row.weekday, index)}
                      >
                        Remove
                      </Button>
                    </span>
                  ))
                ) : (
                  ranges.map((range, index) => (
                    <span key={index} className="text-sm text-text-primary">
                      {range.start}–{range.end}
                    </span>
                  ))
                )}
                {canEdit ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={`Add ${row.label} block`}
                    onClick={() => addBlock(row.weekday)}
                  >
                    Add
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-sm text-text-secondary">
        {totalMinutes === 0
          ? 'Add your hours'
          : `This gives ${slotsPerWeek} slots a week for a 45-minute service.`}
      </p>

      <section aria-label="Upcoming changes" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-text-primary">
          Upcoming changes
        </h2>
        {overrides.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No upcoming date overrides.
          </p>
        ) : (
          <ul className="flex flex-col">
            {overrides.map((override) => (
              <li
                key={override.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle py-2"
              >
                <span className="text-sm text-text-primary">
                  {override.onDate} —{' '}
                  {override.kind === 'closed'
                    ? 'closed'
                    : `different hours (${blocksText(override.blocks)})`}
                </span>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onDeleteOverride(override.id)}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canEdit ? (
          <form
            onSubmit={onOverrideSubmit}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="w-44">
              <Field id="ov-date" label="Add a date override" required>
                <Input
                  type="date"
                  required
                  value={overrideDate}
                  onChange={(event) => setOverrideDate(event.target.value)}
                />
              </Field>
            </div>
            <div className="w-44">
              <Field id="ov-kind" label="Kind">
                <Select
                  value={overrideKind}
                  onChange={(event) =>
                    setOverrideKind(event.target.value as 'closed' | 'custom')
                  }
                >
                  <option value="closed">Closed</option>
                  <option value="custom">Different hours</option>
                </Select>
              </Field>
            </div>
            {overrideKind === 'custom' ? (
              <>
                <div className="w-36">
                  <Field id="ov-start" label="From">
                    <Input
                      type="time"
                      value={overrideStart}
                      onChange={(event) => setOverrideStart(event.target.value)}
                    />
                  </Field>
                </div>
                <div className="w-36">
                  <Field id="ov-end" label="To">
                    <Input
                      type="time"
                      value={overrideEnd}
                      onChange={(event) => setOverrideEnd(event.target.value)}
                    />
                  </Field>
                </div>
              </>
            ) : null}
            <Button type="submit">Add override</Button>
          </form>
        ) : null}
      </section>

      <section aria-label="Time off" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-text-primary">Time off</h2>
        {ownStaffProfileId ? (
          <form
            onSubmit={onTimeOffSubmit}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="w-52">
              <Field id="to-start" label="From" required>
                <Input
                  type="datetime-local"
                  required
                  value={timeOffStart}
                  onChange={(event) => setTimeOffStart(event.target.value)}
                />
              </Field>
            </div>
            <div className="w-52">
              <Field id="to-end" label="To" required>
                <Input
                  type="datetime-local"
                  required
                  value={timeOffEnd}
                  onChange={(event) => setTimeOffEnd(event.target.value)}
                />
              </Field>
            </div>
            <div className="w-52">
              <Field id="to-reason" label="Reason (optional)">
                <Input
                  value={timeOffReason}
                  onChange={(event) => setTimeOffReason(event.target.value)}
                />
              </Field>
            </div>
            <Button type="submit">Request time off</Button>
          </form>
        ) : (
          <p className="text-sm text-text-secondary">
            You have no staff profile, so there is no one to request time off
            for.
          </p>
        )}

        {timeOff.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No upcoming time off for this staff member.
          </p>
        ) : (
          <ul className="flex flex-col">
            {timeOff.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle py-2"
              >
                <span className="text-sm text-text-primary">
                  {formatInstant(row.startAt)} – {formatInstant(row.endAt)} ·{' '}
                  {row.status}
                  {row.reason ? ` · ${row.reason}` : ''}
                </span>
                {row.status === 'requested' && canApprove ? (
                  <span className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => onDecide(row.id, 'approved')}
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onDecide(row.id, 'declined')}
                    >
                      Decline
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent
          size="sm"
          hideClose
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            keepRef.current?.focus();
          }}
        >
          <DialogHeader
            title="Appointments outside these hours"
            description={
              preview
                ? `${preview.affectedCount} future appointment${preview.affectedCount === 1 ? '' : 's'} fall outside these hours.`
                : ''
            }
          />
          {preview && preview.first.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {preview.first.map((item) => (
                <li
                  key={item.appointmentId}
                  className="text-sm text-text-secondary"
                >
                  {formatInstant(item.startAt)}
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <Button
              ref={keepRef}
              type="button"
              variant="secondary"
              onClick={() => setPreviewOpen(false)}
            >
              Keep current hours
            </Button>
            <Button
              type="button"
              loading={saving}
              onClick={async () => {
                setPreviewOpen(false);
                await persist();
              }}
            >
              Save anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
