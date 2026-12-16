import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { generateCandidates } from './candidates';
import {
  instantToZonedParts,
  materialiseWindow,
  resolveWallTime,
  weekdayOf,
} from './time';
import type { BusyInterval, Candidate, MaterialisedWindow } from './types';

// DB layer of the scheduling engine (05-scheduling-engine §3, plan
// Rulings 7-11 + 13): ONE SQL statement per call returns raw
// wall-clock rules, busy instants and the DB now(); all wall-clock
// materialisation happens here in TypeScript via the M2 Temporal
// core, so generation and assert share one predicate by construction.

export class SlotUnavailableError extends Error {
  readonly code = 'SLOT_TAKEN' as const;

  constructor(message = 'That time was just taken.') {
    super(message);
    this.name = 'SlotUnavailableError';
  }
}

export interface AvailabilityQuery {
  tenantId: string;
  locationId: string;
  serviceId: string;
  staffIds: string[] | 'any';
  addonIds?: string[];
  // 'YYYY-MM-DD' plain dates in the location zone, inclusive.
  dateFrom: string;
  dateTo: string;
  // Display only; computation always uses the location zone.
  viewerTimeZone?: string;
  // Owning session sees its own hold as free; other sessions as busy.
  sessionKey?: string;
  ignoreLimits?: boolean;
}

export interface DayCandidate {
  // Null only for a collapsed 'any' candidate; concrete otherwise.
  staffProfileId: string | null;
  // 1 for explicit staff and class sessions; free-staff count for 'any'.
  staffCount: number;
  startAt: string;
  endAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  // Class sessions only: the session to book a seat in.
  classSessionId?: string | null;
  // Class sessions only: capacity minus non-cancelled attendees.
  placesLeft?: number | null;
}

export interface AvailableDay {
  date: string;
  candidates: DayCandidate[];
  firstStartAt: string | null;
  lastStartAt: string | null;
}

export interface AssertSlotInput {
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  addonIds?: string[];
  startAt: string;
  sessionKey?: string;
  clientId?: string | null;
  ignoreLimits?: boolean;
}

export interface AssertedSlot {
  staffProfileId: string;
  startAt: string;
  endAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  // Elapsed minutes startAt -> endAt, add-ons included, buffers not.
  durationMinutes: number;
  dstAmbiguous: boolean;
  timezone: string;
}

const CACHE_TTL_SECONDS = 30;
const UNBOUNDED_MAX_ADVANCE_DAYS = 3660;
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const UTC_TEXT_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS"Z"';

interface PayloadService {
  kind: string;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  min_notice_minutes: number | null;
  max_advance_days: number | null;
  max_per_client_per_day: number | null;
  deposit_mode: string;
}

interface PayloadTenant {
  slot_granularity_minutes: number;
  min_notice_minutes: number;
  max_advance_days: number;
  hold_minutes: number;
}

interface PayloadStaff {
  id: string;
  position: number;
  is_bookable: boolean;
  max_daily_appointments: number | null;
  duration_override: number | null;
}

interface PayloadRule {
  staff_profile_id: string;
  location_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
}

interface PayloadOverride {
  staff_profile_id: string;
  location_id: string | null;
  on_date: string;
  kind: string;
  blocks: unknown;
}

interface PayloadRange {
  start_at: string;
  end_at: string;
}

interface PayloadTimeOff extends PayloadRange {
  staff_profile_id: string;
}

interface PayloadSession {
  id: string;
  staff_profile_id: string;
  start_at: string;
  end_at: string;
  capacity: number;
  booked_count: number;
}

interface PayloadDailyCount {
  staff_profile_id: string;
  on_date: string;
  n: number;
}

interface AvailabilityPayload {
  db_now: string;
  service: PayloadService | null;
  tenant: PayloadTenant | null;
  location: { timezone: string; hours: Record<string, unknown> } | null;
  staff: PayloadStaff[];
  required_resource_ids: string[];
  addons: Array<{ id: string; duration_minutes: number }>;
  rules: PayloadRule[];
  overrides: PayloadOverride[];
  time_off: PayloadTimeOff[];
  busy_by_staff: Record<string, PayloadRange[]>;
  resource_busy: Record<string, PayloadRange[]>;
  sessions: PayloadSession[];
  daily_counts: PayloadDailyCount[];
  client_daily_count: number | null;
}

interface FetchParams {
  tenantId: string;
  locationId: string;
  serviceId: string;
  staffIdsText: string | null;
  addonIdsText: string | null;
  dateFrom: string;
  dateTo: string;
  sessionKey: string | null;
  clientId: string | null;
  clientAt: string | null;
}

interface BuildInput {
  locationId: string;
  staffIds: string[] | 'any';
  dateFrom: string;
  dateTo: string;
  ignoreLimits?: boolean;
  nowInstant?: string;
}

interface InternalBuild {
  payload: AvailabilityPayload;
  timezone: string;
  nowInstant: string;
  staffById: Map<string, PayloadStaff>;
  days: AvailableDay[];
  appointmentCandidates: Candidate[];
  classCandidates: DayCandidate[];
  rankByDate: Map<string, string[]>;
}

interface WallRange {
  start: string;
  end: string;
}

function instantNs(instantISO: string): bigint {
  return Temporal.Instant.from(instantISO).epochNanoseconds;
}

function normalizeInstant(instantISO: string): string {
  return Temporal.Instant.from(instantISO).toString();
}

function elapsedMinutesBetween(startISO: string, endISO: string): number {
  return Number((instantNs(endISO) - instantNs(startISO)) / 60_000_000_000n);
}

