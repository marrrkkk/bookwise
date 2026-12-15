import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type Ref,
} from 'react';
import { cn } from './cn';

// Button (05-components §2 / §1.1): variants primary/secondary/ghost/
// outline/danger (+ danger-ghost from the §2 table), sizes sm/md/lg
// (+ touch, the 44px density size). Loading keeps the label in layout
// at opacity 0 so the width never changes (§2 states). className
// always merges LAST (§11.2).
export const buttonVariants = cva(
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-120 ease-out active:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:bg-bg-disabled disabled:text-text-disabled disabled:cursor-not-allowed',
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
        'danger-ghost':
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

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild,
      loading,
      type,
      children,
      onClick,
      ...props
    },
    ref,
  ) => {
    const classes = cn(buttonVariants({ variant, size }), className);

    if (asChild) {
      // Slot must pass every prop (incl. ref) to its single child
      // untouched, so a loading overlay cannot be rendered — fail
      // loud at runtime instead of silently dropping the spinner.
      if (loading) {
        throw new Error(
          'Button: loading is not supported with asChild. Use a real <button> for loading actions.',
        );
      }
      return (
        <Slot
          // The forwarded ref targets the child element (often an
          // <a>), whose type differs from HTMLButtonElement.
          ref={ref as unknown as Ref<HTMLElement>}
          className={classes}
          {...props}
        >
          {children}
        </Slot>
      );
    }

    function handleClick(event: MouseEvent<HTMLButtonElement>) {
      // Loading guard: pointer-events are off via class, but keyboard
      // Enter still fires clicks — swallow them so a loading submit
      // cannot re-fire.
      if (loading) {
        event.preventDefault();
        return;
      }
      onClick?.(event);
    }

    return (
      <button
        ref={ref}
        type={type ?? 'button'}
        className={cn(classes, loading && 'pointer-events-none')}
        aria-busy={loading || undefined}
        onClick={handleClick}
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
            <LoaderCircle
              aria-hidden="true"
              size={size === 'sm' ? 16 : 20}
              strokeWidth={1.75}
              className="animate-spin"
            />
            <span className="sr-only">Loading</span>
          </span>
        ) : null}
      </button>
    );
  },
);
