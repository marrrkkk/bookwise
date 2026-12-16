import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { OccupancyResult } from '@/lib/domain/reporting/occupancy';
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
import { OccupancyClient } from './occupancy-client';

// Occupancy (§3.3): staff × day-of-week × hour heatmap. Server shapes a
// rectangular grid (union of hours, Sun–Sat rows per staff in the
// loader's cell order flattened to dow-major columns); cells with no
// available minutes show '—', never a fake 0%.

const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default async function OccupancyPage({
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

  let result: OccupancyResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'occupancy',
        range: parsed.range,
      },
    );
    result = page.data as OccupancyResult;
  } catch {
    result = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (result === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load occupancy</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const hours = [
    ...new Set(
      result.staff.flatMap((row) => row.cells.map((cell) => cell.hour)),
    ),
  ].sort((a, b) => a - b);
  const columnLabels: string[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    for (const hour of hours) {
      columnLabels.push(
        `${DOW_LABELS[dow]} ${String(hour).padStart(2, '0')}:00`,
      );
    }
  }
  const heatmapRows = result.staff.map((row) => {
    const byKey = new Map(
      row.cells.map((cell) => [`${cell.dow}|${cell.hour}`, cell]),
    );
    const cells: Array<{ value: number; label: string }> = [];
    for (let dow = 0; dow < 7; dow += 1) {
      for (const hour of hours) {
        const cell = byKey.get(`${dow}|${hour}`);
        cells.push({
          value: cell?.occupancyBps ?? 0,
          label:
            cell && cell.availableMinutes > 0
              ? formatBps(cell.occupancyBps)
              : '—',
        });
      }
    }
    return { label: row.label, cells };
  });

  const summaryRows = result.staff.map((row) => [
    row.label,
    formatBps(row.occupancyBps),
    formatBps(row.utilisationBps),
    row.availableMinutes,
    row.bookedMinutes,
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
        title="Occupancy"
        description="How full each staff member's available time is, by day and hour."
      />
      <OccupancyClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={result.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={result.asOfISO}
        definition={`${definitionFor('M15')} ${definitionFor('M16')}`.trim()}
        columnLabels={columnLabels}
        heatmapRows={heatmapRows}
        summaryRows={summaryRows}
      />
    </div>
  );
}
