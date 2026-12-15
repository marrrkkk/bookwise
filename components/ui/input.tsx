import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

// Input (05-components §1 row 2.1): text/email/tel/number/search/
// password (+ any other native type passthrough), prefix/suffix
// slots, invalid/disabled/readonly states. Height follows density
// via var(--control-h, var(--space-8)) on the wrapper (04-spacing
// §2: 28 compact / 32 default / 44 touch; inline style because the
// arbitrary-value class is lint-banned and height is not a colour);
// the border/focus ring live on the wrapper so prefix/suffix share
// them. Text size defaults to the workspace text-base; touch/iOS
// surfaces (auth) pass className="text-lg" (16px, typography §2
// rule 1) — merged onto the <input> itself.
// aria-invalid is normally set by Field; `invalid` here only drives
// the danger border (a caller-passed aria-invalid still wins via
// the props spread below).
// Omit<'prefix'>: the HTML prefix attribute (string) collides with
// the ReactNode prefix slot below.
export interface InputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'prefix'
> {
  prefix?: ReactNode;
  suffix?: ReactNode;
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    { className, prefix, suffix, invalid, type = 'text', disabled, ...props },
    ref,
  ) => (
    <span
      style={{ height: 'var(--control-h, var(--space-8))' }}
      className={cn(
        'flex w-full items-center rounded-sm border bg-bg-input text-text-primary transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-border-focus',
        invalid ? 'border-border-danger' : 'border-border-default',
        disabled && 'cursor-not-allowed bg-bg-disabled text-text-disabled',
      )}
    >
      {prefix ? (
        <span className="flex items-center pl-3 text-text-secondary">
          {prefix}
        </span>
      ) : null}
      <input
        ref={ref}
        type={type}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent px-3 text-base text-text-primary outline-none placeholder:text-text-tertiary read-only:bg-bg-subtle disabled:cursor-not-allowed',
          prefix && 'pl-2',
          suffix && 'pr-2',
          className,
        )}
        {...props}
      />
      {suffix ? (
        <span className="flex items-center pr-3 text-text-secondary">
          {suffix}
        </span>
      ) : null}
    </span>
  ),
);
