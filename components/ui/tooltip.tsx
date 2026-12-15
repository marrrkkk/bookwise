'use client';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import { cn } from './cn';

// Tooltip (05-components §1 row 4.7): Radix tooltip, 400ms delay,
// token-styled inverse content (bg-inverse / text-inverse, radius-sm,
// shadow-md per 04 §7), collision padding space-2. The provider is
// wrapped internally so call sites need no setup; the trigger must
// be a single focusable element (asChild). A tooltip is never the
// sole carrier of information (§4.7) — essential content stays visible.
export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  collisionPadding?: number;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 4,
  collisionPadding = 8,
  open,
  defaultOpen,
  onOpenChange,
  className,
}: TooltipProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={400}>
      <TooltipPrimitive.Root
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={onOpenChange}
      >
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            align={align}
            sideOffset={sideOffset}
            collisionPadding={collisionPadding}
            className={cn(
              'max-w-64 rounded-sm bg-bg-inverse px-2 py-1 text-xs text-text-inverse shadow-md',
              className,
            )}
          >
            {content}
            <TooltipPrimitive.Arrow className="fill-bg-inverse" />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
