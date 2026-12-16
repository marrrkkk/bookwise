'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BarSeries, type BarPoint } from '@/components/reporting/BarSeries';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from './export-csv-button';
import {
  LocationSelect,
  type LocationOption,
} from '@/components/reporting/LocationSelect';
import { RangePicker, presetRange } from '@/components/reporting/RangePicker';
import { formatBps } from '@/components/reporting/format';
import { useReportUrl } from '@/components/reporting/use-report-url';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { formatMoney } from '@/lib/format/money';
import type { KpiSummary } from '@/lib/domain/reporting/insights';

// Insights summary (S12): 4 KPI cards with deltas vs the previous
// equal-length period (arrow + signed value, never colour-only), the
// revenue chart behind a View-as-table toggle, CSV exports, and links
// into the sub-reports carrying the same range. The server page loads
// the KPI summary + revenue series and shapes plain props; this island
// owns range/location navigation and the export buttons.

export interface InsightsClientProps {
  kpi: KpiSummary;
  previous: KpiSummary;
  currency: string;
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  revenueDefinition: string;
  points: BarPoint[];
  tableRows: Array<Array<ReactNode>>;
}

const SUB_REPORTS: Array<{ href: string; label: string }> = [
  { href: '/app/insights/revenue', label: 'Revenue' },
  { href: '/app/insights/occupancy', label: 'Occupancy' },
  { href: '/app/insights/funnel', label: 'Funnel' },
  { href: '/app/insights/clients', label: 'Clients' },
  { href: '/app/insights/staff', label: 'Staff' },
  { href: '/app/insights/payouts', label: 'Payouts' },
];

function pctDelta(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

function signedPct(delta: number): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  return `${sign}${Math.abs(delta).toFixed(1)}%`;
}

function KpiCard({
  title,
  value,
  delta,
  direction,
  testId,
}: {
  title: string;
  value: string;
  delta: string;
  direction: 'up' | 'down' | 'flat';
  testId?: string;
}) {
  const glyph = direction === 'up' ? '▲' : direction === 'down' ? '▼' : '—';
  const directionText =
    direction === 'up' ? 'up' : direction === 'down' ? 'down' : 'no change';
  return (
    <Card>
      <CardBody className="flex flex-col gap-1" data-testid={testId}>
        <span className="text-xs font-medium tracking-wide text-text-secondary uppercase">
          {title}
        </span>
        <span className="font-numeric text-2xl font-semibold text-text-primary">
          {value}
        </span>
        <span className="text-sm text-text-secondary">
          <span aria-hidden="true">{glyph} </span>
          <span className="sr-only">({directionText}) </span>
          {delta}
        </span>
      </CardBody>
    </Card>
  );
}

export function InsightsClient({
  kpi,
  previous,
  currency,
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  revenueDefinition,
  points,
  tableRows,
}: InsightsClientProps) {
  const { navigate } = useReportUrl(searchString);

  const revenueDelta = pctDelta(kpi.revenueMinor, previous.revenueMinor);
  const bookingsDelta = pctDelta(kpi.bookings, previous.bookings);
  const noShowDeltaPp = (kpi.noShowRateBps - previous.noShowRateBps) / 100;
  const newClientsDelta = kpi.newClients - previous.newClients;

  const subReportParams = new URLSearchParams();
  subReportParams.set('from', range.fromISO);
  subReportParams.set('to', range.toISO);
  if (loc) subReportParams.set('loc', loc);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <RangePicker
          value={range}
          timeZone={timeZone}
          onChange={(next) => navigate({ from: next.fromISO, to: next.toISO })}
        />
        <LocationSelect
          locations={locations}
          value={loc}
          onChange={(next) => navigate({ loc: next })}
        />
      </div>

      <p className="text-sm text-text-secondary">As of {asOfISO}</p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          testId="insights-kpi-revenue"
          title="Revenue booked"
          value={formatMoney(kpi.revenueMinor, currency)}
          delta={
            revenueDelta === null
              ? 'no previous-period figure'
              : `${signedPct(revenueDelta)} vs previous period`
          }
          direction={
            revenueDelta === null || revenueDelta === 0
              ? 'flat'
              : revenueDelta > 0
                ? 'up'
                : 'down'
          }
        />
        <KpiCard
          title="Bookings"
          value={String(kpi.bookings)}
          delta={
            bookingsDelta === null
              ? 'no previous-period figure'
              : `${signedPct(bookingsDelta)} vs previous period`
          }
          direction={
            bookingsDelta === null || bookingsDelta === 0
              ? 'flat'
              : bookingsDelta > 0
                ? 'up'
                : 'down'
          }
        />
        <KpiCard
          title="No-show rate"
          value={formatBps(kpi.noShowRateBps)}
          delta={`${noShowDeltaPp > 0 ? '+' : noShowDeltaPp < 0 ? '−' : ''}${Math.abs(noShowDeltaPp).toFixed(1)}pp vs previous period`}
          direction={
            noShowDeltaPp > 0 ? 'up' : noShowDeltaPp < 0 ? 'down' : 'flat'
          }
        />
        <KpiCard
          title="New clients"
          value={String(kpi.newClients)}
          delta={`${newClientsDelta > 0 ? '+' : newClientsDelta < 0 ? '−' : ''}${Math.abs(newClientsDelta)} vs previous period`}
          direction={
            newClientsDelta > 0 ? 'up' : newClientsDelta < 0 ? 'down' : 'flat'
          }
        />
      </div>

      {kpi.visitCount === 0 ? (
        <EmptyState
          title="No completed visits in this period."
          message="Try a longer range."
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const next = presetRange('90d', timeZone);
                navigate({ from: next.fromISO, to: next.toISO });
              }}
            >
              Last 90 days
            </Button>
          }
        />
      ) : null}

      <ChartCard
        name="insights-revenue"
        title="Revenue over time"
        definition={revenueDefinition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={['Bucket', 'Gross', 'Refunds', 'Net', 'Visits']}
            rows={tableRows}
          />
        }
      >
        <BarSeries
          points={points}
          formatValue={(value) => formatMoney(value, currency)}
        />
      </ChartCard>

      <div className="flex flex-wrap gap-2">
        <ExportCsvButton
          report="summary"
          range={{
            fromISO: range.fromISO,
            toISO: range.toISO,
            locationId: loc,
          }}
        />
        <ExportCsvButton
          report="revenue"
          range={{
            fromISO: range.fromISO,
            toISO: range.toISO,
            locationId: loc,
          }}
        />
      </div>

      <nav aria-label="Reports" className="flex flex-wrap gap-2">
        {SUB_REPORTS.map((report) => (
          <Button key={report.href} asChild variant="secondary" size="sm">
            <Link href={`${report.href}?${subReportParams.toString()}`}>
              {report.label}
            </Link>
          </Button>
        ))}
      </nav>
    </div>
  );
}
