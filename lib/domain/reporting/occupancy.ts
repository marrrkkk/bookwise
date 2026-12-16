import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { materialiseWindow, weekdayOf } from '../scheduling/time';
import {
  bpsOf,
  loadTenantMeta,
  num,
  plainDatesBetween,
  rangeInclusiveDays,
  toExclusiveISO,
  type ReportRange,
  type TenantReportMeta,
} from './shared';

// Occupancy / utilisation (§3.3 heatmap, M15/M16): booked minutes are
// Σ duration_minutes of completed appointments; occupied minutes add
// the buffers (occupied interval). Available minutes are materialised
// TS-side from availability_rules + availability_overrides intersected
// with location hours per staff per date (mirroring
// scheduling/availability.buildInternal: override closed/custom wins
// over the weekly rule; approved time_off is subtracted from the
// elapsed totals). Heatmap cells bucket booked minutes by the
// occupied_start_at hour in the LOCATION timezone — an approximation
// by start (an appointment crossing an hour boundary counts in its
// start hour), documented here and in the report notes.
//
// Query-count exception: tenant meta (1) + locations/rules/overrides/
// time_off payload (1) + booked aggregates (1). Materialisation itself
// is in-memory over that payload.

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

interface WallRange {
  start: string;
  end: string;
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

interface PayloadTimeOff {
  staff_profile_id: string;
  start_at: string;
  end_at: string;
}

interface PayloadLocation {
  id: string;
  timezone: string;
  hours: unknown;
}

interface AvailabilityPayload {
  locations: PayloadLocation[];
  rules: PayloadRule[];
  overrides: PayloadOverride[];
  time_off: Array<{ staff_profile_id: string; start_at: string; end_at: string }>;
}

function instantNs(instantISO: string): bigint {
  return Temporal.Instant.from(instantISO).epochNanoseconds;
}

// Mirrors availability.ts wallRange/locationWallRanges (unexported there).
function wallRange(start: unknown, end: unknown): WallRange | null {
  if (typeof start !== 'string' || typeof end !== 'string') {
    return null;
  }
  const range = { start: start.slice(0, 5), end: end.slice(0, 5) };
  return range.end > range.start ? range : null;
}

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

function wallMinutes(wall: string): number {
  const [h = '0', m = '0'] = wall.split(':');
  return Number(h) * 60 + Number(m);
}

// Approved time_off cuts subtract from materialised windows (instants),
// mirroring availability.subtractBusy.
function subtractTimeOff(
  windows: Array<{ startInstant: string; endInstant: string }>,
  cuts: readonly PayloadTimeOff[],
): Array<{ startInstant: string; endInstant: string }> {
  const cutRanges = cuts.map((cut) => ({
    startNs: instantNs(cut.start_at),
    endNs: instantNs(cut.end_at),
  }));
  const result: Array<{ startInstant: string; endInstant: string }> = [];
  for (const win of windows) {
    let segments = [
      { startNs: instantNs(win.startInstant), endNs: instantNs(win.endInstant) },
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
        startInstant: Temporal.Instant.fromEpochNanoseconds(segment.startNs).toString(),
        endInstant: Temporal.Instant.fromEpochNanoseconds(segment.endNs).toString(),
      });
    }
  }
  return result;
}

export interface AvailableMinutes {
  // Elapsed available minutes per staff (time_off subtracted).
  totalByStaff: Map<string, number>;
  // Wall-clock available minutes per `${staffId}|${dow}|${hour}` cell
  // (time_off not subtracted at cell grain — documented approximation;
  // overrides DO apply at cell grain, so R4 shrinks both).
  byStaffDowHour: Map<string, number>;
}

