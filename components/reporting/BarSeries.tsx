export interface BarPoint {
  label: string;
  value: number;
  sub?: string;
}

export interface BarSeriesProps {
  points: BarPoint[];
  unit?: string;
  formatValue?: (value: number) => string;
}

// CSS bar chart (S12/R13): direct value labels above every bar, bucket
// label below, no legend-only encoding. Each bar carries an accessible
// name with bucket + value; the paired DataTable (via ChartCard) holds
// the same points for screen-reader and print use.
export function BarSeries({ points, unit, formatValue }: BarSeriesProps) {
  const format =
    formatValue ?? ((value: number) => `${value}${unit ? ` ${unit}` : ''}`);
  const max = points.reduce(
    (highest, point) => Math.max(highest, point.value),
    0,
  );

  if (points.length === 0) {
    return (
      <p className="text-sm text-text-secondary">No data in this period.</p>
    );
  }

  return (
    <div className="flex h-48 items-end gap-2 overflow-x-auto pb-1">
      {points.map((point, index) => {
        const pct = max > 0 ? Math.round((point.value / max) * 100) : 0;
        const display = format(point.value);
        const accessibleLabel = `${point.label}${
          point.sub ? ` · ${point.sub}` : ''
        }: ${display}`;
        return (
          <div
            key={`${point.label}-${point.sub ?? ''}-${index}`}
            role="img"
            title={accessibleLabel}
            aria-label={accessibleLabel}
            className="flex min-w-10 flex-1 flex-col items-center gap-1 self-stretch"
          >
            <span className="font-numeric text-xs whitespace-nowrap text-text-secondary">
              {display}
            </span>
            <span className="flex w-full flex-1 items-end">
              <span
                aria-hidden="true"
                className="w-full rounded-t-sm bg-accent-solid"
                style={{ height: `${pct}%` }}
              />
            </span>
            <span
              aria-hidden="true"
              title={point.label}
              className="max-w-full truncate text-xs text-text-secondary"
            >
              {point.label}
            </span>
            {point.sub ? (
              <span
                aria-hidden="true"
                title={point.sub}
                className="max-w-full truncate text-xs text-text-tertiary"
              >
                {point.sub}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
