import type { HTMLAttributes } from 'react';
import { cn } from './cn';

// Badge (05-components §1 row 3.2): tones neutral/brand/success/
// warning/danger/info x styles dot/outline/solid (the `variant`
// prop; named variant because `style` is the HTML style attribute).
// Pairings follow the Status Pill table (§6): dot = subtle fill +
// tone border + tone text + a solid dot; outline = transparent +
// tone border/text; solid = tone solid + badge-on-<tone> text (the
// measured pairings in tokens.css — white on warning/success solids
// failed axe contrast; success fill steps down to success-text via
// bg-badge-solid-success-bg). Brand has no border token, so
// border-selected (brand-9) stands in.
export type BadgeTone =
  'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

export type BadgeVariant = 'dot' | 'outline' | 'solid';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
}

const toneVariantClasses: Record<BadgeTone, Record<BadgeVariant, string>> = {
  neutral: {
    dot: 'border-border-subtle bg-bg-subtle text-text-secondary',
    outline: 'border-border-default bg-transparent text-text-secondary',
    solid: 'border-transparent bg-bg-inverse text-text-inverse',
  },
  brand: {
    dot: 'border-border-selected bg-accent-subtle text-text-brand',
    outline: 'border-border-selected bg-transparent text-text-brand',
    solid: 'border-transparent bg-accent-solid text-badge-on-brand',
  },
  success: {
    dot: 'border-success-border bg-success-subtle text-success-text',
    outline: 'border-success-border bg-transparent text-success-text',
    solid: 'border-transparent bg-badge-solid-success-bg text-badge-on-success',
  },
  warning: {
    dot: 'border-warning-border bg-warning-subtle text-warning-text',
    outline: 'border-warning-border bg-transparent text-warning-text',
    solid: 'border-transparent bg-warning-solid text-badge-on-warning',
  },
  danger: {
    dot: 'border-danger-border bg-danger-subtle text-danger-text',
    outline: 'border-danger-border bg-transparent text-danger-text',
    solid: 'border-transparent bg-danger-solid text-badge-on-danger',
  },
  info: {
    dot: 'border-info-border bg-info-subtle text-info-text',
    outline: 'border-info-border bg-transparent text-info-text',
    solid: 'border-transparent bg-info-solid text-badge-on-info',
  },
};

const toneDotClasses: Record<BadgeTone, string> = {
  neutral: 'bg-text-tertiary',
  brand: 'bg-accent-solid',
  success: 'bg-success-solid',
  warning: 'bg-warning-solid',
  danger: 'bg-danger-solid',
  info: 'bg-info-solid',
};

export function Badge({
  tone = 'neutral',
  variant = 'dot',
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-xs border px-1.5 py-0.5 text-xs font-medium',
        toneVariantClasses[tone][variant],
        className,
      )}
      {...props}
    >
      {variant === 'dot' ? (
        <span
          aria-hidden="true"
          className={cn(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            toneDotClasses[tone],
          )}
        />
      ) : null}
      {children}
    </span>
  );
}
