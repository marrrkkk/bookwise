import * as SwitchPrimitive from '@radix-ui/react-switch';
import { CircleAlert } from 'lucide-react';
import {
  forwardRef,
  useId,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Switch (05-components §1 row 2.5): Radix primitive styled with
// tokens. Checked state uses the aria-checked variant and the thumb
// the group-aria-checked variant (Radix sets aria-checked on the
// root button), avoiding arbitrary-value data-state variants.
// Self-labelled form mirrors Checkbox/Field (label + description,
// error replaces description); bare form renders the control only
// (caller supplies aria-label). className merges last onto the
// outermost element.
export type SwitchProps = ComponentPropsWithoutRef<
  typeof SwitchPrimitive.Root
> & {
  label?: ReactNode;
  description?: ReactNode;
  error?: string;
};

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(
  (
    {
      label,
      description,
      error,
      id,
      className,
      disabled,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      children,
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
    const isLabelled = Boolean(label || description || error);

    const control = (
      <SwitchPrimitive.Root
        ref={ref}
        id={controlId}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={isInvalid || undefined}
        className={cn(
          `group inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border bg-bg-active px-0.5 transition-colors duration-120 ease-out aria-checked:border-accent-solid aria-checked:bg-accent-solid disabled:cursor-not-allowed disabled:bg-bg-disabled ${focusRing}`,
          isInvalid ? 'border-border-danger' : 'border-border-default',
          !isLabelled && className,
        )}
        {...props}
      >
        <SwitchPrimitive.Thumb
          className="block h-5 w-5 rounded-full bg-bg-surface-raised shadow-sm transition-transform duration-120 ease-out group-aria-checked:translate-x-5"
        />
        {children}
      </SwitchPrimitive.Root>
    );

    if (!isLabelled) {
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
