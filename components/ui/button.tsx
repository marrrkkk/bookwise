import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import {
  cloneElement,
  forwardRef,
  isValidElement,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Button (05-components §2 / §1.1): variants primary/secondary/ghost/
// outline/danger/danger-ghost (§2 table), sizes sm/md/lg
// (+ touch, the 44px density size). Loading keeps the label in layout
// at opacity 0 so the width never changes (§2 states). Active is one
// step darker per variant via tokens (§2 states): primary
// accent-solid -> hover brand-10 -> active brand-11-equivalent
// (bg-accent-text, the brand-11 token); secondary/ghost/outline step
// to bg-active/bg-hover; danger active steps to bg-danger-text
// (the danger step past solid-hover). `icon` renders before the label
// at the §2 size (16px sm, 20px otherwise), decorative. className
// always merges LAST (§11.2).
export const buttonVariants = cva(
  `relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-colors duration-120 ease-out ${focusRing} disabled:bg-bg-disabled disabled:text-text-disabled disabled:cursor-not-allowed`,
  {
    variants: {
      variant: {
        primary:
          'bg-accent-solid text-text-on-accent hover:bg-accent-solid-hover active:bg-accent-text',
        secondary:
          'border border-border-default bg-bg-surface text-text-primary hover:bg-bg-hover active:border-border-strong active:bg-bg-active',
        ghost:
          'bg-transparent text-text-secondary hover:bg-bg-hover hover:text-text-primary active:bg-bg-active',
        outline:
          'border border-border-default bg-transparent text-text-primary hover:border-border-strong active:border-border-strong active:bg-bg-hover',
        danger:
          'bg-danger-solid text-text-on-accent hover:bg-danger-solid-hover active:bg-danger-text',
        'danger-ghost':
          'bg-transparent text-text-danger hover:bg-danger-subtle active:bg-danger-subtle-hover',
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
  extends
    ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild,
      loading,
      icon,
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
      // untouched, so a loading overlay or leading icon cannot be
      // rendered — fail loud at runtime instead of silently dropping them.
      if (loading) {
        throw new Error(
          'Button: loading is not supported with asChild. Use a real <button> for loading actions.',
        );
      }
      if (icon) {
        throw new Error(
          'Button: icon is not supported with asChild. Put the icon inside the child element instead.',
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

    // Mouse focus must not scroll the page: on sticky bars the focus
    // scroll shifts the button out from under the cursor between
    // mousedown and mouseup, and the click lands on an ancestor
    // (measured in booking e2e, Dec 2026). Keyboard focus unaffected.
    function handleMouseDown(event: MouseEvent<HTMLButtonElement>) {
      if (event.button === 0) {
        event.currentTarget.focus({ preventScroll: true });
      }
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

    const iconSizeClass =
      size === 'sm' ? 'h-4 w-4 shrink-0' : 'h-5 w-5 shrink-0';
    const iconNode = !icon ? null : isValidElement(icon) ? (
      cloneElement(icon as ReactElement<Record<string, unknown>>, {
        className: cn(
          (icon.props as { className?: string }).className,
          iconSizeClass,
        ),
        'aria-hidden': true,
      })
    ) : (
      <span
        aria-hidden="true"
        className={cn('flex items-center justify-center', iconSizeClass)}
      >
        {icon}
      </span>
    );

    return (
      <button
        ref={ref}
        type={type ?? 'button'}
        className={cn(classes, loading && 'pointer-events-none')}
        aria-busy={loading || undefined}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
        {...props}
      >
        <span
          className={cn(
            'inline-flex items-center gap-2',
            loading && 'opacity-0',
          )}
        >
          {iconNode}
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