function toBusy(ranges: readonly PayloadRange[]): BusyInterval[] {
  return ranges.map((range) => ({
    startAt: range.start_at,
    endAt: range.end_at,
  }));
}

function isAmbiguousAt(instantISO: string, timeZone: string): boolean {
  const parts = instantToZonedParts(instantISO, timeZone);
  return resolveWallTime(parts.date, parts.time, timeZone).dstAmbiguous;
}

function plainDatesBetween(dateFrom: string, dateTo: string): string[] {
  const dates: string[] = [];
  let current = Temporal.PlainDate.from(dateFrom);
  const last = Temporal.PlainDate.from(dateTo);
  while (Temporal.PlainDate.compare(current, last) <= 0) {
    dates.push(current.toString());
    current = current.add({ days: 1 });
  }
  return dates;
}

function wallRange(start: unknown, end: unknown): WallRange | null {
  if (typeof start !== 'string' || typeof end !== 'string') {
    return null;
  }
  const range = { start: start.slice(0, 5), end: end.slice(0, 5) };
  return range.end > range.start ? range : null;
}

// Legacy double-encoded hours (JSON string scalars from stringified
// inserts) parse here until an object; new rows arrive as objects.
function normalizeHours(raw: unknown): Record<string, unknown> {
  let value: unknown = raw;
  for (let round = 0; round < 3 && typeof value === 'string'; round += 1) {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function locationWallRanges(
  hours: Record<string, unknown>,
  weekday: number,
): WallRange[] {
  const key = WEEKDAY_KEYS[weekday];
  const raw = key ? hours[key] : undefined;
  if (!Array.isArray(raw)) {
    return [];
  }
  const ranges: WallRange[] = [];
  for (const entry of raw) {
    if (Array.isArray(entry)) {
      const range = wallRange(entry[0], entry[1]);
      if (range) ranges.push(range);
    }
  }
  return ranges;
}

function overrideWallRanges(blocks: unknown): WallRange[] {
  if (!Array.isArray(blocks)) {
    return [];
  }
  const ranges: WallRange[] = [];
  for (const entry of blocks) {
    if (entry && typeof entry === 'object') {
      const record = entry as Record<string, unknown>;
      const range = wallRange(
        record.start ?? record.start_time,
        record.end ?? record.end_time,
      );
      if (range) ranges.push(range);
    }
  }
  return ranges;
}

function intersectWallRanges(
  left: readonly WallRange[],
  right: readonly WallRange[],
): WallRange[] {
  const ranges: WallRange[] = [];
  for (const a of left) {
    for (const b of right) {
      const start = a.start > b.start ? a.start : b.start;
      const end = a.end < b.end ? a.end : b.end;
      if (start < end) {
        ranges.push({ start, end });
      }
    }
  }
  return ranges.sort((x, y) => (x.start < y.start ? -1 : 1));
}

// Subtract instant cuts (approved time off) from materialised windows.
function subtractBusy(
  windows: readonly MaterialisedWindow[],
  cuts: readonly BusyInterval[],
): MaterialisedWindow[] {
  const cutRanges = cuts.map((cut) => ({
    startNs: instantNs(cut.startAt),
    endNs: instantNs(cut.endAt),
  }));
  const result: MaterialisedWindow[] = [];
  for (const window of windows) {
    let segments = [
      {
        startNs: instantNs(window.startInstant),
        endNs: instantNs(window.endInstant),
      },
    ];
    for (const cut of cutRanges) {
      const next: Array<{ startNs: bigint; endNs: bigint }> = [];
      for (const segment of segments) {
        if (cut.endNs <= segment.startNs || cut.startNs >= segment.endNs) {
          next.push(segment);
          continue;
        }
        if (cut.startNs > segment.startNs) {
          next.push({ startNs: segment.startNs, endNs: cut.startNs });
        }
        if (cut.endNs < segment.endNs) {
          next.push({ startNs: cut.endNs, endNs: segment.endNs });
        }
      }
      segments = next;
    }
    for (const segment of segments) {
      result.push({
        startInstant: Temporal.Instant.fromEpochNanoseconds(
          segment.startNs,
        ).toString(),
        endInstant: Temporal.Instant.fromEpochNanoseconds(
          segment.endNs,
        ).toString(),
        dstAmbiguous: window.dstAmbiguous,
      });
    }
  }
  return result;
}

// Union minutes of busy ranges clamped to one local date (Ruling 8).
function busyMinutesOnDate(
  ranges: readonly BusyInterval[],
  date: string,
  timeZone: string,
): number {
  const dayStartNs = instantNs(
    resolveWallTime(date, '00:00', timeZone).instant,
  );
  const nextDate = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
  const dayEndNs = instantNs(
    resolveWallTime(nextDate, '00:00', timeZone).instant,
  );
  const clamped: Array<{ startNs: bigint; endNs: bigint }> = [];
  for (const range of ranges) {
    const startNs =
      instantNs(range.startAt) > dayStartNs
        ? instantNs(range.startAt)
        : dayStartNs;
    const endNs =
      instantNs(range.endAt) < dayEndNs ? instantNs(range.endAt) : dayEndNs;
    if (startNs < endNs) {
      clamped.push({ startNs, endNs });
    }
  }
  clamped.sort((a, b) => (a.startNs < b.startNs ? -1 : 1));
  let total = 0n;
  let mergedStart: bigint | null = null;
  let mergedEnd = 0n;
  for (const range of clamped) {
    if (mergedStart === null) {
      mergedStart = range.startNs;
      mergedEnd = range.endNs;
    } else if (range.startNs <= mergedEnd) {
      if (range.endNs > mergedEnd) mergedEnd = range.endNs;
    } else {
      total += mergedEnd - mergedStart;
      mergedStart = range.startNs;
      mergedEnd = range.endNs;
    }
  }
  if (mergedStart !== null) {
    total += mergedEnd - mergedStart;
  }
  return Number(total) / 60_000_000_000;
}

async function fetchPayload(
  ctx: TenantContext,
  params: FetchParams,
): Promise<AvailabilityPayload | null> {
  const rows = (await ctx.db.execute(sql`
    with params as (
      select ${params.tenantId}::uuid as tenant_id,
             ${params.locationId}::uuid as location_id,
             ${params.serviceId}::uuid as service_id,
             ${params.dateFrom}::date as date_from,
             ${params.dateTo}::date as date_to,
             ${params.staffIdsText}::text as staff_ids_text,
             ${params.addonIdsText}::text as addon_ids_text,
             ${params.sessionKey}::text as session_key,
             ${params.clientId}::uuid as client_id,
             ${params.clientAt}::timestamptz as client_at
    ),
    loc as (
      select l.timezone, l.hours
        from public.locations l
        join params p on l.id = p.location_id and l.tenant_id = p.tenant_id
    ),
    svc as (
      select s.kind, s.duration_minutes, s.buffer_before_minutes,
             s.buffer_after_minutes, s.min_notice_minutes,
             s.max_advance_days, s.max_per_client_per_day, s.deposit_mode
        from public.services s
        join params p on s.id = p.service_id and s.tenant_id = p.tenant_id
       where s.archived_at is null
    ),
    ten as (
      select t.slot_granularity_minutes, t.min_notice_minutes,
             t.max_advance_days, t.hold_minutes
        from public.tenants t
        join params p on t.id = p.tenant_id
    ),
    win as (
      select ((p.date_from::timestamp - interval '2 days') at time zone l.timezone) as starts_at,
             ((p.date_to::timestamp + interval '4 days') at time zone l.timezone) as ends_at,
             l.timezone as tz
        from params p cross join loc l
    ),
    eligible as (
      select sp.id as id, sp.position, sp.is_bookable,
             sp.max_daily_appointments,
             ss.duration_minutes as duration_override
        from public.staff_services ss
        join public.staff_profiles sp
          on sp.id = ss.staff_profile_id and sp.tenant_id = ss.tenant_id
        join params p
          on ss.service_id = p.service_id and ss.tenant_id = p.tenant_id
       where ss.is_available
         and (case
               when p.staff_ids_text is null then true
               when p.staff_ids_text = '' then false
               else sp.id = any (string_to_array(p.staff_ids_text, ',')::uuid[])
              end)
    ),
    required_resources as (
      select sr.resource_id
        from public.service_resources sr
        join params p on sr.service_id = p.service_id
       where sr.requirement = 'required'
    ),
    addon_rows as (
      select a.id, a.duration_minutes
        from public.addons a
        join public.service_addons sa on sa.addon_id = a.id
        join params p
          on sa.service_id = p.service_id and a.tenant_id = p.tenant_id
       where a.archived_at is null
         and p.addon_ids_text is not null and p.addon_ids_text <> ''
         and a.id = any (string_to_array(p.addon_ids_text, ',')::uuid[])
    ),
    rules as (
      select r.staff_profile_id, r.location_id, r.weekday,
             r.start_time::text as start_time, r.end_time::text as end_time
        from public.availability_rules r
        join params p on r.tenant_id = p.tenant_id and r.location_id = p.location_id
        join eligible e on e.id = r.staff_profile_id
    ),
    overrides as (
      select o.staff_profile_id, o.location_id, o.on_date::text as on_date,
             o.kind::text as kind, o.blocks
        from public.availability_overrides o
        join params p on o.tenant_id = p.tenant_id
       where o.on_date between p.date_from and p.date_to
         and exists (select 1 from eligible e where e.id = o.staff_profile_id)
    ),
    time_off_rows as (
      select t.staff_profile_id,
             to_char(t.start_at at time zone 'UTC', ${UTC_TEXT_FORMAT}) as start_at,
             to_char(t.end_at at time zone 'UTC', ${UTC_TEXT_FORMAT}) as end_at
        from public.time_off t
        join params p on t.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = t.staff_profile_id
       where t.status = 'approved'
         and tstzrange(t.start_at, t.end_at, '[)')
             && tstzrange(w.starts_at, w.ends_at, '[)')
    ),
    busy_all as (
      select o.staff_profile_id, lower(o.occupancy) as start_at,
             upper(o.occupancy) as end_at
        from public.occupancy o
        join params p on o.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = o.staff_profile_id
       where o.occupancy && tstzrange(w.starts_at, w.ends_at, '[)')
         and lower(o.occupancy) is not null and upper(o.occupancy) is not null
      union all
      select b.staff_profile_id, b.start_at, b.end_at
        from public.calendar_blocks b
        join params p on b.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = b.staff_profile_id
       where tstzrange(b.start_at, b.end_at, '[)')
             && tstzrange(w.starts_at, w.ends_at, '[)')
      union all
      select h.staff_profile_id, lower(h.occupancy) as start_at,
             upper(h.occupancy) as end_at
        from public.slot_holds h
        join params p on h.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = h.staff_profile_id
       where h.expires_at > now()
         and (p.session_key is null or h.session_key <> p.session_key)
         and h.occupancy && tstzrange(w.starts_at, w.ends_at, '[)')
         and lower(h.occupancy) is not null and upper(h.occupancy) is not null
      union all
      -- Phase 8: imported external busy blocks (non-suppressed) are
      -- one more busy set in this same statement (sched-q-01).
      select eb.staff_profile_id, lower(eb.interval) as start_at,
             upper(eb.interval) as end_at
        from public.external_busy_blocks eb
        join params p on eb.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = eb.staff_profile_id
       where eb.suppression = false
         and eb.interval && tstzrange(w.starts_at, w.ends_at, '[)')
         and lower(eb.interval) is not null and upper(eb.interval) is not null
    ),
    busy_by_staff as (
      select staff_profile_id::text as staff_id,
             jsonb_agg(jsonb_build_object(
               'start_at', to_char(start_at at time zone 'UTC', ${UTC_TEXT_FORMAT}),
               'end_at', to_char(end_at at time zone 'UTC', ${UTC_TEXT_FORMAT})
             ) order by start_at) as ranges
        from busy_all
       group by staff_profile_id
    ),
    resource_busy_all as (
      select ro.resource_id, lower(ro.occupancy) as start_at,
             upper(ro.occupancy) as end_at
        from public.resource_occupancy ro
        join params p on ro.tenant_id = p.tenant_id
        join win w on true
        join required_resources rr on rr.resource_id = ro.resource_id
       where ro.occupancy && tstzrange(w.starts_at, w.ends_at, '[)')
         and lower(ro.occupancy) is not null and upper(ro.occupancy) is not null
    ),
    resource_busy as (
      select resource_id::text as resource_id,
             jsonb_agg(jsonb_build_object(
               'start_at', to_char(start_at at time zone 'UTC', ${UTC_TEXT_FORMAT}),
               'end_at', to_char(end_at at time zone 'UTC', ${UTC_TEXT_FORMAT})
             ) order by start_at) as ranges
        from resource_busy_all
       group by resource_id
    ),
    sessions as (
      select cs.id, cs.staff_profile_id, cs.start_at, cs.end_at, cs.capacity,
             (select count(*)::int from public.class_attendees ca
               where ca.class_session_id = cs.id
                 and ca.status <> 'cancelled') as booked_count
        from public.class_sessions cs
        join params p on cs.tenant_id = p.tenant_id
        join win w on true
       where cs.service_id = p.service_id and cs.location_id = p.location_id
         and cs.status in ('pending', 'confirmed', 'in_progress')
         and tstzrange(cs.start_at, cs.end_at, '[)')
             && tstzrange(w.starts_at, w.ends_at, '[)')
    ),
    daily_counts as (
      select o.staff_profile_id,
             ((lower(o.occupancy) at time zone w.tz)::date)::text as on_date,
             count(*)::int as n
        from public.occupancy o
        join params p on o.tenant_id = p.tenant_id
        join win w on true
        join eligible e on e.id = o.staff_profile_id
       where o.occupancy && tstzrange(w.starts_at, w.ends_at, '[)')
         and (o.class_session_id is not null
              or not exists (
                select 1 from public.appointments a
                 where a.id = o.appointment_id
                   and a.class_session_id is not null))
       group by o.staff_profile_id, ((lower(o.occupancy) at time zone w.tz)::date)
    )
    select jsonb_build_object(
      'db_now', to_char(now() at time zone 'UTC', ${UTC_TEXT_FORMAT}),
      'service', (select jsonb_build_object(
        'kind', s.kind::text, 'duration_minutes', s.duration_minutes,
        'buffer_before_minutes', s.buffer_before_minutes,
        'buffer_after_minutes', s.buffer_after_minutes,
        'min_notice_minutes', s.min_notice_minutes,
        'max_advance_days', s.max_advance_days,
        'max_per_client_per_day', s.max_per_client_per_day,
        'deposit_mode', s.deposit_mode::text) from svc s),
      'tenant', (select jsonb_build_object(
        'slot_granularity_minutes', t.slot_granularity_minutes,
        'min_notice_minutes', t.min_notice_minutes,
        'max_advance_days', t.max_advance_days,
        'hold_minutes', t.hold_minutes) from ten t),
      'location', (select jsonb_build_object(
        'timezone', l.timezone, 'hours', l.hours) from loc l),
      'staff', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id::text, 'position', e.position,
        'is_bookable', e.is_bookable,
        'max_daily_appointments', e.max_daily_appointments,
        'duration_override', e.duration_override)
        order by e.position, e.id), '[]'::jsonb) from eligible e),
      'required_resource_ids', (select coalesce(jsonb_agg(
        rr.resource_id::text order by rr.resource_id::text), '[]'::jsonb)
        from required_resources rr),
      'addons', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id::text, 'duration_minutes', a.duration_minutes)
        order by a.id::text), '[]'::jsonb) from addon_rows a),
      'rules', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', r.staff_profile_id::text,
        'location_id', r.location_id::text, 'weekday', r.weekday,
        'start_time', r.start_time, 'end_time', r.end_time)
        order by r.staff_profile_id, r.weekday, r.start_time), '[]'::jsonb)
        from rules r),
      'overrides', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', o.staff_profile_id::text,
        'location_id', o.location_id::text, 'on_date', o.on_date,
        'kind', o.kind, 'blocks', o.blocks)
        order by o.staff_profile_id, o.on_date), '[]'::jsonb)
        from overrides o),
      'time_off', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', t.staff_profile_id::text,
        'start_at', t.start_at, 'end_at', t.end_at)
        order by t.staff_profile_id, t.start_at), '[]'::jsonb)
        from time_off_rows t),
      'busy_by_staff', (select coalesce(jsonb_object_agg(
        b.staff_id, b.ranges), '{}'::jsonb) from busy_by_staff b),
      'resource_busy', (select coalesce(jsonb_object_agg(
        b.resource_id, b.ranges), '{}'::jsonb) from resource_busy b),
      'sessions', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id::text, 'staff_profile_id', s.staff_profile_id::text,
        'start_at', to_char(s.start_at at time zone 'UTC', ${UTC_TEXT_FORMAT}),
        'end_at', to_char(s.end_at at time zone 'UTC', ${UTC_TEXT_FORMAT}),
        'capacity', s.capacity, 'booked_count', s.booked_count)
        order by s.start_at), '[]'::jsonb) from sessions s),
      'daily_counts', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', d.staff_profile_id::text,
        'on_date', d.on_date, 'n', d.n)
        order by d.staff_profile_id, d.on_date), '[]'::jsonb)
        from daily_counts d),
      'client_daily_count', (select case
        when p.client_id is null or p.client_at is null then null
        else (select count(*)::int from public.appointments a
               cross join win w
              where a.tenant_id = p.tenant_id and a.client_id = p.client_id
                and a.status in ('pending', 'confirmed', 'in_progress')
                and ((a.start_at at time zone w.tz)::date)
                    = ((p.client_at at time zone w.tz)::date))
        end from params p)
    )::text as payload
    from params p
  `)) as unknown as Array<{ payload: string }>;
  const text = rows[0]?.payload;
  if (!text) {
    return null;
  }
  return JSON.parse(text) as AvailabilityPayload;
}

function buildInternal(
  payload: AvailabilityPayload,
  input: BuildInput,
): InternalBuild | null {
  if (!payload.service || !payload.location || !payload.tenant) {
    return null;
  }
  const service = payload.service;
  const tenant = payload.tenant;
  const timeZone = payload.location.timezone;
  const nowInstant = normalizeInstant(input.nowInstant ?? payload.db_now);
  const eligibleStaff = payload.staff.filter(
    (staff) =>
      staff.is_bookable &&
      (input.staffIds === 'any' || input.staffIds.includes(staff.id)),
  );
  const staffById = new Map(eligibleStaff.map((staff) => [staff.id, staff]));
  const addonMinutes = payload.addons.reduce(
    (sum, addon) => sum + addon.duration_minutes,
    0,
  );
  const minNoticeMinutes = input.ignoreLimits
    ? 0
    : (service.min_notice_minutes ?? tenant.min_notice_minutes);
  const maxAdvanceDays = input.ignoreLimits
    ? UNBOUNDED_MAX_ADVANCE_DAYS
    : (service.max_advance_days ?? tenant.max_advance_days);
  const earliestStartNs = Temporal.Instant.from(nowInstant).add({
    minutes: minNoticeMinutes,
  }).epochNanoseconds;
  const maxLocalDate = Temporal.PlainDate.from(
    instantToZonedParts(nowInstant, timeZone).date,
  )
    .add({ days: maxAdvanceDays })
    .toString();

  const busyByStaff = new Map<string, BusyInterval[]>();
  for (const staff of eligibleStaff) {
    busyByStaff.set(staff.id, toBusy(payload.busy_by_staff[staff.id] ?? []));
  }
  const requiredResourceBusy: BusyInterval[] = [];
  for (const resourceId of payload.required_resource_ids) {
    requiredResourceBusy.push(
      ...toBusy(payload.resource_busy[resourceId] ?? []),
    );
  }

  const rulesByStaffWeekday = new Map<string, WallRange[]>();
  for (const rule of payload.rules) {
    const range = wallRange(rule.start_time, rule.end_time);
    if (!range) continue;
    const key = `${rule.staff_profile_id}|${rule.weekday}`;
    const list = rulesByStaffWeekday.get(key) ?? [];
    list.push(range);
    rulesByStaffWeekday.set(key, list);
  }
  const overrideByStaffDate = new Map<string, PayloadOverride>();
  for (const override of payload.overrides) {
    overrideByStaffDate.set(
      `${override.staff_profile_id}|${override.on_date}`,
      override,
    );
  }
  const timeOffByStaff = new Map<string, BusyInterval[]>();
  for (const row of payload.time_off) {
    const list = timeOffByStaff.get(row.staff_profile_id) ?? [];
    list.push({ startAt: row.start_at, endAt: row.end_at });
    timeOffByStaff.set(row.staff_profile_id, list);
  }
  const dailyCountByStaffDate = new Map<string, number>();
  for (const row of payload.daily_counts) {
    dailyCountByStaffDate.set(`${row.staff_profile_id}|${row.on_date}`, row.n);
  }

  const rankByDate = new Map<string, string[]>();
  const appointmentCandidates: Candidate[] = [];
  const classCandidates: DayCandidate[] = [];
  const days: AvailableDay[] = [];
  const isClass = service.kind === 'class';

  for (const date of plainDatesBetween(input.dateFrom, input.dateTo)) {
    const weekday = weekdayOf(date);
    // Least-loaded order for this date: busy minutes asc, then
    // staff position, then id (Ruling 8) — shared by 'any'
    // collapsing and resolveStaffForSlot.
    const busyMinutes = new Map(
      eligibleStaff.map((staff) => [
        staff.id,
        busyMinutesOnDate(busyByStaff.get(staff.id) ?? [], date, timeZone),
      ]),
    );
    const ranked = [...eligibleStaff].sort((a, b) => {
      const minutesA = busyMinutes.get(a.id) ?? 0;
      const minutesB = busyMinutes.get(b.id) ?? 0;
      if (minutesA !== minutesB) return minutesA - minutesB;
      if (a.position !== b.position) return a.position - b.position;
      return a.id < b.id ? -1 : 1;
    });
    rankByDate.set(
      date,
      ranked.map((staff) => staff.id),
    );
    const rankIndex = new Map(ranked.map((staff, index) => [staff.id, index]));

    let dayCandidates: DayCandidate[] = [];
    if (isClass) {
      const sessions = payload.sessions
        .filter((session) => staffById.has(session.staff_profile_id))
        .filter(
          (session) =>
            instantToZonedParts(session.start_at, timeZone).date === date,
        )
        .filter(
          (session) =>
            session.capacity - session.booked_count > 0 &&
            instantNs(session.start_at) >= earliestStartNs &&
            date <= maxLocalDate,
        )
        .sort((a, b) => (a.start_at < b.start_at ? -1 : 1));
      dayCandidates = sessions.map((session) => ({
        staffProfileId: session.staff_profile_id,
        staffCount: 1,
        startAt: session.start_at,
        endAt: session.end_at,
        occupiedStartAt: session.start_at,
        occupiedEndAt: session.end_at,
        classSessionId: session.id,
        placesLeft: session.capacity - session.booked_count,
      }));
      classCandidates.push(...dayCandidates);
    } else {
      const perStaff: Candidate[] = [];
      for (const staff of eligibleStaff) {
        const override = overrideByStaffDate.get(`${staff.id}|${date}`);
        const overrideApplies =
          override &&
          (override.location_id === null ||
            override.location_id === input.locationId);
        let closedAllDay = false;
        let baseRanges: WallRange[];
        if (overrideApplies && override && override.kind === 'closed') {
          closedAllDay = true;
          baseRanges = [];
        } else if (overrideApplies && override) {
          baseRanges = overrideWallRanges(override.blocks);
        } else {
          baseRanges = rulesByStaffWeekday.get(`${staff.id}|${weekday}`) ?? [];
        }
        const intersected = intersectWallRanges(
          locationWallRanges(normalizeHours(payload.location.hours), weekday),
          baseRanges,
        );
        const materialised: MaterialisedWindow[] = [];
        for (const range of intersected) {
          const window = materialiseWindow({
            date,
            startTime: range.start,
            endTime: range.end,
            timeZone,
          });
          if (window) materialised.push(window);
        }
        const windows = subtractBusy(
          materialised,
          timeOffByStaff.get(staff.id) ?? [],
        );
        const generated = generateCandidates({
          windows,
          busyByStaff,
          requiredResourceBusy,
          staffProfileId: staff.id,
          durationMinutes: staff.duration_override ?? service.duration_minutes,
          addonDurationMinutes: addonMinutes,
          bufferBeforeMinutes: service.buffer_before_minutes,
          bufferAfterMinutes: service.buffer_after_minutes,
          granularityMinutes: tenant.slot_granularity_minutes,
          nowInstant,
          minNoticeMinutes,
          maxAdvanceDays,
          timeZone,
          dailyCount: dailyCountByStaffDate.get(`${staff.id}|${date}`) ?? 0,
          maxDailyAppointments: staff.max_daily_appointments,
          closedAllDay: closedAllDay ? true : undefined,
        });
        perStaff.push(...generated);
      }
      appointmentCandidates.push(...perStaff);
      if (input.staffIds === 'any') {
        // Collapse duplicate starts: occupied/endAt come from the
        // least-loaded staff free at that start (durations may
        // differ per staff; display only needs the start).
        const byStart = new Map<string, Candidate[]>();
        for (const candidate of perStaff) {
          const group = byStart.get(candidate.startAt) ?? [];
          group.push(candidate);
          byStart.set(candidate.startAt, group);
        }
        dayCandidates = [...byStart.entries()].map(([startAt, group]) => {
          let best = group[group.length - 1] as Candidate;
          for (const candidate of group) {
            const rank = rankIndex.get(candidate.staffProfileId) ?? 0;
            const bestRank = rankIndex.get(best.staffProfileId) ?? 0;
            if (rank < bestRank) best = candidate;
          }
          return {
            staffProfileId: null,
            staffCount: new Set(group.map((c) => c.staffProfileId)).size,
            startAt,
            endAt: best.endAt,
            occupiedStartAt: best.occupiedStartAt,
            occupiedEndAt: best.occupiedEndAt,
            classSessionId: null,
            placesLeft: null,
          };
        });
      } else {
        dayCandidates = perStaff.map((candidate) => ({
          staffProfileId: candidate.staffProfileId,
          staffCount: 1,
          startAt: candidate.startAt,
          endAt: candidate.endAt,
          occupiedStartAt: candidate.occupiedStartAt,
          occupiedEndAt: candidate.occupiedEndAt,
          classSessionId: null,
          placesLeft: null,
        }));
      }
      dayCandidates.sort((a, b) => {
        if (a.startAt !== b.startAt) return a.startAt < b.startAt ? -1 : 1;
        const posA = staffById.get(a.staffProfileId ?? '')?.position ?? 0;
        const posB = staffById.get(b.staffProfileId ?? '')?.position ?? 0;
        if (posA !== posB) return posA - posB;
        return (a.staffProfileId ?? '') < (b.staffProfileId ?? '') ? -1 : 1;
      });
    }

    if (dayCandidates.length === 0) {
      continue;
    }
    let firstStartAt = dayCandidates[0]?.startAt ?? null;
    let lastStartAt = firstStartAt;
    for (const candidate of dayCandidates) {
      if (firstStartAt === null || candidate.startAt < firstStartAt) {
        firstStartAt = candidate.startAt;
      }
      if (lastStartAt === null || candidate.startAt > lastStartAt) {
        lastStartAt = candidate.startAt;
      }
    }
    days.push({ date, candidates: dayCandidates, firstStartAt, lastStartAt });
  }

  return {
    payload,
    timezone: timeZone,
    nowInstant,
    staffById,
    days,
    appointmentCandidates,
    classCandidates,
    rankByDate,
  };
}

// ---------------------------------------------------------------------------
// Cache (Ruling 13): 30s in-process. sessionKey and nowInstant-override
// calls bypass read AND write (holds / test clocks must never poison
// the shared entry). Key follows the ruling plus addon ids and the
// ignoreLimits flag, which also change the result.
const availabilityCache = new Map<
  string,
  { value: AvailableDay[]; expiresAt: string }
>();

export function bustAvailabilityCache(tenantId?: string): void {
  if (tenantId === undefined) {
    availabilityCache.clear();
    return;
  }
  const prefix = `avail:${tenantId}:`;
  for (const key of [...availabilityCache.keys()]) {
    if (key.startsWith(prefix)) {
      availabilityCache.delete(key);
    }
  }
}

function cloneDays(days: AvailableDay[]): AvailableDay[] {
  return JSON.parse(JSON.stringify(days)) as AvailableDay[];
}

function staffIdsText(staffIds: string[] | 'any'): string | null {
  if (staffIds === 'any') {
    return null;
  }
  // Empty list matches nobody (SQL case); public callers also
  // short-circuit it before fetching.
  return staffIds.join(',');
}

function addonIdsText(addonIds: string[] | undefined): string | null {
  return addonIds && addonIds.length > 0 ? addonIds.join(',') : null;
}

export async function getAvailability(
  ctx: TenantContext,
  input: AvailabilityQuery,
  opts?: { useCache?: boolean; nowInstant?: string },
): Promise<AvailableDay[]> {
  if (input.tenantId !== ctx.tenantId) {
    return [];
  }
  if (input.staffIds !== 'any' && input.staffIds.length === 0) {
    return [];
  }
  const canUseCache =
    opts?.useCache !== false && !input.sessionKey && !opts?.nowInstant;
  const staffKey =
    input.staffIds === 'any' ? 'any' : [...input.staffIds].sort().join(',');
  const cacheKey = [
    `avail:${input.tenantId}:${input.serviceId}:${staffKey}:${input.dateFrom}:${input.dateTo}:${input.locationId}`,
    `a=${[...(input.addonIds ?? [])].sort().join(',')}`,
    `il=${input.ignoreLimits ? '1' : '0'}`,
  ].join(':');
  if (canUseCache) {
    const hit = availabilityCache.get(cacheKey);
    if (hit) {
      if (
        instantNs(hit.expiresAt) > instantNs(Temporal.Now.instant().toString())
      ) {
        return cloneDays(hit.value);
      }
      availabilityCache.delete(cacheKey);
    }
  }

  const payload = await fetchPayload(ctx, {
    tenantId: ctx.tenantId,
    locationId: input.locationId,
    serviceId: input.serviceId,
    staffIdsText: staffIdsText(input.staffIds),
    addonIdsText: addonIdsText(input.addonIds),
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    sessionKey: input.sessionKey ?? null,
    clientId: null,
    clientAt: null,
  });
  if (!payload) {
    return [];
  }
  const built = buildInternal(payload, {
    locationId: input.locationId,
    staffIds: input.staffIds,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    ignoreLimits: input.ignoreLimits,
    nowInstant: opts?.nowInstant,
  });
  const days = built?.days ?? [];
  if (canUseCache) {
    availabilityCache.set(cacheKey, {
      value: cloneDays(days),
      expiresAt: Temporal.Now.instant()
        .add({ seconds: CACHE_TTL_SECONDS })
        .toString(),
    });
  }
  return days;
}

// Fetch a ±2-day UTC cover around an instant (the location-local date
// is only known once the payload's timezone arrives) and build once.
async function fetchBuildCovering(
  ctx: TenantContext,
  input: {
    locationId: string;
    serviceId: string;
    staffIds: string[] | 'any';
    addonIds?: string[];
    sessionKey?: string;
    clientId?: string | null;
    clientAt?: string | null;
    ignoreLimits?: boolean;
  },
  opts?: { nowInstant?: string },
): Promise<InternalBuild | null> {
  const utcDate = instantToZonedParts(
    input.clientAt ?? Temporal.Now.instant().toString(),
    'UTC',
  ).date;
  const from = Temporal.PlainDate.from(utcDate).subtract({ days: 2 });
  const to = Temporal.PlainDate.from(utcDate).add({ days: 2 });
  const payload = await fetchPayload(ctx, {
    tenantId: ctx.tenantId,
    locationId: input.locationId,
    serviceId: input.serviceId,
    staffIdsText: staffIdsText(input.staffIds),
    addonIdsText: addonIdsText(input.addonIds),
    dateFrom: from.toString(),
    dateTo: to.toString(),
    sessionKey: input.sessionKey ?? null,
    clientId: input.clientId ?? null,
    clientAt: input.clientAt ?? null,
  });
  if (!payload) {
    return null;
  }
  return buildInternal(payload, {
    locationId: input.locationId,
    staffIds: input.staffIds,
    dateFrom: from.toString(),
    dateTo: to.toString(),
    ignoreLimits: input.ignoreLimits,
    nowInstant: opts?.nowInstant,
  });
}

function pickLeastLoaded<T extends { staffProfileId: string }>(
  pool: readonly T[],
  build: InternalBuild,
  localDate: string,
  staffById: Map<string, PayloadStaff>,
): T | null {
  if (pool.length === 0) {
    return null;
  }
  const rank = build.rankByDate.get(localDate) ?? [];
  const rankIndex = new Map(rank.map((id, index) => [id, index]));
  let best = pool[0] as T;
  for (const candidate of pool) {
    const rankA =
      rankIndex.get(candidate.staffProfileId) ?? Number.MAX_SAFE_INTEGER;
    const rankB = rankIndex.get(best.staffProfileId) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) {
      if (rankA < rankB) best = candidate;
      continue;
    }
    const posA = staffById.get(candidate.staffProfileId)?.position ?? 0;
    const posB = staffById.get(best.staffProfileId)?.position ?? 0;
    if (posA !== posB) {
      if (posA < posB) best = candidate;
      continue;
    }
    if (candidate.staffProfileId < best.staffProfileId) {
      best = candidate;
    }
  }
  return best;
}

export async function resolveStaffForSlot(
  ctx: TenantContext,
  input: {
    serviceId: string;
    locationId: string;
    startAt: string;
    addonIds?: string[];
    sessionKey?: string;
  },
  opts?: { nowInstant?: string },
): Promise<{
  staffProfileId: string;
  durationMinutes: number;
  dstAmbiguous: boolean;
  timezone: string;
} | null> {
  let normalizedStart: string;
  try {
    normalizedStart = normalizeInstant(input.startAt);
  } catch {
    return null;
  }
  const built = await fetchBuildCovering(
    ctx,
    {
      locationId: input.locationId,
      serviceId: input.serviceId,
      staffIds: 'any',
      addonIds: input.addonIds,
      sessionKey: input.sessionKey,
      clientAt: normalizedStart,
    },
    opts,
  );
  if (!built) {
    return null;
  }
  const localDate = instantToZonedParts(normalizedStart, built.timezone).date;
  const isClass = built.payload.service?.kind === 'class';
  if (isClass) {
    const pool = built.classCandidates.filter(
      (candidate) =>
        candidate.staffProfileId !== null &&
        instantNs(candidate.startAt) === instantNs(normalizedStart),
    ) as Array<DayCandidate & { staffProfileId: string }>;
    const chosen = pickLeastLoaded(pool, built, localDate, built.staffById);
    if (!chosen) {
      return null;
    }
    return {
      staffProfileId: chosen.staffProfileId,
      durationMinutes: elapsedMinutesBetween(chosen.startAt, chosen.endAt),
      dstAmbiguous: isAmbiguousAt(normalizedStart, built.timezone),
      timezone: built.timezone,
    };
  }
  const pool = built.appointmentCandidates.filter(
    (candidate) => instantNs(candidate.startAt) === instantNs(normalizedStart),
  );
  const chosen = pickLeastLoaded(pool, built, localDate, built.staffById);
  if (!chosen) {
    return null;
  }
  return {
    staffProfileId: chosen.staffProfileId,
    durationMinutes: elapsedMinutesBetween(chosen.startAt, chosen.endAt),
    dstAmbiguous:
      chosen.dstAmbiguous ?? isAmbiguousAt(normalizedStart, built.timezone),
    timezone: built.timezone,
  };
}

export async function assertSlotBookable(
  ctx: TenantContext,
  input: AssertSlotInput,
  opts?: { nowInstant?: string },
): Promise<AssertedSlot> {
  let normalizedStart: string;
  try {
    normalizedStart = normalizeInstant(input.startAt);
  } catch {
    throw new SlotUnavailableError();
  }
  const staffIds: string[] | 'any' =
    input.staffId === 'any' ? 'any' : [input.staffId];
  const built = await fetchBuildCovering(
    ctx,
    {
      locationId: input.locationId,
      serviceId: input.serviceId,
      staffIds,
      addonIds: input.addonIds,
      sessionKey: input.sessionKey,
      clientId: input.clientId ?? null,
      clientAt: normalizedStart,
      ignoreLimits: input.ignoreLimits,
    },
    opts,
  );
  if (!built || !built.payload.service) {
    throw new SlotUnavailableError();
  }
  const maxPerClient = built.payload.service.max_per_client_per_day;
  if (
    input.clientId &&
    maxPerClient !== null &&
    (built.payload.client_daily_count ?? 0) >= maxPerClient
  ) {
    throw new SlotUnavailableError();
  }
  const localDate = instantToZonedParts(normalizedStart, built.timezone).date;
  const isClass = built.payload.service.kind === 'class';
  if (isClass) {
    const pool = built.classCandidates.filter(
      (candidate) =>
        candidate.staffProfileId !== null &&
        instantNs(candidate.startAt) === instantNs(normalizedStart) &&
        (input.staffId === 'any' || candidate.staffProfileId === input.staffId),
    ) as Array<DayCandidate & { staffProfileId: string }>;
    const chosen = pickLeastLoaded(pool, built, localDate, built.staffById);
    if (!chosen) {
      throw new SlotUnavailableError();
    }
    return {
      staffProfileId: chosen.staffProfileId,
      startAt: chosen.startAt,
      endAt: chosen.endAt,
      occupiedStartAt: chosen.occupiedStartAt,
      occupiedEndAt: chosen.occupiedEndAt,
      durationMinutes: elapsedMinutesBetween(chosen.startAt, chosen.endAt),
      dstAmbiguous: isAmbiguousAt(normalizedStart, built.timezone),
      timezone: built.timezone,
    };
  }
  const pool = built.appointmentCandidates.filter(
    (candidate) => instantNs(candidate.startAt) === instantNs(normalizedStart),
  );
  const chosen = pickLeastLoaded(pool, built, localDate, built.staffById);
  if (!chosen) {
    throw new SlotUnavailableError();
  }
  return {
    staffProfileId: chosen.staffProfileId,
    startAt: chosen.startAt,
    endAt: chosen.endAt,
    occupiedStartAt: chosen.occupiedStartAt,
    occupiedEndAt: chosen.occupiedEndAt,
    durationMinutes: elapsedMinutesBetween(chosen.startAt, chosen.endAt),
    dstAmbiguous:
      chosen.dstAmbiguous ?? isAmbiguousAt(normalizedStart, built.timezone),
    timezone: built.timezone,
  };
}
