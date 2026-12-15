import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import {
  ConflictError,
  InvalidReferenceError,
  NotFoundError,
} from '../tenancy/errors';
import { instantToZonedParts, materialiseWindow } from './time';

// Availability editor writes (Phase 5): week-rule replacement, date
// overrides, time-off request/decision, and the "what breaks if I save
// these hours" preview. Handlers own authorisation (own-or-all);
// these functions own shape validation + tenant-pinned SQL inside the
// caller's transaction. Validation failures throw
// InvalidReferenceError so runAction renders them exactly like schema
// failures (validation_failed); the rules exclusion constraint remains
// the backstop for overlapping ranges across locations (handlers map
// its 23P01 to conflict).

export interface TimeRange {
  // 'HH:mm' wall-clock in the location zone.
  start: string;
  end: string;
}

export interface SaveWeekRulesInput {
  staffProfileId: string;
  locationId: string;
  // 0 = Sunday .. 6 = Saturday (Postgres dow).
  weekday: number;
  ranges: readonly TimeRange[];
}

export interface UpsertOverrideInput {
  staffProfileId: string;
  locationId: string | null;
  // 'YYYY-MM-DD' plain date.
  onDate: string;
  kind: 'closed' | 'custom';
  blocks: readonly TimeRange[];
}

export interface RequestTimeOffInput {
  staffProfileId: string;
  startAt: string;
  endAt: string;
  reason?: string | null;
}

export interface DecideTimeOffInput {
  timeOffId: string;
  decision: 'approved' | 'declined';
}

export interface CountOutsideHoursInput {
  staffProfileId: string;
  locationId: string;
  // Proposed wall-clock ranges keyed by weekday (0-6).
  proposed: Readonly<Record<number, readonly TimeRange[]>>;
}

export interface OutsideHoursAppointment {
  appointmentId: string;
  startAt: string;
}

export interface OutsideHoursResult {
  affectedCount: number;
  first: OutsideHoursAppointment[];
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Preview window: live appointments starting within the next 120 days.
const PREVIEW_WINDOW_DAYS = 120;
const PREVIEW_FIRST_LIMIT = 5;

// Format + start<end + sorted non-overlap (adjacent ranges allowed).
// Unsorted input is rejected, not silently reordered: the editor sends
// ranges in display order and a reorder would hide a client bug.
function validateRanges(
  ranges: readonly TimeRange[],
  field = 'ranges',
): TimeRange[] {
  const checked: TimeRange[] = [];
  let previousEnd: string | null = null;
  for (const range of ranges) {
    if (!TIME_RE.test(range.start) || !TIME_RE.test(range.end)) {
      throw new InvalidReferenceError({
        [field]: 'Enter times as HH:mm',
      });
    }
    if (range.end <= range.start) {
      throw new InvalidReferenceError({
        [field]: 'Each range must end after it starts',
      });
    }
    if (previousEnd !== null && range.start < previousEnd) {
      throw new InvalidReferenceError({
        [field]: 'Ranges must be in order and must not overlap',
      });
    }
    previousEnd = range.end;
    checked.push({ start: range.start, end: range.end });
  }
  return checked;
}

function validateWeekday(weekday: number): void {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw new InvalidReferenceError({
      weekday: 'Choose a day of the week',
    });
  }
}

function validatePlainDate(value: string): void {
  if (!DATE_RE.test(value)) {
    throw new InvalidReferenceError({
      onDate: 'Enter a date as YYYY-MM-DD',
    });
  }
  try {
    Temporal.PlainDate.from(value);
  } catch {
    throw new InvalidReferenceError({
      onDate: 'Enter a valid date',
    });
  }
}

function parseInstant(value: string, field: string): Temporal.Instant {
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new InvalidReferenceError({
      [field]: 'Enter a valid date and time',
    });
  }
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

