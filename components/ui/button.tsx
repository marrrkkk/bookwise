import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

// Button (05-components §2 / §1.1): variants primary/secondary/ghost/
// outline/danger (+ danger-ghost from the §2 table), sizes sm/md/lg
// (+ touch, the 44px density size). Loading keeps the label in layout
// at opacity 0 so the width never changes (§2 states). className
// always merges LAST (§11.2).
export const buttonVariants = cva(
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-120 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:pointer-events-none disabled:bg-bg-disabled disabled:text-text-disabled disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        primary:
          'bg-accent-solid text-text-on-accent hover:bg-accent-solid-hover',
        secondary:
          'border border-border-default bg-bg-surface text-text-primary hover:bg-bg-hover',
        ghost:
          'bg-transparent text-text-secondary hover:bg-bg-hover hover:text-text-primary',
        outline:
          'border border-border-default bg-transparent text-text-primary hover:border-border-strong',
        danger:
          'bg-danger-solid text-text-on-accent hover:bg-danger-solid-hover',
        dangerGhost:
          'bg-transparent text-text-danger hover:bg-danger-subtle',
      },
      size: {
        sm: 'h-7 rounded-sm px-2.5 text-sm',
        md: 'h-8 rounded-md px-3 text-base',
        lg: 'h-10 rounded-md px-4 text-lg',
        touch: 'h-11 rounded-md px-4 text-md',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

// shortcut: asChild does not render the loading overlay (Slot needs
// the single child untouched); use a real <button> for loading CTAs.
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, asChild, loading, type, children, ...props },
    ref,
  ) => {
    const classes = cn(buttonVariants({ variant, size }), className);

    if (asChild) {
      return (
        <Slot className={classes} {...props}>
          {children}
        </Slot>
      );
    }

    return (
      <button
        ref={ref}
        type={type ?? 'button'}
        className={cn(classes, loading && 'pointer-events-none')}
        aria-busy={loading || undefined}
        {...props}
      >
        <span
          className={cn(
            'inline-flex items-center gap-2',
            loading && 'opacity-0',
          )}
        >
          {children}
        </span>
        {loading ? (
          <span
            role="status"
            className="absolute inset-0 flex items-center justify-center"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            <span className="sr-only">Loading</span>
          </span>
        ) : null}
      </button>
    );
  },
);
