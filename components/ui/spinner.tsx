import { LoaderCircle } from 'lucide-react';
import type { HTMLAttributes } from 'react';
import { cn } from './cn';

// Spinner (05-components §1 row 6.6 / §10): lucide LoaderCircle
// spinning, sizes 16/20/24, stroke 1.75. role="status" with a
// REQUIRED aria-label so every spinner announces what is loading.
export interface SpinnerProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'aria-label'
> {
  'aria-label': string;
  size?: 16 | 20 | 24;
}

export function Spinner({
  'aria-label': ariaLabel,
  size = 20,
  className,
  ...props
}: SpinnerProps) {
  return (
    <span
      role="status"
      aria-label={ariaLabel}
      className={cn('inline-flex items-center justify-center', className)}
      {...props}
    >
      <LoaderCircle
        aria-hidden="true"
        size={size}
        strokeWidth={1.75}
        className="animate-spin"
      />
    </span>
  );
}
