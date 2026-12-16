'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';

export interface ChartCardProps {
  title: string;
  /** Test-id suffix: chart-toggle-{name}. */
  name?: string;
  definition?: string;
  asOfISO?: string;
  children: ReactNode;
  table: ReactNode;
  defaultShowTable?: boolean;
}

// Chart shell (S12/R13): title + View-as-table toggle (aria-expanded),
// chart ↔ table swap, definition and as-of footnotes from the loader
// meta. The table a caller passes must render the SAME points as the
// chart children.
export function ChartCard({
  title,
  name,
  definition,
  asOfISO,
  children,
  table,
  defaultShowTable = false,
}: ChartCardProps) {
  const [showTable, setShowTable] = useState(defaultShowTable);
  const panelId = useId();

  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-medium text-text-primary">
            {title}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showTable}
            aria-controls={panelId}
            data-testid={name ? `chart-toggle-${name}` : 'chart-toggle'}
            onClick={() => setShowTable((open) => !open)}
          >
            {showTable ? 'View as chart' : 'View as table'}
          </Button>
        </div>
        <div id={panelId}>{showTable ? table : children}</div>
        {definition || asOfISO ? (
          <div className="flex flex-col gap-1 border-t border-border-subtle pt-2">
            {definition ? (
              <p className="text-xs text-text-secondary">{definition}</p>
            ) : null}
            {asOfISO ? (
              <p className="text-xs text-text-secondary">As of {asOfISO}</p>
            ) : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