async function loadAvailabilityPayload(
  ctx: TenantContext,
  range: ReportRange,
): Promise<AvailabilityPayload> {
  const locationId = range.locationId ?? null;
  const toExcl = toExclusiveISO(range);
  const rows = (await ctx.db.execute(sql`
    select jsonb_build_object(
      'locations', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id::text, 'timezone', l.timezone, 'hours', l.hours)
        order by l.position, l.id), '[]'::jsonb)
        from public.locations l
       where l.tenant_id = ${ctx.tenantId}
         and (${locationId}::uuid is null or l.id = ${locationId})),
      'rules', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', r.staff_profile_id::text,
        'location_id', r.location_id::text, 'weekday', r.weekday,
        'start_time', r.start_time::text, 'end_time', r.end_time::text)
        order by r.staff_profile_id, r.weekday, r.start_time), '[]'::jsonb)
        from public.availability_rules r
       where r.tenant_id = ${ctx.tenantId}
         and (${locationId}::uuid is null or r.location_id = ${locationId})),
      'overrides', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', o.staff_profile_id::text,
        'location_id', o.location_id::text, 'on_date', o.on_date::text,
        'kind', o.kind::text, 'blocks', o.blocks)
        order by o.staff_profile_id, o.on_date), '[]'::jsonb)
        from public.availability_overrides o
       where o.tenant_id = ${ctx.tenantId}
         and o.on_date >= ${range.fromISO}::date
         and o.on_date < ${toExcl}::date
         and (o.location_id is null or ${locationId}::uuid is null or o.location_id = ${locationId})),
      'time_off', (select coalesce(jsonb_agg(jsonb_build_object(
        'staff_profile_id', t.staff_profile_id::text,
        'start_at', to_char(t.start_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'end_at', to_char(t.end_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        order by t.staff_profile_id, t.start_at), '[]'::jsonb)
        from public.time_off t
       where t.tenant_id = ${ctx.tenantId}
         and t.status = 'approved'
         and t.start_at < (${toExcl}::timestamp at time zone 'UTC') + interval '2 days'
         and t.end_at > (${range.fromISO}::timestamp at time zone 'UTC') - interval '2 days')
    )::text as payload
  `)) as unknown as Array<{ payload: string }>;
  const text = rows[0]?.payload;
  if (!text) {
    return { locations: [], rules: [], overrides: [], time_off: [] };
  }
  return JSON.parse(text) as AvailabilityPayload;
}

// Materialises available minutes for every staff member with rules (or
// a custom override) at a location in range. Exported for the staff
// report (occupancy % per staff shares this one definition).
export async function loadAvailableMinutes(
  ctx: TenantContext,
  range: ReportRange,
): Promise<AvailableMinutes> {
  const payload = await loadAvailabilityPayload(ctx, range);
  const totalByStaff = new Map<string, number>();
  const byStaffDowHour = new Map<string, number>();
  const addTotal = (staffId: string, minutes: number) => {
    totalByStaff.set(staffId, (totalByStaff.get(staffId) ?? 0) + minutes);
  };
  const addCell = (key: string, minutes: number) => {
    byStaffDowHour.set(key, (byStaffDowHour.get(key) ?? 0) + minutes);
  };

  const locationById = new Map(payload.locations.map((loc) => [loc.id, loc]));
  const rulesByStaffWeekday = new Map<string, WallRange[]>();
  const staffIds = new Set<string>();
  for (const rule of payload.rules) {
    if (!locationById.has(rule.location_id)) continue;
    staffIds.add(rule.staff_profile_id);
    const wr = wallRange(rule.start_time, rule.end_time);
    if (!wr) continue;
    const key = `${rule.staff_profile_id}|${rule.location_id}|${rule.weekday}`;
    const list = rulesByStaffWeekday.get(key) ?? [];
    list.push(wr);
    rulesByStaffWeekday.set(key, list);
  }
  const overrideByStaffDate = new Map<string, PayloadOverride>();
  for (const override of payload.overrides) {
    staffIds.add(override.staff_profile_id);
    overrideByStaffDate.set(
      `${override.staff_profile_id}|${override.on_date}`,
      override,
    );
  }
  const timeOffByStaff = new Map<string, PayloadTimeOff[]>();
  for (const row of payload.time_off) {
    const list = timeOffByStaff.get(row.staff_profile_id) ?? [];
    list.push(row);
    timeOffByStaff.set(row.staff_profile_id, list);
  }

  for (const date of plainDatesBetween(range.fromISO, range.toISO)) {
    const weekday = weekdayOf(date);
    for (const location of payload.locations) {
      const locRanges = locationWallRanges(
        normalizeHours(location.hours),
        weekday,
      );
      if (locRanges.length === 0) continue;
      for (const staffId of staffIds) {
        const override = overrideByStaffDate.get(`${staffId}|${date}`);
        const overrideApplies =
          override &&
          (override.location_id === null ||
            override.location_id === location.id);
        let baseRanges: WallRange[];
        if (overrideApplies && override.kind === 'closed') {
          baseRanges = [];
        } else if (overrideApplies) {
          baseRanges = overrideWallRanges(override.blocks);
        } else {
          baseRanges =
            rulesByStaffWeekday.get(
              `${staffId}|${location.id}|${weekday}`,
            ) ?? [];
        }
        if (baseRanges.length === 0) continue;
        const intersected = intersectWallRanges(locRanges, baseRanges);
        if (intersected.length === 0) continue;

        // Wall-clock cells (dow/hour heatmap denominators).
        for (const rangeWall of intersected) {
          let cursor = wallMinutes(rangeWall.start);
          const end = wallMinutes(rangeWall.end);
          while (cursor < end) {
            const hour = Math.floor(cursor / 60);
            const sliceEnd = Math.min(end, (hour + 1) * 60);
            addCell(`${staffId}|${weekday}|${hour}`, sliceEnd - cursor);
            cursor = sliceEnd;
          }
        }

        // Elapsed totals via the scheduling materialiser (DST-correct),
        // approved time_off subtracted.
        const windows: Array<{ startInstant: string; endInstant: string }> = [];
        for (const rangeWall of intersected) {
          const win = materialiseWindow({
            date,
            startTime: rangeWall.start,
            endTime: rangeWall.end,
            timeZone: location.timezone,
          });
          if (win) windows.push(win);
        }
        const afterCuts = subtractTimeOff(
          windows,
          timeOffByStaff.get(staffId) ?? [],
        );
        let minutes = 0;
        for (const win of afterCuts) {
          minutes +=
            Number(instantNs(win.endInstant) - instantNs(win.startInstant)) /
            60_000_000_000;
        }
        if (minutes > 0) {
          addTotal(staffId, Math.round(minutes));
        }
      }
    }
  }
  return { totalByStaff, byStaffDowHour };
}

