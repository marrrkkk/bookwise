'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BarSeries } from '@/components/reporting/BarSeries';
import { ChartCard } from '@/components/reporting/ChartCard';
import { DataTable } from '@/components/reporting/DataTable';
import { ExportCsvButton } from '../export-csv-button';
import {
  LocationSelect,
  type LocationOption,
} from '@/components/reporting/LocationSelect';
import { RangePicker } from '@/components/reporting/RangePicker';
import { formatCount } from '@/components/reporting/format';
import { useReportUrl } from '@/components/reporting/use-report-url';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import type { PastDueClient } from '@/lib/domain/reporting/clients';

// Clients controls (§3.5): range/location navigation, new-vs-returning
// summary behind a toggle, retention cohorts table ('—' = cohort too
// young to judge, R9), and the past-due list (C17) with a Book link per
// client. The link only carries ?client= to the calendar composer —
// the composer prefills when it supports the param; nothing is assumed
// here beyond navigation.

export interface ClientsClientProps {
  range: { fromISO: string; toISO: string };
  timeZone: string;
  locations: LocationOption[];
  loc: string | null;
  searchString: string;
  asOfISO: string;
  definition: string;
  pastDueDefinition: string;
  summary: {
    newClients: number;
    returningClients: number;
    activeClients: number;
    averageIntervalDays: number | null;
  };
  summaryRows: Array<Array<ReactNode>>;
  cohortRows: Array<Array<ReactNode>>;
  pastDue: PastDueClient[];
}

export function ClientsClient({
  range,
  timeZone,
  locations,
  loc,
  searchString,
  asOfISO,
  definition,
  pastDueDefinition,
  summary,
  summaryRows,
  cohortRows,
  pastDue,
}: ClientsClientProps) {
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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ['New clients', formatCount(summary.newClients)],
            ['Returning clients', formatCount(summary.returningClients)],
            ['Active clients', formatCount(summary.activeClients)],
            [
              'Average interval',
              summary.averageIntervalDays === null
                ? '—'
                : `${summary.averageIntervalDays} days`,
            ],
          ] as Array<[string, string]>
        ).map(([label, value]) => (
          <Card key={label}>
            <CardBody className="flex flex-col gap-1">
              <span className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                {label}
              </span>
              <span className="font-numeric text-2xl font-semibold text-text-primary">
                {value}
              </span>
            </CardBody>
          </Card>
        ))}
      </div>

      <ChartCard
        name="clients"
        title="New vs returning clients"
        definition={definition || undefined}
        asOfISO={asOfISO}
        table={<DataTable headers={['Group', 'Clients']} rows={summaryRows} />}
      >
        <BarSeries
          points={[
            { label: 'New clients', value: summary.newClients },
            { label: 'Returning clients', value: summary.returningClients },
            { label: 'Active clients', value: summary.activeClients },
          ]}
        />
      </ChartCard>

      <section
        aria-labelledby="clients-cohorts-heading"
        className="flex flex-col gap-2"
      >
        <h2
          id="clients-cohorts-heading"
          className="text-base font-medium text-text-primary"
        >
          Retention cohorts
        </h2>
        <DataTable
          headers={[
            'Cohort month',
            'Size',
            'Retained 30 days',
            'Retained 60 days',
            'Retained 90 days',
          ]}
          rows={cohortRows}
          emptyMessage="No retention cohorts in this period."
        />
        <p className="text-xs text-text-secondary">
          — means the cohort has not had 30, 60, or 90 days yet to return.
        </p>
      </section>

      <section
        aria-labelledby="clients-past-due-heading"
        className="flex flex-col gap-2"
      >
        <h2
          id="clients-past-due-heading"
          className="text-base font-medium text-text-primary"
        >
          Past due
        </h2>
        {pastDue.length === 0 ? (
          <p className="text-sm text-text-secondary">
            Nobody is past due a visit.
          </p>
        ) : (
          <ul className="flex flex-col">
            {pastDue.map((client) => (
              <li
                key={client.clientId}
                data-testid="past-due-row"
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle py-2"
              >
                <span className="flex flex-col">
                  <span className="text-sm font-medium text-text-primary">
                    {client.name}
                  </span>
                  <span className="text-xs text-text-secondary">
                    Last visit {client.lastVisitISO} · usual interval{' '}
                    {client.usualIntervalDays} days · {client.daysOverdue} days
                    overdue
                  </span>
                </span>
                <Button asChild variant="secondary" size="sm">
                  <Link
                    href={`/app/calendar?client=${client.clientId}`}
                    aria-label={`Book with ${client.name}`}
                  >
                    Book with…
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {pastDueDefinition ? (
          <p className="text-xs text-text-secondary">{pastDueDefinition}</p>
        ) : null}
      </section>

      <ExportCsvButton
        report="clients"
        range={{ fromISO: range.fromISO, toISO: range.toISO, locationId: loc }}
      />
    </div>
  );
}
