'use client';

import { BarSeries } from '@/components/reporting/BarSeries';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '@/components/reporting/ExportCsvButton';
import { LocationSelect, type LocationOption } from '@/components/reporting/LocationSelect';
import { RangePicker } from '@/components/reporting/RangePicker';
import { useReportUrl } from '@/components/reporting/use-report-url';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { formatMoney } from '@/lib/format/money';

// Payouts controls (§3.7): range/location navigation, gross-per-payout
// bars behind a toggle with the reconciliation table, CSV export. A
// mismatch difference is red text plus the word "mismatch" — the pill
// carries the status word too, so colour is never the only signal.

export interface PayoutGroupView {
  payoutId: string | null;
  label: string;
  currency: string;
  grossMinor: number;
  expectedMinor: number | null;
  differenceMinor: number | null;
  count: number;
  status: 'unpaid' | 'unverified' | 'matched' | 'mismatch';
}

const STATUS_TONE: Record<PayoutGroupView['status'], BadgeTone> = {
  unpaid: 'neutral',
  unverified: 'warning',
  matched: 'success',
  mismatch: 'danger',
};

const STATUS_LABEL: Record<PayoutGroupView['status'], string> = {
  unpaid: 'Unpaid',
  unverified: 'Awaiting payout record',
  matched: 'Matched',
  mismatch: 'Mismatch',
};

export interface PayoutsClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  definition: string;
  currency: string;
  groups: PayoutGroupView[];
}

export function PayoutsClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  definition,
  currency,
  groups,
}: PayoutsClientProps) {
  const { navigate } = useReportUrl(searchString);

  const tableRows = groups.map((group) => [
    group.payoutId ?? group.label,
    formatMoney(group.grossMinor, group.currency),
    group.expectedMinor === null
      ? '—'
      : formatMoney(group.expectedMinor, group.currency),
    group.differenceMinor === null ? (
      '—'
    ) : group.status === 'mismatch' ? (
      <span className="font-medium text-text-danger">
        {formatMoney(group.differenceMinor, group.currency)} · mismatch
      </span>
    ) : (
      formatMoney(group.differenceMinor, group.currency)
    ),
    group.count,
    <Badge key={group.status} tone={STATUS_TONE[group.status]}>
      {STATUS_LABEL[group.status]}
    </Badge>,
  ]);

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
        name="payouts"
        title="Gross by payout"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={
          <DataTable
            headers={[
              'Payout',
              'Gross',
              'Expected',
              'Difference',
              'Payments',
              'Status',
            ]}
            rows={tableRows}
          />
        }
      >
        <BarSeries
          points={groups.map((group) => ({
            label: group.label,
            value: group.grossMinor,
          }))}
          formatValue={(value) => formatMoney(value, currency)}
        />
      </ChartCard>

      <ExportCsvButton
        report="payouts"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
      />
    </div>
  );
}