export interface OccupancyCell {
  dow: number;
  hour: number;
  availableMinutes: number;
  bookedMinutes: number;
  occupiedMinutes: number;
  occupancyBps: number;
  utilisationBps: number;
}

export interface OccupancyStaffRow {
  staffProfileId: string;
  label: string;
  availableMinutes: number;
  bookedMinutes: number;
  occupiedMinutes: number;
  occupancyBps: number;
  utilisationBps: number;
  cells: OccupancyCell[];
}

export interface OccupancyResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  staff: OccupancyStaffRow[];
}

interface BookedRow {
  staff_profile_id: string;
  label: string | null;
  dow: number;
  hour: number;
  booked_minutes: number;
  occupied_minutes: number;
}

// Staff-directory label lookup for staff who only appear via rules.
async function loadStaffLabels(
  ctx: TenantContext,
): Promise<Map<string, string>> {
  const rows = (await ctx.db.execute(sql`
    select sp.id::text as id, m.display_name as display_name
      from public.staff_profiles sp
      join public.members m
        on m.id = sp.member_id and m.tenant_id = sp.tenant_id
     where sp.tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ id: string; display_name: string }>;
  return new Map(rows.map((row) => [row.id, row.display_name]));
}

export async function getOccupancyHeatmap(
  ctx: TenantContext,
  range: ReportRange,
): Promise<OccupancyResult> {
  rangeInclusiveDays(range);
  const meta: TenantReportMeta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);
  const locationId = range.locationId ?? null;

  const booked = (await ctx.db.execute(sql`
    select a.staff_profile_id::text as staff_profile_id,
           m.display_name as label,
           extract(dow from (a.occupied_start_at at time zone coalesce(l.timezone, ${meta.timezone})))::int as dow,
           extract(hour from (a.occupied_start_at at time zone coalesce(l.timezone, ${meta.timezone})))::int as hour,
           coalesce(sum(a.duration_minutes), 0)::int as booked_minutes,
           coalesce(sum(extract(epoch from (a.occupied_end_at - a.occupied_start_at)) / 60), 0)::int as occupied_minutes
      from public.appointments a
      left join public.locations l
        on l.id = a.location_id and l.tenant_id = a.tenant_id
      left join public.staff_profiles sp
        on sp.id = a.staff_profile_id and sp.tenant_id = a.tenant_id
      left join public.members m
        on m.id = sp.member_id and m.tenant_id = a.tenant_id
     where a.tenant_id = ${ctx.tenantId}
       and a.status = 'completed'
       and (a.start_at at time zone coalesce(l.timezone, ${meta.timezone}))::date >= ${range.fromISO}::date
       and (a.start_at at time zone coalesce(l.timezone, ${meta.timezone}))::date < ${toExcl}::date
       and (${locationId}::uuid is null or a.location_id = ${locationId})
     group by a.staff_profile_id, m.display_name,
              extract(dow from (a.occupied_start_at at time zone coalesce(l.timezone, ${meta.timezone}))),
              extract(hour from (a.occupied_start_at at time zone coalesce(l.timezone, ${meta.timezone})))
     order by a.staff_profile_id asc, dow asc, hour asc
  `)) as unknown as BookedRow[];

  const available = await loadAvailableMinutes(ctx, range);
  const labels = await loadStaffLabels(ctx);

  const staffIds = new Set<string>([
    ...booked.map((row) => row.staff_profile_id),
    ...available.totalByStaff.keys(),
  ]);
  const cellsByStaff = new Map<string, Map<string, OccupancyCell>>();
  const bookedByStaff = new Map<string, { booked: number; occupied: number }>();
  const cellFor = (staffId: string, dow: number, hour: number) => {
    const byKey = cellsByStaff.get(staffId) ?? new Map<string, OccupancyCell>();
    cellsByStaff.set(staffId, byKey);
    const key = `${dow}|${hour}`;
    const existing = byKey.get(key);
    if (existing) return existing;
    const cell: OccupancyCell = {
      dow,
      hour,
      availableMinutes: 0,
      bookedMinutes: 0,
      occupiedMinutes: 0,
      occupancyBps: 0,
      utilisationBps: 0,
    };
    byKey.set(key, cell);
    return cell;
  };
  for (const row of booked) {
    const cell = cellFor(row.staff_profile_id, row.dow, row.hour);
    cell.bookedMinutes += num(row.booked_minutes);
    cell.occupiedMinutes += num(row.occupied_minutes);
    const totals = bookedByStaff.get(row.staff_profile_id) ?? {
      booked: 0,
      occupied: 0,
    };
    totals.booked += num(row.booked_minutes);
    totals.occupied += num(row.occupied_minutes);
    bookedByStaff.set(row.staff_profile_id, totals);
  }
  for (const [key, minutes] of available.byStaffDowHour) {
    const [staffId, dowText, hourText] = key.split('|');
    if (!staffId) continue;
    const cell = cellFor(staffId, Number(dowText), Number(hourText));
    cell.availableMinutes += minutes;
  }

  const staff: OccupancyStaffRow[] = [...staffIds]
    .sort()
    .map((staffId) => {
      const cells = [...(cellsByStaff.get(staffId)?.values() ?? [])]
        .sort((a, b) => a.dow - b.dow || a.hour - b.hour)
        .map((cell) => ({
          ...cell,
          occupancyBps: bpsOf(cell.bookedMinutes, cell.availableMinutes),
          utilisationBps: bpsOf(
            cell.occupiedMinutes,
            cell.availableMinutes,
          ),
        }));
      const bookedTotals = bookedByStaff.get(staffId) ?? {
        booked: 0,
        occupied: 0,
      };
      const availableMinutes = available.totalByStaff.get(staffId) ?? 0;
      return {
        staffProfileId: staffId,
        label: labels.get(staffId) ?? 'Unassigned',
        availableMinutes,
        bookedMinutes: bookedTotals.booked,
        occupiedMinutes: bookedTotals.occupied,
        occupancyBps: bpsOf(bookedTotals.booked, availableMinutes),
        utilisationBps: bpsOf(bookedTotals.occupied, availableMinutes),
        cells,
      };
    });

  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    staff,
  };
}
