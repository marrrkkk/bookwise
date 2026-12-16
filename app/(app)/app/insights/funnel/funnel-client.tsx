'use client';

import type { ReactNode } from 'react';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '@/components/reporting/ExportCsvButton';
import { FunnelSteps, type FunnelStepView } from '@/components/reporting/FunnelSteps';
import { LocationSelect, type LocationOption } from '@/components/reporting/LocationSelect';
import { RangePicker } from '@/components/reporting/RangePicker';
import { useReportUrl } from '@/components/reporting/use-report-url';

// Funnel controls (§3.4): range/location navigation, the step bars
// behind a toggle with the counts table, side outcomes, CSV export.

export interface FunnelClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  definition: string;
  steps: FunnelStepView[];
  interpretation: string;
  tableRows: Array<Array<ReactNode>>;
  sideNote: string;
}

export function FunnelClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  definition,
  steps,
  interpretation,
  tableRows,
  sideNote,
}: FunnelClientProps) {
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
        name="funnel"
        title="Booking funnel"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={['Step', 'Count', 'Share of views', 'From previous']}
            rows={tableRows}
          />
        }
      >
        <FunnelSteps steps={steps} interpretation={interpretation} />
      </ChartCard>

      <p className="text-sm text-text-secondary">{sideNote}</p>

      <ExportCsvButton
        report="funnel"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
      />
    </div>
  );
}
