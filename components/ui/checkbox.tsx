import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check, CircleAlert, Minus } from 'lucide-react';
import {
  forwardRef,
  useId,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Checkbox (05-components §1 row 2.5): Radix primitive styled with
// tokens (radius-xs per 04 §6, checked state via the aria-checked
// variant — Radix sets aria-checked, so no arbitrary-value variant
// is needed). Self-labelled form: pass label (+ description / error)
// and the control, text stack, and aria-describedby wiring render
// together mirroring Field (error replaces description, never
// stacks). Without label/description/error it renders the bare
// control (caller supplies aria-label, or Field wraps it — Field's
// aria-invalid clone also paints the danger border here).
// className merges last onto the outermost element.
export type CheckboxProps = ComponentPropsWithoutRef<
  typeof CheckboxPrimitive.Root
> & {
  label?: ReactNode;
  description?: ReactNode;
  error?: string;
};

export const Checkbox = forwardRef<HTMLButtonElement, CheckboxProps>(
  (
    {
      label,
      description,
      error,
      id,
      checked,
      className,
      disabled,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      ...props
    },
    ref,
  ) => {
    const generatedId = useId();
    const controlId = id ?? generatedId;
    const isInvalid =
      Boolean(error) || ariaInvalid === true || ariaInvalid === 'true';
    const describedBy = error
      ? `${controlId}-error`
      : description
        ? `${controlId}-description`
        : ariaDescribedBy;

    const control = (
      <CheckboxPrimitive.Root
        ref={ref}
        id={controlId}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={isInvalid || undefined}
        className={cn(
          `flex h-4 w-4 shrink-0 items-center justify-center rounded-xs border bg-bg-input text-text-on-accent transition-colors duration-120 ease-out aria-checked:border-accent-solid aria-checked:bg-accent-solid disabled:cursor-not-allowed disabled:bg-bg-disabled ${focusRing}`,
          isInvalid ? 'border-border-danger' : 'border-border-default',
          checked === 'indeterminate' &&
            'border-accent-solid bg-accent-solid',
          !label && !description && !error && className,
        )}
        {...props}
      >
        <CheckboxPrimitive.Indicator className="flex items-center justify-center">
          {checked === 'indeterminate' ? (
            <Minus
              aria-hidden="true"
              size={12}
              strokeWidth={1.75}
              className="h-3 w-3"
            />
          ) : (
            <Check
              aria-hidden="true"
              size={12}
              strokeWidth={1.75}
              className="h-3 w-3"
            />
          )}
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
    );

    if (!label && !description && !error) {
      return control;
    }

    return (
      <div className={cn('flex flex-col gap-1.5', className)}>
        <div className="flex items-start gap-2">
          {control}
          <div className="flex min-w-0 flex-col gap-0.5">
            {label ? (
              <label
                htmlFor={controlId}
                className="text-sm font-medium text-text-primary"
              >
                {label}
              </label>
            ) : null}
            {error ? (
              <p
                id={`${controlId}-error`}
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
            ) : description ? (
              <p
                id={`${controlId}-description`}
                className="text-xs text-text-secondary"
              >
                {description}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  },
);
