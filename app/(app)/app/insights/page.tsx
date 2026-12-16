import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { KpiResult } from '@/lib/domain/reporting/insights';
import type { RevenueSeriesResult } from '@/lib/domain/reporting/series';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatMoney } from '@/lib/format/money';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../guard';
import { InsightsClient } from './insights-client';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from './search-params';

// Insights summary (S12): server page parses ?from=&to=&loc= (default
// last 30 days incl. today in the tenant timezone), loads the KPI
// summary + revenue series through loadInsightsData, and hands plain
// shaped props to the client island.

export default async function InsightsPage({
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

  let summary: KpiResult | null = null;
  let series: RevenueSeriesResult | null = null;
  try {
    const summaryPage = await loadInsightsData(
      {},
      {
        report: 'summary',
        range: parsed.range,
      },
    );
    summary = summaryPage.data as KpiResult;
    const revenuePage = await loadInsightsData(
      {},
      {
        report: 'revenue',
        range: parsed.range,
        granularity: parsed.granularity,
        splitBy: 'none',
      },
    );
    const revenueData = revenuePage.data as {
      series: RevenueSeriesResult;
    };
    series = revenueData.series;
  } catch {
    summary = null;
    series = null;
  }

  if (summary === null || series === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load insights</Alert>
        <Button asChild variant="secondary">
          <Link href="/app/insights">Try again</Link>
        </Button>
      </div>
    );
  }

  const currency = summary.currency;
  const points = series.points.map((point) => ({
    label: point.bucketISO,
    value: point.totalMinor,
    sub: point.label ?? undefined,
  }));
  const tableRows = series.points.map((point) => [
    point.bucketISO,
    formatMoney(point.totalMinor, currency),
    point.refundsMinor === null
      ? '—'
      : formatMoney(point.refundsMinor, currency),
    point.netMinor === null ? '—' : formatMoney(point.netMinor, currency),
    point.visits,
  ]);

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Insights"
        description="Revenue, bookings, no-shows, and new clients for the selected period."
      />
      <InsightsClient
        kpi={summary.kpi}
        previous={summary.previous}
        currency={currency}
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={summary.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={summary.asOfISO}
        revenueDefinition={definitionFor('M7')}
        points={points}
        tableRows={tableRows}
      />
    </div>
  );
}
