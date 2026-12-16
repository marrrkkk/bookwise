import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { ForbiddenError } from '../tenancy/errors';
import { getClientReport } from './clients';
import { csvFilename, escapeCsvCell, toCsv } from './csv';
import { getFunnel } from './funnel';
import { getKpiSummary } from './insights';
import { getOccupancyHeatmap } from './occupancy';
import { getPayoutReport } from './payouts';
import { getRevenueSeries, type RevenueSplitBy } from './series';
import { getStaffReport } from './staff';
import {
  loadTenantMeta,
  num,
  type PrivilegedRunner,
  type ReportRange,
} from './shared';

// CSV exports (§4): the SAME loader rows the screens render (R1 —
// dashboard vs CSV identical to the minor unit), RFC 4180 + BOM via
// csv.ts, money as integer minor with the currency in its own column.
// Every file states period / timezone / definition in header rows
// above the table. Synchronous cap (Phase 10 Ruling 4): >10,000 data
// rows refuses with ExportTooLargeError instead of queuing (the
// Phase 12 export system owns queued files; recorded deviation).
//
// R12: the clients export carries contact data (email/phone), so it
// requires includeContact — the handler refuses readonly there before
// this builder runs (defence in depth: the builder refuses too).

export const EXPORT_MAX_ROWS = 10000;

export class ExportTooLargeError extends Error {
  readonly code = 'EXPORT_TOO_LARGE' as const;

  constructor(rowCount: number) {
    super(
      `This export has more than ${EXPORT_MAX_ROWS} rows (${rowCount}). Narrow the range or split it by location.`,
    );
    this.name = 'ExportTooLargeError';
  }
}

export type ExportReportKind =
  | 'summary'
  | 'revenue'
  | 'occupancy'
  | 'funnel'
  | 'clients'
  | 'staff'
  | 'payouts';

export interface ReportExportInput {
  report: ExportReportKind;
  range: ReportRange;
  granularity?: 'day' | 'week' | 'month';
  splitBy?: RevenueSplitBy;
  includeContact: boolean;
  // Privileged runner for the >92d revenue MV slice (0043); handlers
  // always supply it. The 'funnel' case reads booking_funnel_events
  // (privileged-only in 0043), so callers run THIS builder on a
  // privileged ctx for funnel exports — exportReportHandler does.
  runPrivileged?: PrivilegedRunner;
}

export interface ReportExport {
  csv: string;
  filename: string;
  rowCount: number;
}

const DEFINITIONS: Record<ExportReportKind, string> = {
  summary:
    'M7 booked revenue (finalised visits, tenant timezone), M8 net of refunds in period, M1 bookings, M2 completed, M5 no-show rate (excludes cancellations), M19 new clients. Money in minor units.',
  revenue:
    'M7 gross by finalised_at in the tenant timezone; refunds in their own period (M8); service split is M9 visit-line amounts by snapshot name. Money in minor units.',
  occupancy:
    'M15 occupancy = completed service minutes / available minutes; M16 utilisation adds buffers. Available minutes from availability rules/overrides intersected with location hours.',
  funnel:
    'Booking-page funnel events (page views to booking confirmed) in the tenant timezone; shares are bps of page views.',
  clients:
    'One row per client with lifetime figures. New = first completed visit in period. Past due (C17) = last completed visit + own median interval < today.',
  staff:
    'Per staff: completed, revenue (finalised visits), occupancy/utilisation, no-show rate, average value. Commission is 0 until a rate source exists (M28 deferred).',
  payouts:
    'Succeeded payments grouped by provider payout id; expected amounts from the latest payouts.sync mismatch audit (M29). Money in minor units.',
};

