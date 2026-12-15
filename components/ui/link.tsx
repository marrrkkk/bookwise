import { cva, type VariantProps } from 'class-variance-authority';
import { ArrowUpRight } from 'lucide-react';
import {
  forwardRef,
  type AnchorHTMLAttributes,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Link / Inline Link (05-components §1 row 1.4): default (brand text,
// always underlined so colour is never the only cue, WCAG 1.4.1),
// subtle (secondary text, underline on hover — for contexts where the
// link role is already obvious), external (default + a 16px
// ArrowUpRight; never auto-opens a new tab — target is the caller's
// prop, and target="_blank" gains rel="noreferrer" unless the caller
// set rel, plus a screen-reader-only "opens in a new tab" note).
export const linkVariants = cva(
  `inline-flex items-center gap-1 underline-offset-2 transition-colors duration-120 ease-out ${focusRing}`,
  {
    variants: {
      variant: {
        default: 'text-text-brand underline',
        subtle:
          'text-text-secondary hover:text-text-primary hover:underline',
        external: 'text-text-brand underline',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface LinkProps
  extends AnchorHTMLAttributes<HTMLAnchorElement>,
    VariantProps<typeof linkVariants> {}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(
  ({ className, variant, target, rel, children, ...props }, ref) => {
    const isExternal = variant === 'external';
    const resolvedRel =
      rel ?? (target === '_blank' ? 'noreferrer' : undefined);
    return (
      <a
        ref={ref}
        target={target}
        rel={resolvedRel}
        className={cn(linkVariants({ variant }), className)}
        {...props}
      >
        {children}
        {target === '_blank' ? (
          <span className="sr-only">(opens in a new tab)</span>
        ) : null}
        {isExternal ? (
          <ArrowUpRight
            aria-hidden="true"
            size={16}
            strokeWidth={1.75}
            className="h-4 w-4 shrink-0"
          />
        ) : null}
      </a>
    );
  },
);
