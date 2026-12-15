import {
  Calendar,
  Receipt,
  Scissors,
  Settings,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  hrefForRole,
  type Destination,
  type Role,
} from '../../lib/ui/nav';
import { cn } from './cn';
import { focusRing } from './focus';

// Sidebar / Nav Rail (05-components §5.2, 04 §4.2): 240px expanded
// at ≥lg, 64px icon rail at md–lg, hidden below md (bottom tabs take
// over). Breakpoint-driven by CSS classes only — no JS viewport
// state. Items come from lib/ui/nav.ts (the single §3.1 table),
// filtered by the caller's role; `accountMenu` is pinned to the
// bottom in all three forms (§4.2). Below lg the label is visually
// hidden but every link keeps aria-label (SC 1.1.1/4.1.2).

const iconByKey: Record<string, LucideIcon> = {
  calendar: Calendar,
  receipt: Receipt,
  users: Users,
  scissors: Scissors,
  chart: TrendingUp,
  settings: Settings,
};

export interface SidebarProps {
  /** Role used to resolve hrefs (settings own-account landing). */
  role: Role;
  /** Destinations to render — normally availableDestinations(role). */
  destinations: readonly Destination[];
  activeHref?: string;
  brand?: ReactNode;
  /** Account menu slot, pinned to the bottom of the rail/sidebar. */
  accountMenu?: ReactNode;
  className?: string;
}

export function Sidebar({
  role,
  destinations,
  activeHref,
  brand,
  accountMenu,
  className,
}: SidebarProps) {
  return (
    <aside
      aria-label="Workspace"
      className={cn(
        'sticky top-0 hidden h-dvh w-16 shrink-0 flex-col border-r border-border-subtle bg-bg-surface md:flex lg:w-60',
        className,
      )}
    >
      {brand ? (
        <div className="flex h-14 items-center px-3 lg:px-4">{brand}</div>
      ) : null}

      <nav aria-label="Primary" className="flex flex-col gap-1 px-2 py-2">
        {destinations.map((destination) => {
          const href = hrefForRole(role, destination);
          const active = activeHref !== undefined && href === activeHref;
          const Icon = destination.icon
            ? (iconByKey[destination.icon] ?? Settings)
            : Settings;
          return (
            <a
              key={destination.id}
              href={href}
              aria-label={destination.label}
              aria-current={active ? 'page' : undefined}
              className={cn(
                `flex h-11 items-center justify-center gap-2 rounded-md px-2 text-sm transition-colors duration-120 ease-out lg:h-8 lg:justify-start lg:px-3 ${focusRing}`,
                active
                  ? 'bg-bg-selected font-medium text-text-primary'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
              )}
            >
              <Icon
                aria-hidden="true"
                size={20}
                strokeWidth={1.75}
                className="h-5 w-5 shrink-0"
              />
              <span className="hidden min-w-0 flex-1 truncate lg:inline">
                {destination.label}
              </span>
            </a>
          );
        })}
      </nav>

      {accountMenu ? (
        <div className="mt-auto border-t border-border-subtle p-2">
          {accountMenu}
        </div>
      ) : null}
    </aside>
  );
}
