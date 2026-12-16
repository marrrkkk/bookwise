import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../tenancy/context';
import { NotFoundError } from '../tenancy/errors';
import { roundHalfUpDiv } from '../money/round';
import { METRIC_SQL } from './metrics';

// PINNED R1 CONTRACT (Task R1, parallel — controller reconciles at proof
// if the shipped file deviates): metrics.ts exports
//   METRIC_SQL: Record<string, string>
// one single-statement SELECT per metric returning one row with column
// `value` (numeric; percent = bps integer), params
//   $1 tenant_id uuid, $2 date_from date, $3 date_to date (EXCLUSIVE),
//   $4 location_id uuid | null
// keyed by blueprint metric id ('M7', ...). runMetricValue below probes
// the id and its lowercase form; a missing key returns null and the
// loader's own fallback SQL (same blueprint definition) is used instead.
// ASSUMPTION (flagged for reconciliation): fragments read BASE tables
// (visits/appointments), not the MVs, so they are correct for today too.

// A reporting range: plain dates in the tenant timezone (or the
// location's, where a screen is per-location), inclusive at both ends.
// Loaders convert toISO to the exclusive bound ($3 / `< toExcl`) once.
export interface ReportRange {
  fromISO: string;
  toISO: string;
  locationId?: string | null;
  granularity?: 'day' | 'week' | 'month';
}

export const UTC_TEXT_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS"Z"';
const PLAIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function plainDate(value: string): Temporal.PlainDate {
  if (!PLAIN_DATE_RE.test(value)) {
    throw new RangeError(`report range date must be YYYY-MM-DD: ${value}`);
  }
  return Temporal.PlainDate.from(value);
}

// Inclusive day count; throws (Temporal) on malformed dates and when
// from > to via the caller's compare. Ranges are validated again at the
// handler boundary (zod) — this is the domain's own guard.
export function rangeInclusiveDays(range: ReportRange): number {
  const from = plainDate(range.fromISO);
  const to = plainDate(range.toISO);
  if (Temporal.PlainDate.compare(from, to) > 0) {
    throw new RangeError('report range start must be on or before its end');
  }
  return to.since(from, { largestUnit: 'days' }).days + 1;
}

export function toExclusiveISO(range: ReportRange): string {
  return plainDate(range.toISO).add({ days: 1 }).toString();
}

// The equal-length period immediately before `range` (KPI deltas, §3.1).
export function previousRange(range: ReportRange): ReportRange {
  const days = rangeInclusiveDays(range);
  const prevTo = plainDate(range.fromISO).subtract({ days: 1 });
  const prevFrom = prevTo.subtract({ days: days - 1 });
  return {
    fromISO: prevFrom.toString(),
    toISO: prevTo.toString(),
    locationId: range.locationId ?? null,
  };
}

// Every plain date in [fromISO, toISO] inclusive (occupancy
// materialisation iterates staff x dates).
export function plainDatesBetween(fromISO: string, toISO: string): string[] {
  const dates: string[] = [];
  let current = plainDate(fromISO);
  const last = plainDate(toISO);
  while (Temporal.PlainDate.compare(current, last) <= 0) {
    dates.push(current.toString());
    current = current.add({ days: 1 });
  }
  return dates;
}

export function todayInZone(asOfISO: string, timeZone: string): string {
  return Temporal.Instant.from(asOfISO)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}

// Integer-share helper (reporting §1.3): percent from integers, rounded
// once, half-up via the money module. 0 denominator => 0 bps (callers
// that must distinguish "no data" read the raw counts alongside).
export function bpsOf(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }
  return Number(
    roundHalfUpDiv(BigInt(numerator) * 10000n, BigInt(denominator)),
  );
}

// Rounded average of integer minor/count (money rounding rules).
export function roundAverage(total: number, count: number): number {
  if (count <= 0) {
    return 0;
  }
  return Number(roundHalfUpDiv(BigInt(total), BigInt(count)));
}

