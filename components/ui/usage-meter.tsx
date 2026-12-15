import { cn } from './cn';
import { ProgressBar } from './progress-bar';

// Usage Meter (05-components §12.5): used / included / limit bar
// with labels. The bar is a labelled ProgressBar; the text line
// states used, the limit, and the percentage (never colour alone).
// At/over the limit the bar turns danger-solid and the line reads
// "at limit" / "over limit".

export interface UsageMeterProps {
  label: string;
  used: number;
  limit: number;
  /** Formats used/limit numbers (e.g. money). Defaults to String(n). */
  formatValue?: (value: number) => string;
  className?: string;
}

export function UsageMeter({
  label,
  used,
  limit,
  formatValue = (value) => String(value),
  className,
}: UsageMeterProps) {
  const percent =
    limit > 0
      ? Math.min(100, Math.max(0, Math.round((used / limit) * 100)))
      : 0;
  const over = used > limit;
  const atLimit = used >= limit;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <p className="text-sm font-medium text-text-primary">{label}</p>
      <ProgressBar
        label={`${label}: ${formatValue(used)} used of ${formatValue(limit)}`}
        value={used}
        max={limit}
        indicatorClassName={atLimit ? 'bg-danger-solid' : undefined}
      />
      <div className="flex items-center justify-between text-xs text-text-secondary">
        <span>
          {formatValue(used)} of {formatValue(limit)} used
          {over ? ' · over limit' : atLimit ? ' · at limit' : ''}
        </span>
        <span className="font-numeric">{percent}%</span>
      </div>
    </div>
  );
}
