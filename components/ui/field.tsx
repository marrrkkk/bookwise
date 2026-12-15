import { CircleAlert } from 'lucide-react';
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { Input } from './input';
import { Select } from './select';
import { Textarea } from './textarea';

// Field wrapper (05-components §2.11/§3): label above (always
// visible, htmlFor), required marker as its own element, helper text
// REPLACED by the error (never stacked), error = text-xs danger +
// 16px icon + role=alert, control gains border-danger + aria-invalid
// + aria-describedby (hint or error, never both). autocomplete is
// passed through by the caller onto the control (§3 rule 4 — every
// personal-data input at every auth call site sets it explicitly).
// Children are the already-registered control (react-hook-form
// register() spread by the caller); Field only clones aria/id/invalid
// wiring onto it — the `invalid` prop is set when the child is one
// of our controls (Input/Select/Textarea); other controls get aria
// wiring plus the danger border class merged onto their className.

export interface FieldProps {
  id: string;
  label: ReactNode;
  required?: boolean;
  optional?: boolean;
  helper?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}

export function Field({
  id,
  label,
  required,
  optional,
  helper,
  error,
  children,
  className,
}: FieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : helper ? hintId : undefined;

  let control = children;
  // The label must target the control's EFFECTIVE id (the child's own
  // id when set, else the Field id it is cloned with).
  let effectiveId = id;
  if (isValidElement(children)) {
    const childProps = children.props as {
      id?: string;
      className?: string;
    };
    effectiveId = childProps.id ?? id;
    control = cloneElement(children as ReactElement<Record<string, unknown>>, {
      id: effectiveId,
      'aria-describedby': describedBy,
      'aria-invalid': error ? true : undefined,
      'aria-required': required || undefined,
      // Danger border: `invalid` prop on our controls; merged class
      // on other controls — aria-invalid alone is not visual.
      ...(children.type === Input ||
      children.type === Select ||
      children.type === Textarea
        ? { invalid: error ? true : undefined }
        : {
            className: cn(
              childProps.className,
              error && 'border-border-danger',
            ),
          }),
    });
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label
        htmlFor={effectiveId}
        className="text-sm font-medium text-text-primary"
      >
        {label}
        {required ? (
          <span aria-hidden="true" className="text-text-danger">
            {' *'}
          </span>
        ) : optional ? (
          // Bookwise marks optional, not required (§3 rule 2 default).
          <span className="font-normal text-text-secondary">
            {' (optional)'}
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
          <CircleAlert
            aria-hidden="true"
            size={16}
            strokeWidth={1.75}
            className="h-4 w-4 shrink-0"
          />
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
