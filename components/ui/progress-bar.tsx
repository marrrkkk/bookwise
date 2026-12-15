'use client';

import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from './cn';

// Progress Bar (05-components §6.5 / §10): Radix Progress.
// Determinate whenever a total is known (§10) — pass `value` 0..max
// and Radix exposes aria-valuenow; omit/null for indeterminate (no
// aria-valuenow, pulsing indicator). `label` is the required
// accessible name. The indicator transform is an inline style
// (a computed percentage, not a colour/spacing token).

export interface ProgressBarProps {
  /** 0..max for determinate; null/undefined for indeterminate. */
  value?: number | null;
  max?: number;
  label: string;
  className?: string;
  indicatorClassName?: string;
}

export function ProgressBar({
  value,
  max = 100,
  label,
  className,
  indicatorClassName,
}: ProgressBarProps) {
  const determinate = value !== null && value !== undefined;
  const percent = determinate
    ? Math.min(100, Math.max(0, (value / max) * 100))
    : 0;

  return (
    <ProgressPrimitive.Root
      value={determinate ? value : null}
      max={max}
      aria-label={label}
      className={cn(
        'relative h-2 w-full overflow-hidden rounded-full bg-bg-subtle',
        className,
      )}
    >
      <ProgressPrimitive.Indicator
        className={cn(
          'h-full w-full flex-1 rounded-full bg-accent-solid transition-transform duration-240 ease-out',
          !determinate && 'w-1/3 animate-pulse',
          indicatorClassName,
        )}
        style={
          determinate
            ? { transform: `translateX(-${100 - percent}%)` }
            : undefined
        }
      />
    </ProgressPrimitive.Root>
  );
}
