import type { HTMLAttributes } from 'react';
import { cn } from './cn';

// Separator (05-components §1 row 3.9): horizontal (optionally with
// a centred label) or vertical rule on the subtle border token.
// Labels are horizontal-only; a vertical separator ignores `label`.
export interface SeparatorProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: 'horizontal' | 'vertical';
  label?: string;
}

export function Separator({
  orientation = 'horizontal',
  label,
  className,
  ...props
}: SeparatorProps) {
  if (orientation === 'vertical') {
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        className={cn('h-full w-px shrink-0 bg-border-subtle', className)}
        {...props}
      />
    );
  }

  if (label) {
    return (
      <div
        role="separator"
        aria-label={label}
        className={cn('flex w-full items-center gap-3', className)}
        {...props}
      >
        <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
        <span className="text-xs text-text-secondary">{label}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-border-subtle" />
      </div>
    );
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      className={cn('h-px w-full bg-border-subtle', className)}
      {...props}
    />
  );
}
