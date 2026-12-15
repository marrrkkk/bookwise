import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Textarea (05-components §1 row 2.2): auto-grow 1 -> 8 rows via the
// platform `field-sizing: content` utility (Tailwind v4
// field-sizing-content) capped at max-h-40 (8 rows x 20px text-base
// line-height, 04-spacing token scale) with scroll beyond that.
// Browsers without field-sizing degrade to a scrolling 1-row box.
// Border/focus mirror Input so Field's `invalid` clone paints the
// danger border; touch/iOS surfaces pass className="text-lg" (16px).
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      invalid,
      'aria-invalid': ariaInvalid,
      rows = 1,
      ...props
    },
    ref,
  ) => {
    const isInvalid = invalid || ariaInvalid === true || ariaInvalid === 'true';
    return (
      <textarea
        ref={ref}
        rows={rows}
        aria-invalid={isInvalid || undefined}
        className={cn(
          `w-full min-h-9 max-h-40 field-sizing-content resize-none overflow-y-auto rounded-sm border bg-bg-input px-3 py-2 text-base text-text-primary placeholder:text-text-tertiary read-only:bg-bg-subtle disabled:cursor-not-allowed disabled:bg-bg-disabled disabled:text-text-disabled ${focusRing}`,
          isInvalid ? 'border-border-danger' : 'border-border-default',
          className,
        )}
        {...props}
      />
    );
  },
);
