import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { roundHalfUpDiv } from '../money/round';
import {
  bpsOf,
  loadTenantMeta,
  plainDate,
  rangeInclusiveDays,
  todayInZone,
  toExclusiveISO,
  type ReportRange,
  type TenantReportMeta,
} from './shared';

// Clients screen (§3.5, M19–M24): new vs returning, 30/60/90 retention
// cohorts, average interval, past-due list (C17). "Completed visit"
// here is an appointment reaching `completed`, dated by start_at in
// the tenant timezone (the M19–M22 source table). One indexed dates
// query (idx_appointments__client) feeds every computation in TS —
// Ruling 2 accepts the live computation for Phase 10 (≤900ms target
// on the pinned volume); per-client cohort math in SQL would hide the
// median/maturity rules this file exists to make reviewable.
//
// Screen definitions (documented deviation from M19/M20 where noted):
// - new: first COMPLETED visit falls in the range (M19 counts first
//   appointment of any status; the KPI loader keeps M19, this screen
//   counts clients the business has actually served first-time).
// - returning: first completed before the range + ≥1 completed in it.
// - cohorts: last 12 cohort months by first-completed month; retained
//   N = a later completed visit within N days of the first. A cohort
//   younger than N days (from its month start) reports null, never 0
//   (R9) — see cohortIncomplete below.
// - past due (M24/C17): own MEDIAN interval between consecutive
//   completed visits (M22; M24's text says "average", the task pins
//   median) — clients with ≥2 completed visits whose
//   lastVisit + median < today (tenant tz).

export interface PastDueClient {
  clientId: string;
  name: string;
  lastVisitISO: string;
  usualIntervalDays: number;
  daysOverdue: number;
}

export interface CohortRow {
  cohortMonth: string;
  size: number;
  retained30: { count: number | null; bps: number | null };
  retained60: { count: number | null; bps: number | null };
  retained90: { count: number | null; bps: number | null };
  incomplete30: boolean;
  incomplete60: boolean;
  incomplete90: boolean;
}

export interface ClientReportResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  todayISO: string;
  newClients: number;
  returningClients: number;
  activeClients: number;
  // Median of per-client median intervals (days), clients with ≥2
  // completed visits; null when nobody qualifies.
  averageIntervalDays: number | null;
  cohorts: CohortRow[];
  pastDue: PastDueClient[];
}

interface CompletedRow {
  client_id: string;
  first_name: string;
  last_name: string | null;
  on_date: string;
}

interface ClientVisits {
  clientId: string;
  name: string;
  // Sorted unique completed dates (plain YYYY-MM-DD, tenant tz).
  dates: string[];
}

async function loadCompletedVisits(
  ctx: TenantContext,
  meta: TenantReportMeta,
  range: ReportRange,
): Promise<ClientVisits[]> {
  const locationId = range.locationId ?? null;
  const rows = (await ctx.db.execute(sql`
    select a.client_id::text as client_id,
           c.first_name as first_name, c.last_name as last_name,
           (a.start_at at time zone ${meta.timezone})::date::text as on_date
      from public.appointments a
      join public.clients c
        on c.id = a.client_id and c.tenant_id = a.tenant_id
     where a.tenant_id = ${ctx.tenantId}
       and a.status = 'completed'
       and c.anonymised_at is null
       and (${locationId}::uuid is null or a.location_id = ${locationId})
     order by a.client_id asc, a.start_at asc
  `)) as unknown as CompletedRow[];
  const byClient = new Map<string, ClientVisits>();
  for (const row of rows) {
    const existing = byClient.get(row.client_id);
    const visit: ClientVisits = existing ?? {
      clientId: row.client_id,
      name: `${row.first_name}${row.last_name ? ` ${row.last_name}` : ''}`,
      dates: [],
    };
    if (!existing) {
      byClient.set(row.client_id, visit);
    }
    if (visit.dates[visit.dates.length - 1] !== row.on_date) {
      visit.dates.push(row.on_date);
    }
  }
  return [...byClient.values()];
}

