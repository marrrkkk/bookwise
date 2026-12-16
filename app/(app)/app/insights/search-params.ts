import { Temporal } from 'temporal-polyfill';
import {
  loadBusinessSettingsPageData,
  loadLocationsPageData,
} from '@/lib/actions/handlers';
import { metricById } from '@/lib/domain/reporting/metrics';
import type { ReportRange } from '@/lib/domain/reporting/shared';

// Shared ?from=&to=&loc=&granularity=&split= parsing for the insights
// screens (server-only). Defaults: last 30 days including today in the
// tenant timezone (the page resolves the zone from tenant settings;
// every loader returns the same zone in its meta). Invalid dates,
// unknown locations and unknown enum values fall back to the defaults
// instead of reaching the loaders raw — loadInsightsData re-validates
// at its boundary either way.

export type ReportGranularity = 'day' | 'week' | 'month';
export type ReportSplitBy = 'none' | 'service' | 'staff' | 'location';

export interface ParsedReportParams {
  range: ReportRange;
  granularity: ReportGranularity;
  splitBy: ReportSplitBy;
  loc: string | null;
}

type RawParams = Record<string, string | string[] | undefined>;

const GRANULARITIES: ReportGranularity[] = ['day', 'week', 'month'];
const SPLITS: ReportSplitBy[] = ['none', 'service', 'staff', 'location'];

export function validPlainDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  try {
    return Temporal.PlainDate.from(value).toString();
  } catch {
    return null;
  }
}

/** Last 30 days including today, in the given timezone. */
export function defaultRange(timeZone: string): ReportRange {
  const today = Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate();
  return {
    fromISO: today.subtract({ days: 29 }).toString(),
    toISO: today.toString(),
    locationId: null,
  };
}

export function parseReportParams(
  params: RawParams,
  opts: { timeZone: string; locationIds: string[] },
): ParsedReportParams {
  const from = validPlainDate(params.from);
  const to = validPlainDate(params.to);
  const range: ReportRange =
    from && to && Temporal.PlainDate.compare(from, to) <= 0
      ? { fromISO: from, toISO: to, locationId: null }
      : defaultRange(opts.timeZone);
  const loc =
    typeof params.loc === 'string' && opts.locationIds.includes(params.loc)
      ? params.loc
      : null;
  range.locationId = loc;

  const granularityRaw = typeof params.granularity === 'string' ? params.granularity : null;
  const granularity: ReportGranularity =
    granularityRaw && (GRANULARITIES as string[]).includes(granularityRaw)
      ? (granularityRaw as ReportGranularity)
      : 'day';
  const splitRaw = typeof params.split === 'string' ? params.split : null;
  const splitBy: ReportSplitBy =
    splitRaw && (SPLITS as string[]).includes(splitRaw)
      ? (splitRaw as ReportSplitBy)
      : 'none';

  return { range, granularity, splitBy, loc };
}

/** Serialized params for the client wrappers' URL navigation. */
export function searchStringOf(params: RawParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value !== '') {
      search.set(key, value);
    }
  }
  return search.toString();
}

export interface ReportShell {
  timeZone: string;
  locations: Array<{ id: string; name: string }>;
}

// Tenant timezone + location options for every insights page. The
// timezone comes from the same tenants row the loaders bucket by
// (loadTenantMeta), read here through the settings loader the clients
// page already uses, so the default range can be computed before the
// first loader call. Failures fall back to the viewer zone / no
// locations rather than blanking the page.
export async function loadReportShell(): Promise<ReportShell> {
  const [settingsData, locationsData] = await Promise.all([
    loadBusinessSettingsPageData().catch(() => null),
    loadLocationsPageData().catch(() => null),
  ]);
  return {
    timeZone:
      settingsData?.settings?.timezone ?? Temporal.Now.timeZoneId(),
    locations: (locationsData?.locations ?? []).map((location) => ({
      id: location.id,
      name: location.name,
    })),
  };
}

/** Catalogue definition text for a metric id ("" when unknown). */
export function definitionFor(id: string): string {
  return metricById(id)?.definition ?? '';
}