// Replace one staff member's week rules at one location for one
// weekday: delete the existing set, insert the validated new set.
// The caller's transaction makes delete+insert atomic.
export async function saveWeekRules(
  ctx: TenantContext,
  input: SaveWeekRulesInput,
): Promise<{ saved: number }> {
  validateWeekday(input.weekday);
  const ranges = validateRanges(input.ranges);

  await ctx.db.execute(sql`
    delete from public.availability_rules
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${input.staffProfileId}
       and location_id = ${input.locationId}
       and weekday = ${input.weekday}
  `);
  for (const range of ranges) {
    await ctx.db.execute(sql`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ctx.tenantId}, ${input.staffProfileId}, ${input.locationId},
              ${input.weekday}, ${range.start}::time, ${range.end}::time)
    `);
  }
  return { saved: ranges.length };
}

// One override per staff member per date (unique index on
// staff_profile_id + on_date): upsert replaces kind/blocks/location.
export async function upsertOverride(
  ctx: TenantContext,
  input: UpsertOverrideInput,
): Promise<{ overrideId: string }> {
  validatePlainDate(input.onDate);
  let blocks: TimeRange[] = [];
  if (input.kind === 'closed') {
    if (input.blocks.length > 0) {
      throw new InvalidReferenceError({
        blocks: 'A closed day has no time blocks',
      });
    }
  } else {
    blocks = validateRanges(input.blocks, 'blocks');
    if (blocks.length === 0) {
      throw new InvalidReferenceError({
        blocks: 'A custom day needs at least one time block',
      });
    }
  }

  const rows = (await ctx.db.execute(sql`
    insert into public.availability_overrides
      (tenant_id, staff_profile_id, location_id, on_date, kind, blocks)
    values (${ctx.tenantId}, ${input.staffProfileId}, ${input.locationId},
            ${input.onDate}::date, ${input.kind}::public.override_kind,
            ${JSON.stringify(blocks)}::jsonb)
    on conflict (staff_profile_id, on_date) do update
       set location_id = excluded.location_id,
           kind = excluded.kind,
           blocks = excluded.blocks
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const row = rows[0];
  if (!row) {
    throw new Error('upsertOverride: insert returned no row');
  }
  return { overrideId: row.id };
}

export async function deleteOverride(
  ctx: TenantContext,
  input: { overrideId: string },
): Promise<{ overrideId: string }> {
  const rows = (await ctx.db.execute(sql`
    delete from public.availability_overrides
     where id = ${input.overrideId} and tenant_id = ${ctx.tenantId}
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new NotFoundError('That day off was not found in this workspace.');
  }
  return { overrideId: input.overrideId };
}

// Self-requested leave: lands as 'requested' (DB default) with the
// requesting member recorded. Approval is decideTimeOff's job.
export async function requestTimeOff(
  ctx: TenantContext,
  input: RequestTimeOffInput,
): Promise<{ timeOffId: string; status: 'requested' }> {
  const start = parseInstant(input.startAt, 'startAt');
  const end = parseInstant(input.endAt, 'endAt');
  if (end.epochNanoseconds <= start.epochNanoseconds) {
    throw new InvalidReferenceError({
      endAt: 'End must be after the start',
    });
  }

  const rows = (await ctx.db.execute(sql`
    insert into public.time_off
      (tenant_id, staff_profile_id, start_at, end_at, reason, requested_by)
    values (${ctx.tenantId}, ${input.staffProfileId},
            ${input.startAt}::timestamptz, ${input.endAt}::timestamptz,
            ${input.reason ?? null}, ${ctx.memberId})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const row = rows[0];
  if (!row) {
    throw new Error('requestTimeOff: insert returned no row');
  }
  return { timeOffId: row.id, status: 'requested' };
}

// Manager decision on a still-requested row only: re-deciding a decided
// request is a conflict, a missing row is not-found. decided_at is the
// DB clock (now()), never a client value.
export async function decideTimeOff(
  ctx: TenantContext,
  input: DecideTimeOffInput,
): Promise<{ timeOffId: string; status: 'approved' | 'declined' }> {
  const rows = (await ctx.db.execute(sql`
    select status::text as status
      from public.time_off
     where id = ${input.timeOffId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ status: string }>;
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('That time off request was not found in this workspace.');
  }
  if (row.status !== 'requested') {
    throw new ConflictError('This time off request has already been decided.');
  }

  const updated = (await ctx.db.execute(sql`
    update public.time_off
       set status = ${input.decision}::public.time_off_status,
           decided_by = ${ctx.memberId},
           decided_at = now()
     where id = ${input.timeOffId} and tenant_id = ${ctx.tenantId}
       and status = 'requested'
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!updated[0]) {
    // Lost a concurrent decision race between the read and the update.
    throw new ConflictError('This time off request has already been decided.');
  }
  return { timeOffId: input.timeOffId, status: input.decision };
}

interface LiveAppointmentRow {
  id: string;
  start_at: string;
  occupied_start_at: string;
  occupied_end_at: string;
  timezone: string;
}

// Count live future appointments whose OCCUPIED interval would fall
// outside the proposed hours. Proposed ranges are wall-clock in each
// appointment's own zone (the zone the booking was made in): each
// appointment's local date (from its occupied start) picks the weekday
// ranges, materialised with the M2 core, and the appointment is inside
// only when one window wholly contains [occupied_start, occupied_end).
// One query fetches the appointments; all containment math is TS.
export async function countAppointmentsOutsideHours(
  ctx: TenantContext,
  input: CountOutsideHoursInput,
): Promise<OutsideHoursResult> {
  const proposedByWeekday = new Map<number, TimeRange[]>();
  for (const [key, ranges] of Object.entries(input.proposed)) {
    const weekday = Number(key);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw new InvalidReferenceError({
        proposedByWeekday: 'Choose valid weekdays',
      });
    }
    proposedByWeekday.set(
      weekday,
      validateRanges(ranges, 'proposedByWeekday'),
    );
  }

  const rows = (await ctx.db.execute(sql`
    select id::text as id,
           ${iso('start_at', 'start_at')},
           ${iso('occupied_start_at', 'occupied_start_at')},
           ${iso('occupied_end_at', 'occupied_end_at')},
           timezone
      from public.appointments
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${input.staffProfileId}
       and status in ('pending', 'confirmed', 'in_progress')
       and start_at >= now()
       and start_at < now() + (${PREVIEW_WINDOW_DAYS} * interval '1 day')
       and (location_id is null or location_id = ${input.locationId})
     order by start_at asc
  `)) as unknown as LiveAppointmentRow[];

  const affected: OutsideHoursAppointment[] = [];
  for (const row of rows) {
    const parts = instantToZonedParts(row.occupied_start_at, row.timezone);
    const ranges = proposedByWeekday.get(parts.weekday) ?? [];
    const occupiedStartNs = Temporal.Instant.from(
      row.occupied_start_at,
    ).epochNanoseconds;
    const occupiedEndNs = Temporal.Instant.from(
      row.occupied_end_at,
    ).epochNanoseconds;
    const inside = ranges.some((range) => {
      const window = materialiseWindow({
        date: parts.date,
        startTime: range.start,
        endTime: range.end,
        timeZone: row.timezone,
      });
      if (!window) {
        return false;
      }
      const windowStartNs = Temporal.Instant.from(
        window.startInstant,
      ).epochNanoseconds;
      const windowEndNs = Temporal.Instant.from(
        window.endInstant,
      ).epochNanoseconds;
      return windowStartNs <= occupiedStartNs && occupiedEndNs <= windowEndNs;
    });
    if (!inside) {
      affected.push({ appointmentId: row.id, startAt: row.start_at });
    }
  }

  return {
    affectedCount: affected.length,
    first: affected.slice(0, PREVIEW_FIRST_LIMIT),
  };
}
