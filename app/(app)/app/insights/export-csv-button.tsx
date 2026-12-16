'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useLiveRegion } from '@/components/ui/live-region';
import { exportReportAction } from '@/lib/actions/reporting';

export interface ExportCsvButtonProps {
  report: string;
  range: { fromISO: string; toISO: string; locationId?: string | null };
  granularity?: 'day' | 'week' | 'month';
  splitBy?: 'none' | 'service' | 'staff' | 'location';
  label?: string;
}

// CSV export (07-reporting §4): the server action returns the same
// rows the screen shows; the client turns the text into a blob
// download and announces the outcome on the shell live region.
export function ExportCsvButton({
  report,
  range,
  granularity,
  splitBy,
  label = 'Export CSV',
}: ExportCsvButtonProps) {
  const announce = useLiveRegion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setError(null);
    setBusy(true);
    try {
      const result = await exportReportAction({
        report,
        range,
        ...(granularity ? { granularity } : {}),
        ...(splitBy ? { splitBy } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        announce(result.message, 'assertive');
        return;
      }
      const blob = new Blob([result.data.csv], {
        type: 'text/csv;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.data.filename;
      link.click();
      URL.revokeObjectURL(url);
      announce(`Exported ${result.data.filename}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        size="sm"
        loading={busy}
        data-testid={`export-csv-${report}`}
        onClick={() => void download()}
      >
        {label}
      </Button>
      {error ? (
        <span role="alert" className="text-sm text-text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