// PG int8/numeric arrive as strings (or numbers/bigints) over postgres.js.
export function num(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'number') {
    return value;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface TenantReportMeta {
  timezone: string;
  currency: string;
  // DB now() from the same statement that read the tenant row — every
  // figure in a report carries this asOf (reporting §1.2). It is the
  // live-clock marker, NOT the MV refresh stamp; the MV refresh marker
  // lives in reporting_meta (written by reports.refresh) and R3 may
  // surface it separately.
  asOfISO: string;
}

// The structural subset every loader needs. TenantContext satisfies
// it; the privileged funnel/MV paths (0043: MVs, client_stats,
// booking_funnel_events and reporting_meta are revoked from
// anon/authenticated — privileged executor only, per R1 A2/A3) pass a
// synthesized {tenantId, db} on the direct pool instead. Tenant
// pinning stays in every statement either way.
export interface ReportDbContext {
  tenantId: string;
  db: Tx;
}

export type PrivilegedRunner = <T>(
  fn: (ctx: ReportDbContext) => Promise<T>,
) => Promise<T>;

export async function loadTenantMeta(
  ctx: ReportDbContext,
): Promise<TenantReportMeta> {
  const rows = (await ctx.db.execute(sql`
    select timezone, currency::text as currency,
           to_char(now() at time zone 'UTC', ${UTC_TEXT_FORMAT}) as now_iso
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    timezone: string;
    currency: string;
    now_iso: string;
  }>;
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Workspace not found.');
  }
  return {
    timezone: row.timezone,
    currency: row.currency.trim(),
    asOfISO: row.now_iso,
  };
}

// ---------------------------------------------------------------------
// METRIC_SQL execution.
//
// Drizzle's sql`` template cannot bind a fragment's positional $1..$4
// params (sql.raw inlines text verbatim), so the fragment runs through
// the postgres.js `unsafe` on the SAME connection the transaction
// holds: the transactional client reachable as (tx).session.client in
// drizzle-orm/postgres-js, falling back to (tx).$client / a tx-level
// unsafe when that shape differs. unsafe binds params server-side —
// the fragment text itself is a code constant from metrics.ts, never
// caller input. If no unsafe-bearing client is reachable (driver shape
// change), params are inlined instead after strict validation (uuid /
// plain-date shapes only, quotes doubled) — same statement, no binding.
type UnsafeClient = {
  unsafe: (query: string, params?: unknown[]) => Promise<unknown>;
};

function findUnsafeClient(db: unknown): UnsafeClient | null {
  const root = db as {
    session?: { client?: { unsafe?: unknown } };
    $client?: { unsafe?: unknown };
    unsafe?: unknown;
  };
  const candidates: unknown[] = [
    root.session?.client?.unsafe,
    root.$client?.unsafe,
    root.unsafe,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'function') {
      return {
        unsafe: candidate.bind(
          candidate === root.unsafe
            ? root
            : ((root.session?.client ?? root.$client) as object),
        ) as UnsafeClient['unsafe'],
      };
    }
  }
  return null;
}

function sqlLiteral(param: string | null): string {
  if (param === null) {
    return 'null';
  }
  return `'${param.replace(/'/g, "''")}'`;
}

// Validates the pinned $1..$4 param shapes before any literal inlining.
function validateLiteralParams(params: readonly (string | null)[]): void {
  const [tenantId, fromISO, toISO, locationId] = params;
  if (!tenantId || !UUID_RE.test(tenantId)) {
    throw new RangeError('runMetricSql: $1 must be a tenant uuid');
  }
  if (!fromISO || !PLAIN_DATE_RE.test(fromISO)) {
    throw new RangeError('runMetricSql: $2 must be a plain date');
  }
  if (!toISO || !PLAIN_DATE_RE.test(toISO)) {
    throw new RangeError('runMetricSql: $3 must be a plain date');
  }
  if (
    locationId !== null &&
    locationId !== undefined &&
    !UUID_RE.test(locationId)
  ) {
    throw new RangeError('runMetricSql: $4 must be a location uuid or null');
  }
}

export async function runMetricSql(
  ctx: ReportDbContext,
  fragment: string,
  params: readonly (string | null)[],
): Promise<Array<Record<string, unknown>>> {
  const client = findUnsafeClient(ctx.db);
  if (client) {
    const rows = (await client.unsafe(fragment, [...params])) as Array<
      Record<string, unknown>
    >;
    return [...rows];
  }
  // Fallback (see header): inline validated literals, highest $n first
  // so $1 replacements cannot be re-matched. $10+ cannot occur under
  // the pinned 4-param contract.
  validateLiteralParams(params);
  let text = fragment;
  for (let index = params.length; index >= 1; index -= 1) {
    text = text.split(`$${index}`).join(sqlLiteral(params[index - 1] ?? null));
  }
  const rows = (await ctx.db.execute(sql.raw(text))) as unknown as Array<
    Record<string, unknown>
  >;
  return [...rows];
}

// One metric by blueprint id ('M7', ...) via the catalogue fragment.
// Returns null when the catalogue has no fragment for the id (loader
// fallbacks cover that); a fragment row with a null `value` reads as 0
// (R1 percent fragments return null on a zero denominator — loaders
// surface that as 0 bps alongside the raw counts; flagged deviation).
// Percent fragments return bps integers per the pinned contract.
export async function runMetricValue(
  ctx: ReportDbContext,
  metricId: string,
  range: ReportRange,
): Promise<number | null> {
  const fragment = METRIC_SQL[metricId] ?? METRIC_SQL[metricId.toLowerCase()];
  if (!fragment) {
    return null;
  }
  const rows = await runMetricSql(ctx, fragment, [
    ctx.tenantId,
    range.fromISO,
    toExclusiveISO(range),
    range.locationId ?? null,
  ]);
  return num(rows[0]?.value);
}
