import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { Input } from './input';

// Field wrapper (05-components §2.11/§3): label above (always
// visible, htmlFor), required marker as its own element, helper text
// REPLACED by the error (never stacked), error = text-xs danger +
// 16px icon + role=alert, control gains border-danger + aria-invalid
// + aria-describedby (hint or error, never both). autocomplete is
// passed through by the caller onto the control (§3 rule 4 — every
// personal-data input at every auth call site sets it explicitly).
// Children are the already-registered control (react-hook-form
// register() spread by the caller); Field only clones aria/id/invalid
// wiring onto it — the `invalid` prop is set only when the child is
// our Input, so native controls (select) get aria wiring only.

export interface FieldProps {
  id: string;
  label: ReactNode;
  required?: boolean;
  helper?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}

function ErrorIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function Field({
  id,
  label,
  required,
  helper,
  error,
  children,
  className,
}: FieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : helper ? hintId : undefined;

  let control = children;
  if (isValidElement(children)) {
    const childProps = children.props as { id?: string };
    control = cloneElement(children as ReactElement<Record<string, unknown>>, {
      id: childProps.id ?? id,
      'aria-describedby': describedBy,
      'aria-invalid': error ? true : undefined,
      'aria-required': required || undefined,
      // Danger border only exists on our Input; native controls keep
      // the aria-invalid signal without a bogus DOM attribute.
      ...(children.type === Input
        ? { invalid: error ? true : undefined }
        : {}),
    });
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label
        htmlFor={id}
        className="text-sm font-medium text-text-primary"
      >
        {label}
        {required ? (
          <span aria-hidden="true" className="text-text-danger">
            {' *'}
          </span>
        ) : null}
      </label>
      {control}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-center gap-1 text-xs text-text-danger"
        >
          <ErrorIcon />
          {error}
        </p>
      ) : helper ? (
        <p id={hintId} className="text-xs text-text-secondary">
          {helper}
        </p>
      ) : null}
    </div>
  );
}
