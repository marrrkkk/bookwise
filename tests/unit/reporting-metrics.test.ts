// Phase 10 Task R1: rep-16 (catalogue completeness — one definition per
// metric, M1–M30) and rep-17 (snapshot-only metric SQL) static legs.
// Percent guards below are pure string-shape checks on the SQL fragments;
// the numeric legs (R6 denominator, R7 timezone bucketing) run against a
// real database in the R2 integration suite.
import { describe, expect, it } from 'vitest';
import {
  METRICS,
  METRIC_SQL,
  metricById,
  type MetricUnit,
} from '../../lib/domain/reporting/metrics';

const EXPECTED_IDS = Array.from({ length: 30 }, (_, i) => `M${i + 1}`);

const ALLOWED_UNITS: readonly MetricUnit[] = [
  'minor',
  'count',
  'percent',
  'minutes',
  'decimal',
];

describe('rep-16 metric catalogue completeness', () => {
  it('catalogue holds exactly M1–M30, in order, with valid metadata', () => {
    expect(METRICS).toHaveLength(30);
    expect(METRICS.map((metric) => metric.id)).toEqual(EXPECTED_IDS);
    for (const metric of METRICS) {
      expect(metric.name.trim(), `${metric.id} name`).not.toBe('');
      expect(metric.definition.trim(), `${metric.id} definition`).not.toBe('');
      expect(ALLOWED_UNITS, `${metric.id} unit`).toContain(metric.unit);
    }
  });

  it('metricById resolves every catalogue id and null for unknown ids', () => {
    for (const metric of METRICS) {
      expect(metricById(metric.id)).toBe(metric);
    }
    expect(metricById('M31')).toBeNull();
    expect(metricById('')).toBeNull();
    expect(metricById('m7')).toBeNull();
  });

  it('every catalogue id has a METRIC_SQL fragment, and no extras', () => {
    const byNumber = (a: string, b: string) =>
      Number(a.slice(1)) - Number(b.slice(1));
    expect(Object.keys(METRIC_SQL).sort(byNumber)).toEqual(
      [...EXPECTED_IDS].sort(byNumber),
    );
    for (const id of EXPECTED_IDS) {
      const fragment = METRIC_SQL[id];
      expect(fragment, `${id} fragment`).toBeTypeOf('string');
      expect(fragment?.trim(), `${id} fragment non-empty`).not.toBe('');
    }
  });

  it('only M26/M27/M28 carry a deferredNote, with the documented stubs', () => {
    const deferred = METRICS.filter(
      (metric) => metric.deferredNote !== undefined,
    );
    expect(deferred.map((metric) => metric.id)).toEqual(['M26', 'M27', 'M28']);
    expect(metricById('M26')?.deferredNote).toBe(
      'Available Phase 11 (gift cards)',
    );
    expect(metricById('M27')?.deferredNote).toBe(
      'Available Phase 11 (packages)',
    );
    expect(metricById('M28')?.deferredNote).toBe(
      'No commission config in schema yet',
    );
    expect(METRIC_SQL.M26).toMatch(/select null::bigint as value/i);
    expect(METRIC_SQL.M27).toMatch(/select null::bigint as value/i);
    expect(METRIC_SQL.M28).toMatch(/select 0::bigint as value/i);
  });

  it('computable fragments take the standard $1 tenant param', () => {
    for (const metric of METRICS) {
      if (metric.deferredNote !== undefined) {
        continue;
      }
      expect(METRIC_SQL[metric.id], `${metric.id} uses $1`).toContain(
        '$1::uuid',
      );
    }
    // Windowed metrics take $2/$3 (and $4 location); M23 is all-time and
    // M24 is as-of $3 by definition — pinned here so the catalogue cannot
    // silently drift from the documented param contract.
    expect(METRIC_SQL.M7).toContain('$2::date');
    expect(METRIC_SQL.M7).toContain('$3::date');
    expect(METRIC_SQL.M7).toContain('$4::uuid');
    expect(METRIC_SQL.M23).not.toContain('$2::date');
    expect(METRIC_SQL.M24).toContain('$3::date');
    expect(METRIC_SQL.M24).not.toContain('$2::date');
  });
});

describe('rep-17 snapshot-only metric SQL', () => {
  const allSql = Object.values(METRIC_SQL).join('\n').toLowerCase();
  // Current-field patterns a metric must never read (07-reporting §1.4):
  // prices, names and durations come from visit/appointment snapshots,
  // never from the live catalogue rows. `public.services` is banned
  // outright — no fragment joins the current services table at all.
  const FORBIDDEN = [
    'services.price_minor',
    'services.name',
    'services.duration_minutes',
    'clients.first_name',
    'public.services',
  ] as const;

  it('no fragment references a forbidden current field', () => {
    for (const banned of FORBIDDEN) {
      expect(allSql, `fragment SQL must not contain ${banned}`).not.toContain(
        banned,
      );
    }
  });

  it('revenue fragments read visit snapshots, bucketed by finalised_at', () => {
    expect(METRIC_SQL.M7).toMatch(/sum\(v\.total_minor\)/);
    expect(METRIC_SQL.M7).toContain(
      "v.status in ('finalised', 'partially_refunded', 'refunded')",
    );
    expect(METRIC_SQL.M7).toContain('v.finalised_at at time zone t.timezone');
    expect(METRIC_SQL.M9).toContain('public.visit_lines l');
    expect(METRIC_SQL.M9).toContain('sum(l.amount_minor)');
    expect(METRIC_SQL.M15).toContain('a.duration_minutes');
  });
});

describe('percent fragments: basis points with zero-denominator guards', () => {
  it('M5 no-show rate excludes cancellations and guards (completed + no_shows)', () => {
    const sql = METRIC_SQL.M5 ?? '';
    expect(sql).toMatch(/case when \(completed \+ no_shows\) = 0/);
    expect(sql).toContain('round(no_shows::numeric * 10000');
    expect(sql).not.toContain('cancelled');
    expect(sql).toContain("a.status = 'no_show'");
  });

  it('M6 cancellation rate guards its three-count denominator', () => {
    expect(METRIC_SQL.M6).toMatch(
      /case when \(completed \+ cancellations \+ no_shows\) = 0/,
    );
  });

  it('M14 average visit value and funnel rates guard zero denominators', () => {
    expect(METRIC_SQL.M14).toMatch(/case when visit_count = 0/);
    expect(METRIC_SQL.M17).toMatch(/case when slots_offered = 0/);
    expect(METRIC_SQL.M18).toMatch(/case when viewed = 0/);
  });

  it('M15/M16 fragments return minutes numerators, never available minutes', () => {
    expect(METRIC_SQL.M15).toContain('as booked_minutes');
    expect(METRIC_SQL.M16).toContain('a.buffer_before_minutes');
    expect(METRIC_SQL.M16).toContain('a.buffer_after_minutes');
    expect(METRIC_SQL.M16).toContain('as occupied_minutes');
    expect(METRIC_SQL.M15).not.toContain('available_minutes');
    expect(METRIC_SQL.M16).not.toContain('available_minutes');
    expect(metricById('M15')?.unit).toBe('minutes');
    expect(metricById('M16')?.unit).toBe('minutes');
  });

  it('M21 returns all three retention horizons as extra columns', () => {
    const sql = METRIC_SQL.M21 ?? '';
    expect(sql).toContain('as retained_30_bps');
    expect(sql).toContain('as retained_60_bps');
    expect(sql).toContain('as retained_90_bps');
    expect(sql).toContain("interval '30 days'");
    expect(sql).toContain("interval '90 days'");
  });
});
