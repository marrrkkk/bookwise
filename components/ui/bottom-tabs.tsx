'use client';

import {
  Calendar,
  Ellipsis,
  Receipt,
  Scissors,
  Settings,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { forwardRef, type ReactNode } from 'react';
import { hrefForRole, type Destination, type Role } from '../../lib/ui/nav';
import { cn } from './cn';
import { focusRing } from './focus';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

// Bottom Tabs (05-components §5.2, 04 §4.2): below md the sidebar is
// replaced by a 56px tab bar + safe-area padding. At most 5
// destinations (§3.1 rule 3): the first 4 render as tabs and the
// rest move into a More popover anchored above the bar. CSS-driven
// visibility (`md:hidden`) — no JS viewport branching.

const iconByKey: Record<string, LucideIcon> = {
  calendar: Calendar,
  receipt: Receipt,
  users: Users,
  scissors: Scissors,
  chart: TrendingUp,
  settings: Settings,
};

export interface BottomTabsProps {
  role: Role;
  destinations: readonly Destination[];
  activeHref?: string;
  className?: string;
}

function TabLink({
  destination,
  role,
  activeHref,
}: {
  destination: Destination;
  role: Role;
  activeHref?: string;
}) {
  const href = hrefForRole(role, destination);
  const active = activeHref !== undefined && href === activeHref;
  const Icon = destination.icon
    ? (iconByKey[destination.icon] ?? Settings)
    : Settings;
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        `flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-2xs transition-colors duration-120 ease-out ${focusRing}`,
        active ? 'font-medium text-text-primary' : 'text-text-secondary',
      )}
    >
      <Icon
        aria-hidden="true"
        size={20}
        strokeWidth={1.75}
        className="h-5 w-5 shrink-0"
      />
      <span className="max-w-full truncate">{destination.label}</span>
    </a>
  );
}

export const BottomTabs = forwardRef<HTMLElement, BottomTabsProps>(
  function BottomTabs({ role, destinations, activeHref, className }, ref) {
    const tabs = destinations.slice(0, 4);
    const overflow = destinations.slice(4);
    const moreActive = overflow.some(
      (d) => hrefForRole(role, d) === activeHref,
    );

    return (
      <nav
        ref={ref}
        aria-label="Workspace"
        style={{
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
        className={cn(
          'fixed inset-x-0 bottom-0 z-40 flex h-14 border-t border-border-subtle bg-bg-surface md:hidden',
          className,
        )}
      >
        {tabs.map((destination) => (
          <TabLink
            key={destination.id}
            destination={destination}
            role={role}
            activeHref={activeHref}
          />
        ))}
        {overflow.length > 0 ? (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="More destinations"
                className={cn(
                  `flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-2xs transition-colors duration-120 ease-out ${focusRing}`,
                  moreActive
                    ? 'font-medium text-text-primary'
                    : 'text-text-secondary',
                )}
              >
                <Ellipsis
                  aria-hidden="true"
                  size={20}
                  strokeWidth={1.75}
                  className="h-5 w-5 shrink-0"
                />
                <span>More</span>
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" className="w-56 p-1">
              <ul className="flex flex-col">
                {overflow.map((destination) => {
                  const href = hrefForRole(role, destination);
                  const active = href === activeHref;
                  const Icon = destination.icon
                    ? (iconByKey[destination.icon] ?? Settings)
                    : Settings;
                  return (
                    <li key={destination.id}>
                      <a
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          `flex h-11 items-center gap-2 rounded-sm px-2 text-sm text-text-primary hover:bg-bg-hover ${focusRing}`,
                          active && 'bg-bg-selected font-medium',
                        )}
                      >
                        <Icon
                          aria-hidden="true"
                          size={20}
                          strokeWidth={1.75}
                          className="h-5 w-5 shrink-0 text-text-secondary"
                        />
                        {destination.label as ReactNode}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </PopoverContent>
          </Popover>
        ) : null}
      </nav>
    );
  },
);
