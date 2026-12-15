'use client';

import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { useState, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

// Alert / Banner (05-components §4.10 + §10): inline, token-styled
// info/warning/danger/success; danger announces assertively
// (role=alert), the rest politely (role=status). Dismissible adds a
// close button with an aria-label — never use it for a failure the
// user must act on (§10 banner rule).
export type AlertVariant = 'info' | 'warning' | 'danger' | 'success';

export interface AlertProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'title'
> {
  variant?: AlertVariant;
  title?: ReactNode;
  dismissible?: boolean;
  /** Sticky variant (§4.10): pins at space-4 below the scroll origin (e.g. settings save states). */
  sticky?: boolean;
}

const variantClasses: Record<AlertVariant, string> = {
  info: 'border-info-border bg-info-subtle text-info-text',
  warning: 'border-warning-border bg-warning-subtle text-warning-text',
  danger: 'border-danger-border bg-danger-subtle text-danger-text',
  success: 'border-success-border bg-success-subtle text-success-text',
};

const variantIcons: Record<AlertVariant, ReactNode> = {
  info: (
    <Info aria-hidden="true" size={16} strokeWidth={1.75} className="h-4 w-4" />
  ),
  warning: (
    <TriangleAlert
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
  danger: (
    <CircleAlert
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
  success: (
    <CircleCheck
      aria-hidden="true"
      size={16}
      strokeWidth={1.75}
      className="h-4 w-4"
    />
  ),
};

export function Alert({
  variant = 'info',
  title,
  dismissible,
  sticky,
  className,
  children,
  ...props
}: AlertProps) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) {
    return null;
  }
  return (
    <div
      role={variant === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2',
        variantClasses[variant],
        sticky && 'sticky top-4 z-10 shadow-sm',
        className,
      )}
      {...props}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        {variantIcons[variant]}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        {title ? <p className="font-medium">{title}</p> : null}
        {children}
      </div>
      {dismissible ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => setDismissed(true)}
          className="-mr-2 -mt-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          <X
            aria-hidden="true"
            size={16}
            strokeWidth={1.75}
            className="h-4 w-4"
          />
        </button>
      ) : null}
    </div>
  );
}