// Header rows (blueprint §4: period, time zone, definition travel with
// the file). Rendered through escapeCsvCell so a definition containing
// commas/newlines cannot break the file's own header block.
function withHeaderRows(
  meta: { timezone: string; asOfISO: string },
  range: ReportRange,
  definition: string,
  headers: string[],
  rows: Array<Array<string | number | null>>,
): string {
  const headerLines = [
    ['Report period', `${range.fromISO} to ${range.toISO}`],
    ['Timezone', meta.timezone],
    ['As of', meta.asOfISO],
    ['Definition', definition],
    [],
  ]
    .map((cells) => cells.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n');
  return `\uFEFF${headerLines}\r\n${toCsv(headers, rows).slice(1)}`;
}

const SUMMARY_ROWS: Array<{
  metric: string;
  unit: string;
  read: (kpi: Awaited<ReturnType<typeof getKpiSummary>>['kpi']) => number;
}> = [
  { metric: 'M7 booked revenue', unit: 'minor', read: (k) => k.revenueMinor },
  { metric: 'M8 net revenue', unit: 'minor', read: (k) => k.netRevenueMinor },
  { metric: 'Refunds in period', unit: 'minor', read: (k) => k.refundsMinor },
  { metric: 'M1 bookings', unit: 'count', read: (k) => k.bookings },
  { metric: 'M2 completed', unit: 'count', read: (k) => k.completed },
  { metric: 'M3 cancellations', unit: 'count', read: (k) => k.cancelled },
  { metric: 'M4 no-shows', unit: 'count', read: (k) => k.noShows },
  { metric: 'M5 no-show rate', unit: 'bps', read: (k) => k.noShowRateBps },
  {
    metric: 'M6 cancellation rate',
    unit: 'bps',
    read: (k) => k.cancellationRateBps,
  },
  { metric: 'M19 new clients', unit: 'count', read: (k) => k.newClients },
  {
    metric: 'M20 returning clients',
    unit: 'count',
    read: (k) => k.returningClients,
  },
  { metric: 'Finalised visits', unit: 'count', read: (k) => k.visitCount },
  {
    metric: 'M14 average visit value',
    unit: 'minor',
    read: (k) => k.averageVisitValueMinor,
  },
];

interface ClientExportRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  completed_appointments: number;
  lifetime_minor_text: string;
  last_visit_text: string | null;
}

// One row per client with lifetime figures (§4). LIMIT rowcap+1 turns
// an over-cap export into ExportTooLargeError without materialising
// the whole tenant base.
async function clientExportRows(
  ctx: TenantContext,
  meta: { timezone: string },
): Promise<Array<Array<string | number | null>>> {
  const rows = (await ctx.db.execute(sql`
    select c.id::text as id, c.first_name as first_name,
           c.last_name as last_name, c.email::text as email, c.phone,
           (select count(*)::int from public.appointments a
             where a.client_id = c.id and a.tenant_id = c.tenant_id
               and a.status = 'completed') as completed_appointments,
           (select coalesce(sum(v.total_minor), 0)::text
              from public.visits v
             where v.client_id = c.id and v.tenant_id = c.tenant_id
               and v.finalised_at is not null) as lifetime_minor_text,
           (select to_char(max(a2.start_at) at time zone ${meta.timezone}, 'YYYY-MM-DD')
              from public.appointments a2
             where a2.client_id = c.id and a2.tenant_id = c.tenant_id
               and a2.status = 'completed') as last_visit_text
      from public.clients c
     where c.tenant_id = ${ctx.tenantId}
       and c.anonymised_at is null
     order by c.first_name asc, c.last_name asc, c.id asc
     limit ${EXPORT_MAX_ROWS + 1}
  `)) as unknown as ClientExportRow[];
  return rows.map((row) => [
    row.id,
    `${row.first_name}${row.last_name ? ` ${row.last_name}` : ''}`,
    row.email,
    row.phone,
    num(row.completed_appointments),
    num(row.lifetime_minor_text),
    row.last_visit_text,
  ]);
}

