import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { StaffReportResult } from '@/lib/domain/reporting/staff';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatBps } from '@/components/reporting/format';
import { formatMoney } from '@/lib/format/money';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from '../search-params';
import { StaffClient } from './staff-client';

// Staff report (§3.6): per-person completed, revenue, occupancy,
// utilisation, no-show rate, average value. Deactivated members keep
// their historical row (R8), marked in the name cell. Commission (M28)
// has no rate source yet, so the definition footnote says so instead
// of showing a column of invented zeros on screen (the CSV carries
// the column for shape parity).

export default async function StaffPage({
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

  let result: StaffReportResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'staff',
        range: parsed.range,
      },
    );
    result = page.data as StaffReportResult;
  } catch {
    result = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (result === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load the staff report</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const currency = result.currency;
  const points = result.staff.map((row) => ({
    label: row.label,
    value: row.revenueMinor,
  }));
  const tableRows = result.staff.map((row) => [
    row.isDeactivated ? `${row.label} (deactivated)` : row.label,
    row.completed,
    formatMoney(row.revenueMinor, currency),
    formatBps(row.occupancyBps),
    formatBps(row.utilisationBps),
    formatBps(row.noShowRateBps),
    formatMoney(row.averageValueMinor, currency),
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
        title="Staff"
        description="Completed visits, revenue, and occupancy per team member."
      />
      <StaffClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={result.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={result.asOfISO}
        definition={`${definitionFor('M15')} Commission is 0 until a commission rate exists (M28).`.trim()}
        currency={currency}
        points={points}
        tableRows={tableRows}
      />
    </div>
  );
}
