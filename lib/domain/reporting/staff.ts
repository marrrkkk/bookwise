import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { loadAvailableMinutes } from './occupancy';
import {
  bpsOf,
  loadTenantMeta,
  num,
  rangeInclusiveDays,
  roundAverage,
  toExclusiveISO,
  type ReportRange,
} from './shared';

// Staff report (§3.6): per staff member completed count, revenue,
// occupancy/utilisation, no-show rate, average value, commission.
// Revenue reads visits.finalised_at snapshots attributed by
// visits.staff_profile_id — a deactivated member's staff_profiles row
// still exists, so historical figures survive deactivation (R8) and
// the row carries isDeactivated for the screen. Available minutes
// share occupancy.ts's one materialisation (M15/M16 definition).
// Commission (M28) has no rate source in the schema yet: 0, deferred
// (plan self-review) — the column exists so the screen/export shape
// does not change when a rate lands.
//
// Query count: tenant meta + directory + appointments aggregate +
// visits aggregate (+ occupancy payload) — documented exception,
// each statement is one grouped scan.

export interface StaffReportRow {
  staffProfileId: string;
  label: string;
  isDeactivated: boolean;
  completed: number;
  noShows: number;
  noShowRateBps: number;
  revenueMinor: number;
  // M14-shaped per-staff average: revenue / completed (rounded).
  averageValueMinor: number;
  availableMinutes: number;
  bookedMinutes: number;
  occupiedMinutes: number;
  occupancyBps: number;
  utilisationBps: number;
  commissionMinor: number;
}

export interface StaffReportResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  staff: StaffReportRow[];
}

interface DirectoryRow {
  id: string;
  display_name: string;
  deactivated: boolean;
}

interface AppointmentAggRow {
  staff_profile_id: string;
  completed: number;
  no_shows: number;
  booked_minutes: number;
  occupied_minutes: number;
}

interface VisitAggRow {
  staff_profile_id: string;
  revenue_text: string;
}

export async function getStaffReport(
  ctx: TenantContext,
  range: ReportRange,
): Promise<StaffReportResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);
  const locationId = range.locationId ?? null;
  const tz = meta.timezone;

  const directory = (await ctx.db.execute(sql`
    select sp.id::text as id, m.display_name as display_name,
           (m.deactivated_at is not null) as deactivated
      from public.staff_profiles sp
      join public.members m
        on m.id = sp.member_id and m.tenant_id = sp.tenant_id
     where sp.tenant_id = ${ctx.tenantId}
     order by sp.position asc, m.display_name asc
  `)) as unknown as DirectoryRow[];

  const appointmentRows = (await ctx.db.execute(sql`
    select a.staff_profile_id::text as staff_profile_id,
           count(*) filter (where a.status = 'completed')::int as completed,
           count(*) filter (where a.status = 'no_show')::int as no_shows,
           coalesce(sum(a.duration_minutes) filter (where a.status = 'completed'), 0)::int as booked_minutes,
           coalesce(sum(extract(epoch from (a.occupied_end_at - a.occupied_start_at)) / 60)
             filter (where a.status = 'completed'), 0)::int as occupied_minutes
      from public.appointments a
     where a.tenant_id = ${ctx.tenantId}
       and a.status in ('completed', 'no_show')
       and (a.start_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (a.start_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or a.location_id = ${locationId})
     group by a.staff_profile_id
  `)) as unknown as AppointmentAggRow[];

  const visitRows = (await ctx.db.execute(sql`
    select v.staff_profile_id::text as staff_profile_id,
           coalesce(sum(v.total_minor), 0)::text as revenue_text
      from public.visits v
     where v.tenant_id = ${ctx.tenantId}
       and v.finalised_at is not null
       and v.staff_profile_id is not null
       and (v.finalised_at at time zone ${tz})::date >= ${range.fromISO}::date
       and (v.finalised_at at time zone ${tz})::date < ${toExcl}::date
       and (${locationId}::uuid is null or v.location_id = ${locationId})
     group by v.staff_profile_id
  `)) as unknown as VisitAggRow[];

  const available = await loadAvailableMinutes(ctx, range);

  const appointmentsByStaff = new Map(
    appointmentRows.map((row) => [row.staff_profile_id, row]),
  );
  const visitsByStaff = new Map(
    visitRows.map((row) => [row.staff_profile_id, row]),
  );

  const staff: StaffReportRow[] = directory.map((person) => {
    const appt = appointmentsByStaff.get(person.id);
    const completed = num(appt?.completed);
    const noShows = num(appt?.no_shows);
    const revenueMinor = num(visitsByStaff.get(person.id)?.revenue_text);
    const bookedMinutes = num(appt?.booked_minutes);
    const occupiedMinutes = num(appt?.occupied_minutes);
    const availableMinutes = available.totalByStaff.get(person.id) ?? 0;
    return {
      staffProfileId: person.id,
      label: person.display_name,
      isDeactivated: person.deactivated,
      completed,
      noShows,
      noShowRateBps: bpsOf(noShows, completed + noShows),
      revenueMinor,
      averageValueMinor: roundAverage(revenueMinor, completed),
      availableMinutes,
      bookedMinutes,
      occupiedMinutes,
      occupancyBps: bpsOf(bookedMinutes, availableMinutes),
      utilisationBps: bpsOf(occupiedMinutes, availableMinutes),
      commissionMinor: 0,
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
