'use client';

import * as PopoverPrimitive from '@radix-ui/react-popover';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { cn } from './cn';

// Popover (05-components §4.4): Radix Popover, anchored +
// collision-aware, token styled (radius-lg, shadow-md, border-
// subtle per 04 §6/§7). Focus returns to the trigger on close and
// Esc dismisses — Radix-inherent. Non-modal: tabbing away closes.

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export type PopoverContentProps = ComponentPropsWithoutRef<
  typeof PopoverPrimitive.Content
>;

export const PopoverContent = forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  PopoverContentProps
>(function PopoverContent(
  {
    className,
    style,
    align = 'center',
    sideOffset = 4,
    collisionPadding = 8,
    ...props
  },
  ref,
) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        style={{ maxWidth: 'calc(100vw - var(--space-8))', ...style }}
        className={cn(
          'z-50 w-72 rounded-lg border border-border-subtle bg-bg-surface-raised p-4 text-text-primary shadow-md outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
});
