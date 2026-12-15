import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { CircleAlert } from 'lucide-react';
import {
  forwardRef,
  useId,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Radio / RadioGroup (05-components §1 row 2.5): Radix primitives
// styled with tokens (checked state via aria-checked; the dot is
// the Radix Indicator). `Radio` items take label + description;
// `RadioGroup` owns the group label/description/error (error
// replaces description, mirroring Field) and wires aria-labelledby
// / aria-describedby / aria-invalid onto the radiogroup. Item-level
// error text is intentionally not supported — a radio error belongs
// to the group. className merges last onto the outermost element.
export type RadioProps = ComponentPropsWithoutRef<
  typeof RadioGroupPrimitive.Item
> & {
  label?: ReactNode;
  description?: ReactNode;
};

export const Radio = forwardRef<HTMLButtonElement, RadioProps>(
  (
    {
      label,
      description,
      id,
      className,
      disabled,
      'aria-describedby': ariaDescribedBy,
      ...props
    },
    ref,
  ) => {
    const generatedId = useId();
    const controlId = id ?? generatedId;
    const isLabelled = Boolean(label || description);

    const control = (
      <RadioGroupPrimitive.Item
        ref={ref}
        id={controlId}
        disabled={disabled}
        aria-describedby={
          description ? `${controlId}-description` : ariaDescribedBy
        }
        className={cn(
          `flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-border-default bg-bg-input transition-colors duration-120 ease-out aria-checked:border-accent-solid disabled:cursor-not-allowed disabled:bg-bg-disabled ${focusRing}`,
          !isLabelled && className,
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="flex items-center justify-center">
          <span className="block h-2 w-2 rounded-full bg-accent-solid" />
        </RadioGroupPrimitive.Indicator>
      </RadioGroupPrimitive.Item>
    );

    if (!isLabelled) {
      return control;
    }

    return (
      <div className={cn('flex flex-col gap-1', className)}>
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
            {description ? (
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

export type RadioGroupProps = ComponentPropsWithoutRef<
  typeof RadioGroupPrimitive.Root
> & {
  label?: ReactNode;
  description?: ReactNode;
  error?: string;
};

export const RadioGroup = forwardRef<HTMLDivElement, RadioGroupProps>(
  (
    {
      label,
      description,
      error,
      id,
      className,
      children,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      'aria-labelledby': ariaLabelledBy,
      ...props
    },
    ref,
  ) => {
    const generatedId = useId();
    const groupId = id ?? generatedId;
    const isInvalid =
      Boolean(error) || ariaInvalid === true || ariaInvalid === 'true';
    const describedBy = error
      ? `${groupId}-error`
      : description
        ? `${groupId}-description`
        : ariaDescribedBy;
    const labelledBy = label ? `${groupId}-label` : ariaLabelledBy;
    const isLabelled = Boolean(label || description || error);

    const group = (
      <RadioGroupPrimitive.Root
        ref={ref}
        id={groupId}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={isInvalid || undefined}
        className={cn(
          'flex flex-col gap-2',
          !isLabelled && className,
        )}
        {...props}
      >
        {children}
      </RadioGroupPrimitive.Root>
    );

    if (!isLabelled) {
      return group;
    }

    return (
      <div className={cn('flex flex-col gap-1.5', className)}>
        {label ? (
          <span
            id={`${groupId}-label`}
            className="text-sm font-medium text-text-primary"
          >
            {label}
          </span>
        ) : null}
        {group}
        {error ? (
          <p
            id={`${groupId}-error`}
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
            id={`${groupId}-description`}
            className="text-xs text-text-secondary"
          >
            {description}
          </p>
        ) : null}
      </div>
    );
  },
);
