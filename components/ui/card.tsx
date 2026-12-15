import {
  forwardRef,
  type HTMLAttributes,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Card (05-components §4 / §1 row 3.5): bg-surface, border-subtle,
// radius-md, no shadow at rest. Variants: default; interactive
// (hover border-default + shadow-sm, cursor pointer — the caller
// owns link semantics/focusability since the card is a div);
// selected (border-selected at 1.5px — the width is an inline style
// because border widths have no 1.5px token — plus bg-selected).
// Slots own the density padding via var(--card-pad) (§4 p space-4,
// compact space-3; inline style for the same lint reason, height/
// padding only, never colour). className merges last.
export type CardVariant = 'default' | 'interactive' | 'selected';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ variant = 'default', className, style, children, ...props }, ref) => (
    <div
      ref={ref}
      style={
        variant === 'selected'
          ? { borderWidth: '1.5px', ...style }
          : style
      }
      className={cn(
        'rounded-md border border-border-subtle bg-bg-surface text-text-primary',
        variant === 'interactive' &&
          `cursor-pointer hover:border-border-default hover:shadow-sm ${focusRing}`,
        variant === 'selected' && 'border-border-selected bg-bg-selected',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  ),
);

export type CardHeaderProps = HTMLAttributes<HTMLDivElement>;
export type CardBodyProps = HTMLAttributes<HTMLDivElement>;
export type CardFooterProps = HTMLAttributes<HTMLDivElement>;

// Density pad (04 §2): 12 compact / 16 default+touch / 24 comfortable,
// falling back to space-4 when no density ancestor sets the var.
const padStyle = { padding: 'var(--card-pad, var(--space-4))' } as const;

export function CardHeader({
  className,
  style,
  children,
  ...props
}: CardHeaderProps) {
  return (
    <div
      style={{ ...padStyle, ...style }}
      className={cn('flex flex-col gap-1', className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardBody({
  className,
  style,
  children,
  ...props
}: CardBodyProps) {
  return (
    <div style={{ ...padStyle, ...style }} className={cn(className)} {...props}>
      {children}
    </div>
  );
}

export function CardFooter({
  className,
  style,
  children,
  ...props
}: CardFooterProps) {
  return (
    <div
      style={{ ...padStyle, ...style }}
      className={cn(
        'flex items-center justify-end gap-2 border-t border-border-subtle',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
