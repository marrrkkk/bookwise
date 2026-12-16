'use client';

import type { ReactNode } from 'react';
import { BarSeries, type BarPoint } from '@/components/reporting/BarSeries';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '@/components/reporting/ExportCsvButton';
import { LocationSelect, type LocationOption } from '@/components/reporting/LocationSelect';
import { RangePicker } from '@/components/reporting/RangePicker';
import { useReportUrl } from '@/components/reporting/use-report-url';
import { formatMoney } from '@/lib/format/money';

// Staff controls (§3.6): range/location navigation, revenue-per-staff
// bars behind a toggle with the full per-staff table, CSV export.

export interface StaffClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  definition: string;
  currency: string;
  points: BarPoint[];
  tableRows: Array<Array<ReactNode>>;
}

export function StaffClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  definition,
  currency,
  points,
  tableRows,
}: StaffClientProps) {
  const { navigate } = useReportUrl(searchString);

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

      <ChartCard
        name="staff"
        title="Revenue by staff member"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={[
              'Staff',
              'Completed',
              'Revenue',
              'Occupancy',
              'Utilisation',
              'No-show rate',
              'Average value',
            ]}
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
        report="staff"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
      />
    </div>
  );
}
