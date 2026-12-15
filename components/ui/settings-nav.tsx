import type { ReactNode } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Settings Nav (05-components §12.2): nested settings navigation.
// Geometry (04 §5 settings row): 220px nested nav + 720px form.
// Below lg the nav stacks above the form as a horizontal scroll
// strip; SettingsLayout composes the pair. Items are caller data
// (routes land across phases 3–13) — activeHref marks the current.

export interface SettingsNavItem {
  label: string;
  href: string;
}

export interface SettingsNavProps {
  items: readonly SettingsNavItem[];
  activeHref?: string;
  className?: string;
}

export function SettingsNav({ items, activeHref, className }: SettingsNavProps) {
  return (
    <nav
      aria-label="Settings"
      className={cn('w-full shrink-0 lg:w-55', className)}
    >
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {items.map((item) => {
          const active = activeHref !== undefined && item.href === activeHref;
          return (
            <li key={item.href} className="shrink-0">
              <a
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  `flex h-11 items-center rounded-md px-3 text-sm whitespace-nowrap transition-colors duration-120 ease-out lg:h-8 ${focusRing}`,
                  active
                    ? 'bg-bg-selected font-medium text-text-primary'
                    : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                )}
              >
                {item.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface SettingsLayoutProps {
  nav: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Nested nav (220px) + form column (720px) at lg+, stacked below. */
export function SettingsLayout({ nav, children, className }: SettingsLayoutProps) {
  return (
    <div
      className={cn(
        'flex flex-col gap-6 lg:flex-row lg:gap-8',
        className,
      )}
    >
      {nav}
      <div className="w-full min-w-0 max-w-180 flex-1">{children}</div>
    </div>
  );
}
