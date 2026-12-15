import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

// Empty State (05-components §1 row 3.7): icon + sentence + action.
// The caller passes a lucide icon at 40px (illustration ≤48px per
// task spec; 04 §8 empty states use 24px icons in dense contexts —
// 40px here keeps the first-use state legible at touch density).
// `message` is a full sentence naming the situation (and, for
// filtered-empty, the filter + clear action — inventory §2), never
// a bare "Nothing here".

// Omit<'title'>: the HTML title attribute (string) collides with
// the ReactNode title heading below (same fix as Input's prefix).
export interface EmptyStateProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'title'
> {
  icon?: ReactNode;
  title: ReactNode;
  message: ReactNode;
  action?: ReactNode;
}

export function EmptyState({
  icon,
  title,
  message,
  action,
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 px-4 py-12 text-center',
        className,
      )}
      {...props}
    >
      {icon ? (
        <span aria-hidden="true" className="text-text-secondary">
          {icon}
        </span>
      ) : null}
      <p className="text-base font-medium text-text-primary">{title}</p>
      <p className="max-w-md text-sm text-text-secondary">{message}</p>
      {action ? (
        <div className="mt-2 flex items-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
