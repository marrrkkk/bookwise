'use client';

import {
  useState,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { cn } from './cn';

// Alert / Banner (05-components §4.10 + §10): inline, token-styled
// info/warning/danger/success; danger announces assertively
// (role=alert), the rest politely (role=status). Dismissible adds a
// close button with an aria-label — never use it for a failure the
// user must act on (§10 banner rule).
export type AlertVariant = 'info' | 'warning' | 'danger' | 'success';

export interface AlertProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: AlertVariant;
  title?: ReactNode;
  dismissible?: boolean;
}

const variantClasses: Record<AlertVariant, string> = {
  info: 'border-info-border bg-info-subtle text-info-text',
  warning: 'border-warning-border bg-warning-subtle text-warning-text',
  danger: 'border-danger-border bg-danger-subtle text-danger-text',
  success: 'border-success-border bg-success-subtle text-success-text',
};

const iconProps = {
  'aria-hidden': true,
  className: 'h-4 w-4',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.75',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

const variantIcons: Record<AlertVariant, ReactNode> = {
  info: (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  ),
  warning: (
    <svg {...iconProps}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  ),
  danger: (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  ),
  success: (
    <svg {...iconProps}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="m9 11 3 3L22 4" />
    </svg>
  ),
};

export function Alert({
  variant = 'info',
  title,
  dismissible,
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
          <svg {...iconProps} className="h-4 w-4">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