// Median of consecutive-day gaps; even counts average the two middles
// half-up to whole days. Null with <2 visits (no interval exists).
function medianIntervalDays(dates: readonly string[]): number | null {
  if (dates.length < 2) {
    return null;
  }
  const gaps: number[] = [];
  for (let index = 1; index < dates.length; index += 1) {
    gaps.push(
      plainDate(dates[index] as string).since(
        plainDate(dates[index - 1] as string),
        {
          largestUnit: 'days',
        },
      ).days,
    );
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  if (gaps.length % 2 === 1) {
    return gaps[mid] ?? null;
  }
  const pair = BigInt(gaps[mid - 1] ?? 0) + BigInt(gaps[mid] ?? 0);
  return Number(roundHalfUpDiv(pair, 2n));
}

function pastDueFor(
  visits: readonly ClientVisits[],
  todayISO: string,
): PastDueClient[] {
  const today = plainDate(todayISO);
  const pastDue: PastDueClient[] = [];
  for (const client of visits) {
    const median = medianIntervalDays(client.dates);
    const last = client.dates[client.dates.length - 1];
    if (median === null || !last) {
      continue;
    }
    const dueDate = plainDate(last).add({ days: median });
    if (Temporal.PlainDate.compare(dueDate, today) < 0) {
      pastDue.push({
        clientId: client.clientId,
        name: client.name,
        lastVisitISO: last,
        usualIntervalDays: median,
        daysOverdue: today.since(dueDate, { largestUnit: 'days' }).days,
      });
    }
  }
  return pastDue.sort((a, b) => b.daysOverdue - a.daysOverdue);
}

function cohortIncomplete(
  cohortMonth: string,
  todayISO: string,
  windowDays: 30 | 60 | 90,
): boolean {
  const cohortStart = Temporal.PlainDate.from(`${cohortMonth}-01`);
  const age = plainDate(todayISO).since(cohortStart, {
    largestUnit: 'days',
  }).days;
  return age < windowDays;
}

function buildCohorts(
  visits: readonly ClientVisits[],
  todayISO: string,
): CohortRow[] {
  const today = plainDate(todayISO);
  // Last 12 cohort months including the current one.
  const earliest = today.with({ day: 1 }).subtract({ months: 11 }).toString();
  const byMonth = new Map<string, ClientVisits[]>();
  for (const client of visits) {
    const first = client.dates[0];
    if (!first || first < earliest) {
      continue;
    }
    const month = first.slice(0, 7);
    const list = byMonth.get(month) ?? [];
    list.push(client);
    byMonth.set(month, list);
  }
  const retained = (
    clients: readonly ClientVisits[],
    windowDays: 30 | 60 | 90,
  ): { count: number | null; bps: number | null } => {
    let count = 0;
    for (const client of clients) {
      const first = client.dates[0] as string;
      const firstDate = plainDate(first);
      const hit = client.dates
        .slice(1)
        .some(
          (date) =>
            plainDate(date).since(firstDate, { largestUnit: 'days' }).days <=
            windowDays,
        );
      if (hit) {
        count += 1;
      }
    }
    return { count, bps: bpsOf(count, clients.length) };
  };
  return [...byMonth.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([cohortMonth, clients]) => {
      const inc30 = cohortIncomplete(cohortMonth, todayISO, 30);
      const inc60 = cohortIncomplete(cohortMonth, todayISO, 60);
      const inc90 = cohortIncomplete(cohortMonth, todayISO, 90);
      const r30 = retained(clients, 30);
      const r60 = retained(clients, 60);
      const r90 = retained(clients, 90);
      return {
        cohortMonth,
        size: clients.length,
        retained30: inc30 ? { count: null, bps: null } : r30,
        retained60: inc60 ? { count: null, bps: null } : r60,
        retained90: inc90 ? { count: null, bps: null } : r90,
        incomplete30: inc30,
        incomplete60: inc60,
        incomplete90: inc90,
      };
    });
}

export async function getPastDue(
  ctx: TenantContext,
  range?: ReportRange,
): Promise<{
  asOfISO: string;
  timezone: string;
  todayISO: string;
  pastDue: PastDueClient[];
}> {
  const effectiveRange: ReportRange = range ?? {
    fromISO: '1970-01-01',
    toISO: '1970-01-01',
    locationId: null,
  };
  const meta = await loadTenantMeta(ctx);
  const todayISO = todayInZone(meta.asOfISO, meta.timezone);
  const visits = await loadCompletedVisits(ctx, meta, effectiveRange);
  return {
    asOfISO: meta.asOfISO,
    timezone: meta.timezone,
    todayISO,
    pastDue: pastDueFor(visits, todayISO),
  };
}

export async function getClientReport(
  ctx: TenantContext,
  range: ReportRange,
): Promise<ClientReportResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const todayISO = todayInZone(meta.asOfISO, meta.timezone);
  const visits = await loadCompletedVisits(ctx, meta, range);
  const toExcl = toExclusiveISO(range);

  let newClients = 0;
  let returningClients = 0;
  let activeClients = 0;
  const medians: number[] = [];
  for (const client of visits) {
    const first = client.dates[0] as string;
    const inRange = client.dates.some(
      (date) => date >= range.fromISO && date < toExcl,
    );
    if (inRange) {
      activeClients += 1;
      if (first >= range.fromISO) {
        newClients += 1;
      } else {
        returningClients += 1;
      }
    }
    const median = medianIntervalDays(client.dates);
    if (median !== null) {
      medians.push(median);
    }
  }
  medians.sort((a, b) => a - b);
  const averageIntervalDays =
    medians.length === 0
      ? null
      : medians.length % 2 === 1
        ? (medians[Math.floor(medians.length / 2)] ?? null)
        : Number(
            roundHalfUpDiv(
              BigInt(medians[medians.length / 2 - 1] ?? 0) +
                BigInt(medians[medians.length / 2] ?? 0),
              2n,
            ),
          );

  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    todayISO,
    newClients,
    returningClients,
    activeClients,
    averageIntervalDays,
    cohorts: buildCohorts(visits, todayISO),
    pastDue: pastDueFor(visits, todayISO),
  };
}
