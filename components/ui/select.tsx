import { ChevronDown } from 'lucide-react';
import {
  forwardRef,
  type SelectHTMLAttributes,
} from 'react';
import { cn } from './cn';

// Select (05-components §1 row 2.3): NATIVE select styled to the
// density control height (inline style height var(--control-h) on
// the wrapper, mirroring Input — arbitrary-value classes are
// lint-banned and height is not a colour), with a lucide chevron.
// The desktop Radix listbox variant is deferred (see task-d3-report);
// options arrive as children. `invalid` (or aria-invalid from Field)
// paints the danger border on the wrapper; className merges last
// onto the <select> itself (text sizing, as on Input).
export interface SelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'size'
> {
  invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      className,
      invalid,
      'aria-invalid': ariaInvalid,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    const isInvalid = invalid || ariaInvalid === true || ariaInvalid === 'true';
    return (
      <span
        style={{ height: 'var(--control-h, var(--space-8))' }}
        className={cn(
          'relative flex w-full items-center rounded-sm border bg-bg-input text-text-primary transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-border-focus',
          isInvalid ? 'border-border-danger' : 'border-border-default',
          disabled && 'cursor-not-allowed bg-bg-disabled text-text-disabled',
        )}
      >
        <select
          ref={ref}
          disabled={disabled}
          aria-invalid={isInvalid || undefined}
          className={cn(
            'h-full w-full min-w-0 appearance-none bg-transparent pl-3 pr-9 text-base text-text-primary outline-none disabled:cursor-not-allowed',
            className,
          )}
          {...props}
        >
          {children}
        </select>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 flex items-center text-text-tertiary"
        >
          <ChevronDown
            aria-hidden="true"
            size={16}
            strokeWidth={1.75}
            className="h-4 w-4"
          />
        </span>
      </span>
    );
  },
);
