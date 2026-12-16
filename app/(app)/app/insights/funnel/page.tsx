import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { FunnelResult } from '@/lib/domain/reporting/funnel';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatBps, formatCount } from '@/components/reporting/format';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from '../search-params';
import { FunnelClient } from './funnel-client';

// Booking funnel (§3.4): server shapes steps (conversion from the
// previous step in percent) and the counts table from the same loader
// rows; the interpretation sentence is the loader's computed text.

export default async function FunnelPage({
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

  let result: FunnelResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'funnel',
        range: parsed.range,
      },
    );
    result = page.data as FunnelResult;
  } catch {
    result = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (result === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load the booking funnel</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const steps = result.steps.map((step) => ({
    label: step.label,
    count: step.count,
    conversionFromPrevPct:
      step.stepConversionBps === null ? null : step.stepConversionBps / 100,
  }));
  const tableRows = result.steps.map((step) => [
    step.label,
    step.count,
    formatBps(step.shareBps),
    step.stepConversionBps === null
      ? '—'
      : `${(step.stepConversionBps / 100).toFixed(1)}%`,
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
        title="Booking funnel"
        description="From booking-page view to confirmed booking, step by step."
      />
      <FunnelClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={result.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={result.asOfISO}
        definition={definitionFor('M18')}
        steps={steps}
        interpretation={result.interpretation}
        tableRows={tableRows}
        sideNote={`Slot lost: ${formatCount(result.slotLost)} · Booking failed: ${formatCount(result.bookingFailed)} · Overall conversion: ${formatBps(result.conversionBps)}`}
      />
    </div>
  );
}
