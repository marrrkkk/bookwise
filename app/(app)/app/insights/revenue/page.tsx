import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { RevenueReportResult } from '@/lib/domain/reporting/revenue';
import type { RevenueSeriesResult } from '@/lib/domain/reporting/series';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatMoney } from '@/lib/format/money';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from '../search-params';
import { RevenueClient } from './revenue-client';

// Revenue report (§3.2): server loads {report, series} for the URL
// granularity/split and shapes points + table rows from the same
// series points (R13 parity).

export default async function RevenuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  if (!canAccess(role, 'insights')) {
    return (
      <EmptyState
        title="You don't have access to insights"
        message="Ask an owner if you need a change."
      />
    );
  }

  const params = await searchParams;
  const shell = await loadReportShell();
  const parsed = parseReportParams(params, {
    timeZone: shell.timeZone,
    locationIds: shell.locations.map((location) => location.id),
  });

  let report: RevenueReportResult | null = null;
  let series: RevenueSeriesResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'revenue',
        range: parsed.range,
        granularity: parsed.granularity,
        splitBy: parsed.splitBy,
      },
    );
    const data = page.data as {
      report: RevenueReportResult;
      series: RevenueSeriesResult;
    };
    report = data.report;
    series = data.series;
  } catch {
    report = null;
    series = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (report === null || series === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load revenue</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const currency = series.currency;
  const points = series.points.map((point) => ({
    label: point.bucketISO,
    value: point.totalMinor,
    sub: point.label ?? undefined,
  }));
  const tableRows = series.points.map((point) => [
    point.bucketISO,
    point.label ?? '—',
    formatMoney(point.totalMinor, currency),
    point.refundsMinor === null
      ? '—'
      : formatMoney(point.refundsMinor, currency),
    point.netMinor === null ? '—' : formatMoney(point.netMinor, currency),
    point.visits,
  ]);

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <p>
        <Link
          href={backHref}
          className="text-sm text-text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          Back to insights
        </Link>
      </p>
      <PageHeader
        title="Revenue"
        description="Booked revenue over time, split by service, staff, or location."
      />
      <RevenueClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={series.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        granularity={parsed.granularity}
        splitBy={parsed.splitBy}
        currency={currency}
        asOfISO={series.asOfISO}
        definition={definitionFor('M7')}
        points={points}
        tableRows={tableRows}
        totals={{
          grossMinor: report.grossMinor,
          refundsMinor: report.refundsMinor,
          netMinor: report.netMinor,
          visitCount: report.visitCount,
        }}
      />
    </div>
  );
}
