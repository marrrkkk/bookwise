'use client';

import * as TabsPrimitive from '@radix-ui/react-tabs';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Tabs (05-components §5.1): Radix Tabs (roving tabindex, arrow-key
// navigation, aria-selected/tab/tablist semantics inherent).
// Variants: underline (workspace tab strips) and segmented
// (settings). Active state keys off aria-selected — the attribute
// Radix sets — avoiding arbitrary-value variants.

export const Tabs = TabsPrimitive.Root;

export type TabsVariant = 'underline' | 'segmented';

export interface TabsListProps extends ComponentPropsWithoutRef<
  typeof TabsPrimitive.List
> {
  variant?: TabsVariant;
}

export const TabsList = forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  TabsListProps
>(function TabsList({ variant = 'underline', className, ...props }, ref) {
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        variant === 'underline'
          ? 'flex items-center gap-4 border-b border-border-subtle'
          : 'inline-flex items-center gap-0.5 rounded-md bg-bg-subtle p-0.5',
        className,
      )}
      {...props}
    />
  );
});

export interface TabsTriggerProps extends ComponentPropsWithoutRef<
  typeof TabsPrimitive.Trigger
> {
  variant?: TabsVariant;
}

export const TabsTrigger = forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Trigger>,
  TabsTriggerProps
>(function TabsTrigger({ variant = 'underline', className, ...props }, ref) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        variant === 'underline'
          ? `-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-1 text-sm font-medium whitespace-nowrap text-text-secondary transition-colors duration-120 ease-out hover:text-text-primary aria-selected:border-accent-solid aria-selected:text-text-primary ${focusRing}`
          : `inline-flex h-8 items-center rounded-sm px-3 text-sm font-medium whitespace-nowrap text-text-secondary transition-colors duration-120 ease-out hover:text-text-primary aria-selected:bg-bg-surface aria-selected:text-text-primary aria-selected:shadow-sm ${focusRing}`,
        className,
      )}
      {...props}
    />
  );
});

export type TabsContentProps = ComponentPropsWithoutRef<
  typeof TabsPrimitive.Content
>;

export const TabsContent = forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Content>,
  TabsContentProps
>(function TabsContent({ className, ...props }, ref) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={cn('pt-4 text-text-primary outline-none', className)}
      {...props}
    />
  );
});