export async function buildReportExport(
  ctx: TenantContext,
  input: ReportExportInput,
): Promise<ReportExport> {
  if (input.report === 'clients' && !input.includeContact) {
    throw new ForbiddenError(
      'Client contact exports are not available for the readonly role',
    );
  }
  const { range } = input;
  const meta = await loadTenantMeta(ctx);
  let headers: string[];
  let rows: Array<Array<string | number | null>>;

  switch (input.report) {
    case 'summary': {
      const { kpi, currency } = await getKpiSummary(ctx, range);
      headers = ['metric', 'unit', 'value', 'currency'];
      rows = SUMMARY_ROWS.map((row) => [
        row.metric,
        row.unit,
        row.read(kpi),
        row.unit === 'minor' ? currency : null,
      ]);
      break;
    }
    case 'revenue': {
      const series = await getRevenueSeries(ctx, range, {
        granularity: input.granularity ?? range.granularity ?? 'day',
        splitBy: input.splitBy ?? 'none',
        runPrivileged: input.runPrivileged,
      });
      headers = [
        'bucket',
        'label',
        'gross_minor',
        'refunds_minor',
        'net_minor',
        'visits',
        'currency',
      ];
      rows = series.points.map((point) => [
        point.bucketISO,
        point.label,
        point.totalMinor,
        point.refundsMinor,
        point.netMinor,
        point.visits,
        meta.currency,
      ]);
      // Total row (R1: dashboard == CSV to the minor unit). MV-sourced
      // points carry null refunds/net — total cells stay empty then.
      const grossTotal = series.points.reduce((s, p) => s + p.totalMinor, 0);
      const refundsTotal = series.points.some((p) => p.refundsMinor === null)
        ? ''
        : series.points.reduce((s, p) => s + (p.refundsMinor ?? 0), 0);
      const netTotal = series.points.some((p) => p.netMinor === null)
        ? ''
        : series.points.reduce((s, p) => s + (p.netMinor ?? 0), 0);
      const visitsTotal = series.points.reduce((s, p) => s + p.visits, 0);
      rows.push([
        'Total',
        '',
        grossTotal,
        refundsTotal,
        netTotal,
        visitsTotal,
        meta.currency,
      ]);
      break;
    }
    case 'occupancy': {
      const report = await getOccupancyHeatmap(ctx, range);
      headers = [
        'staff_profile_id',
        'staff_name',
        'available_minutes',
        'booked_minutes',
        'occupied_minutes',
        'occupancy_bps',
        'utilisation_bps',
      ];
      rows = report.staff.map((row) => [
        row.staffProfileId,
        row.label,
        row.availableMinutes,
        row.bookedMinutes,
        row.occupiedMinutes,
        row.occupancyBps,
        row.utilisationBps,
      ]);
      break;
    }
    case 'funnel': {
      const funnel = await getFunnel(ctx, range);
      headers = ['step', 'label', 'count', 'share_bps', 'step_conversion_bps'];
      rows = funnel.steps.map((step) => [
        step.kind,
        step.label,
        step.count,
        step.shareBps,
        step.stepConversionBps,
      ]);
      break;
    }
    case 'clients': {
      // Aggregate rows (new/returning/past-due counts) ride along as
      // the first table's companions via the per-client table itself:
      // contact rows are the export; aggregates are the summary the
      // handler already gated. The report loader still runs so a
      // broken clients computation fails the export loudly.
      await getClientReport(ctx, range);
      headers = [
        'client_id',
        'client_name',
        'email',
        'phone',
        'completed_appointments',
        'lifetime_minor',
        'last_completed_visit_date',
      ];
      rows = await clientExportRows(ctx, meta);
      break;
    }
    case 'staff': {
      const report = await getStaffReport(ctx, range);
      headers = [
        'staff_profile_id',
        'staff_name',
        'completed',
        'no_shows',
        'no_show_rate_bps',
        'revenue_minor',
        'average_value_minor',
        'available_minutes',
        'booked_minutes',
        'occupied_minutes',
        'occupancy_bps',
        'utilisation_bps',
        'commission_minor',
        'currency',
      ];
      rows = report.staff.map((row) => [
        row.staffProfileId,
        row.label,
        row.completed,
        row.noShows,
        row.noShowRateBps,
        row.revenueMinor,
        row.averageValueMinor,
        row.availableMinutes,
        row.bookedMinutes,
        row.occupiedMinutes,
        row.occupancyBps,
        row.utilisationBps,
        row.commissionMinor,
        meta.currency,
      ]);
      break;
    }
    case 'payouts': {
      const report = await getPayoutReport(ctx, range);
      headers = [
        'provider_payout_id',
        'label',
        'gross_minor',
        'expected_minor',
        'difference_minor',
        'payments',
        'status',
        'currency',
      ];
      rows = report.groups.map((group) => [
        group.payoutId,
        group.label,
        group.grossMinor,
        group.expectedMinor,
        group.differenceMinor,
        group.count,
        group.status,
        group.currency,
      ]);
      break;
    }
  }

  if (rows.length > EXPORT_MAX_ROWS) {
    throw new ExportTooLargeError(rows.length);
  }
  const csv = withHeaderRows(
    meta,
    range,
    DEFINITIONS[input.report],
    headers,
    rows,
  );
  return {
    csv,
    filename: csvFilename(input.report, range),
    rowCount: rows.length,
  };
}
