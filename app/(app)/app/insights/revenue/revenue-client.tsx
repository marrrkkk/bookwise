'use client';

import type { ReactNode } from 'react';
import { BarSeries, type BarPoint } from '@/components/reporting/BarSeries';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '@/components/reporting/ExportCsvButton';
import { LocationSelect, type LocationOption } from '@/components/reporting/LocationSelect';
import { RangePicker, isLongRange } from '@/components/reporting/RangePicker';
import { useReportUrl } from '@/components/reporting/use-report-url';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatMoney } from '@/lib/format/money';
import type { ReportGranularity, ReportSplitBy } from '../search-params';

// Revenue controls (§3.2): day/week/month segmented granularity, split
// select, range/location navigation, chart+table, CSV export. A custom
// range over 2 years auto-switches to monthly grouping (the picker
// warns; the note travels with the URL, not just the warning text).

export interface RevenueClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  granularity: ReportGranularity;
  splitBy: ReportSplitBy;
  currency: string;
  asOfISO: string;
  definition: string;
  points: BarPoint[];
  tableRows: Array<Array<ReactNode>>;
  totals: {
    grossMinor: number;
    refundsMinor: number;
    netMinor: number;
    visitCount: number;
  };
}

export function RevenueClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  granularity,
  splitBy,
  currency,
  asOfISO,
  definition,
  points,
  tableRows,
  totals,
}: RevenueClientProps) {
  const { navigate } = useReportUrl(searchString);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <RangePicker
          value={range}
          timeZone={timeZone}
          onChange={(next) =>
            navigate({
              from: next.fromISO,
              to: next.toISO,
              ...(isLongRange(next.fromISO, next.toISO)
                ? { granularity: 'month' }
                : {}),
            })
          }
        />
        <LocationSelect
          locations={locations}
          value={loc}
          onChange={(next) => navigate({ loc: next })}
        />
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <Tabs
          value={granularity}
          onValueChange={(value) => navigate({ granularity: value })}
        >
          <TabsList variant="segmented" aria-label="Granularity">
            <TabsTrigger variant="segmented" value="day">
              Day
            </TabsTrigger>
            <TabsTrigger variant="segmented" value="week">
              Week
            </TabsTrigger>
            <TabsTrigger variant="segmented" value="month">
              Month
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Field id="revenue-split" label="Split by">
          <Select
            aria-label="Split by"
            value={splitBy}
            onChange={(event) => navigate({ split: event.target.value })}
          >
            <option value="none">None</option>
            <option value="service">Service</option>
            <option value="staff">Staff</option>
            <option value="location">Location</option>
          </Select>
        </Field>
      </div>

      <p className="font-numeric text-sm text-text-secondary">
        Gross {formatMoney(totals.grossMinor, currency)} · Refunds{' '}
        {formatMoney(totals.refundsMinor, currency)} · Net{' '}
        {formatMoney(totals.netMinor, currency)} · {totals.visitCount} visits
      </p>

      <ChartCard
        name="revenue"
        title="Revenue over time"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={['Bucket', 'Split', 'Gross', 'Refunds', 'Net', 'Visits']}
            rows={tableRows}
          />
        }
      >
        <BarSeries
          points={points}
          formatValue={(value) => formatMoney(value, currency)}
        />
      </ChartCard>

      <ExportCsvButton
        report="revenue"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
        granularity={granularity}
        splitBy={splitBy}
      />
    </div>
  );
}
