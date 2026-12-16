import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { ClientReportResult } from '@/lib/domain/reporting/clients';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatBps } from '@/components/reporting/format';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from '../search-params';
import { ClientsClient } from './clients-client';

// Clients report (§3.5): new vs returning, retention cohorts (an
// incomplete cohort shows '—', never 0% — R9), average interval, and
// the past-due list (C17). Server shapes every table from the one
// loader result; the client island owns navigation + Book links.

function retentionCell(retained: {
  count: number | null;
  bps: number | null;
}): string {
  if (retained.bps === null || retained.count === null) {
    return '—';
  }
  return `${formatBps(retained.bps)} · ${retained.count}`;
}

export default async function ClientsPage({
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

  let result: ClientReportResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'clients',
        range: parsed.range,
      },
    );
    result = page.data as ClientReportResult;
  } catch {
    result = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (result === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load clients</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const summaryRows = [
    ['New clients', result.newClients],
    ['Returning clients', result.returningClients],
    ['Active clients', result.activeClients],
    [
      'Average interval (days)',
      result.averageIntervalDays === null ? '—' : result.averageIntervalDays,
    ],
  ];
  const cohortRows = result.cohorts.map((cohort) => [
    cohort.cohortMonth,
    cohort.size,
    retentionCell(cohort.retained30),
    retentionCell(cohort.retained60),
    retentionCell(cohort.retained90),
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
        title="Clients"
        description="New and returning clients, retention, and clients who are past due a visit."
      />
      <ClientsClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={result.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={result.asOfISO}
        definition={definitionFor('M21')}
        pastDueDefinition={definitionFor('M24')}
        summary={{
          newClients: result.newClients,
          returningClients: result.returningClients,
          activeClients: result.activeClients,
          averageIntervalDays: result.averageIntervalDays,
        }}
        summaryRows={summaryRows}
        cohortRows={cohortRows}
        pastDue={result.pastDue}
      />
    </div>
  );
}
