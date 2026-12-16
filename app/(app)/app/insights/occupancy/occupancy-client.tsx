'use client';

import type { ReactNode } from 'react';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '@/components/reporting/ExportCsvButton';
import { HeatmapTable, type HeatmapRow } from '@/components/reporting/HeatmapTable';
import { LocationSelect, type LocationOption } from '@/components/reporting/LocationSelect';
import { RangePicker } from '@/components/reporting/RangePicker';
import { useReportUrl } from '@/components/reporting/use-report-url';

// Occupancy controls (§3.3): range/location navigation, the heatmap
// behind a toggle whose table is the per-staff summary. The heatmap
// itself carries its own adjacent data table (HeatmapTable).

export interface OccupancyClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  definition: string;
  columnLabels: string[];
  heatmapRows: HeatmapRow[];
  summaryRows: Array<Array<ReactNode>>;
}

export function OccupancyClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  definition,
  columnLabels,
  heatmapRows,
  summaryRows,
}: OccupancyClientProps) {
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
        name="occupancy"
        title="Occupancy by staff, day, and hour"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={[
              'Staff',
              'Occupancy',
              'Utilisation',
              'Available minutes',
              'Booked minutes',
            ]}
            rows={summaryRows}
          />
        }
      >
        <HeatmapTable
          rows={heatmapRows}
          columnLabels={columnLabels}
          caption="Occupancy percentage by staff member, day of week, and hour"
        />
      </ChartCard>

      <ExportCsvButton
        report="occupancy"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
      />
    </div>
  );
}
