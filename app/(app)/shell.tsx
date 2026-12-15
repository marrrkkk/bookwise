'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTransition, type ReactNode } from 'react';
import { AccountMenu } from '@/components/ui/account-menu';
import { Alert } from '@/components/ui/alert';
import { BottomTabs } from '@/components/ui/bottom-tabs';
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { LiveRegion } from '@/components/ui/live-region';
import { Sidebar } from '@/components/ui/sidebar';
import { TopBar } from '@/components/ui/top-bar';
import { useTheme } from '@/components/ui/theme-provider';
import {
  hrefForRole,
  READONLY_NOTICE,
  type Destination,
  type Role,
} from '@/lib/ui/nav';
import type { ActionResult } from '@/lib/actions/result';

// Workspace shell (route group (app)): sidebar/rail + top bar +
// bottom tabs + account menu, composed by the server layout. This
// island owns pathname-derived title/active state and the account
// menu's theme radio + sign-out; data arrives as props (destinations
// already role-filtered by lib/ui/nav via the server layout).

export interface WorkspaceShellProps {
  role: Role | null;
  destinations: readonly Destination[];
  displayName: string;
  email: string;
  tenantName: string | null;
  signOutAction: () => Promise<ActionResult<null>>;
  children: ReactNode;
}

const FALLBACK_TITLES: Array<[string, string]> = [
  ['/app/settings/business', 'Business settings'],
  ['/app/settings/locations', 'Locations'],
  ['/app/settings/account', 'Account'],
  ['/app/settings/team/roles', 'Team roles'],
  ['/app/settings', 'Settings'],
  ['/app/onboarding', 'Set up your business'],
  ['/app/team', 'Team'],
  ['/app', 'Workspace'],
];

function titleForPath(
  pathname: string,
  destinations: readonly Destination[],
  role: Role,
): string {
  let best: Destination | undefined;
  for (const destination of destinations) {
    const href = hrefForRole(role, destination);
    if (
      pathname === href ||
      pathname.startsWith(`${href}/`)
    ) {
      if (!best || href.length > hrefForRole(role, best).length) {
        best = destination;
      }
    }
  }
  if (best) {
    return best.label;
  }
  for (const [prefix, title] of FALLBACK_TITLES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return title;
    }
  }
  return 'Workspace';
}

function activeHrefForPath(
  pathname: string,
  destinations: readonly Destination[],
  role: Role,
): string | undefined {
  let best: string | undefined;
  for (const destination of destinations) {
    const href = hrefForRole(role, destination);
    if (
      (pathname === href || pathname.startsWith(`${href}/`)) &&
      (!best || href.length > best.length)
    ) {
      best = href;
    }
  }
  return best;
}

export function WorkspaceShell({
  role,
  destinations,
  displayName,
  email,
  tenantName,
  signOutAction,
  children,
}: WorkspaceShellProps) {
  const pathname = usePathname() ?? '/app';
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [pending, startTransition] = useTransition();

  const title = role
    ? titleForPath(pathname, destinations, role)
    : titleForPath(pathname, [], 'owner');
  const activeHref = role
    ? activeHrefForPath(pathname, destinations, role)
    : undefined;

  const showReadonlyNotice =
    role === 'readonly' &&
    pathname !== '/app/settings/account' &&
    !pathname.startsWith('/app/onboarding');

  function handleSignOut() {
    startTransition(async () => {
      const result = await signOutAction();
      if (result.ok) {
        router.push('/login');
        router.refresh();
      }
    });
  }

  const accountMenu = (
    <AccountMenu name={displayName} email={email}>
      <a
        href="/app/settings/account"
        className="flex h-8 items-center rounded-sm px-2 text-sm text-text-primary outline-none select-none hover:bg-bg-hover focus:bg-bg-hover"
      >
        Account settings
      </a>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        value={theme}
        onValueChange={(value) =>
          setTheme(value as 'light' | 'dark' | 'system')
        }
      >
        <DropdownMenuRadioItem value="light">Light theme</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">Dark theme</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="system">System theme</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <button
        type="button"
        disabled={pending}
        onClick={handleSignOut}
        className="flex h-8 w-full items-center rounded-sm px-2 text-sm text-text-primary outline-none select-none hover:bg-bg-hover focus:bg-bg-hover disabled:cursor-not-allowed disabled:text-text-disabled"
      >
        Sign out
      </button>
    </AccountMenu>
  );

  return (
    <div className="flex min-h-dvh">
      {role ? (
        <Sidebar
          role={role}
          destinations={destinations}
          activeHref={activeHref}
          brand={
            <span className="min-w-0 truncate text-sm font-semibold text-text-primary">
              {tenantName ?? 'Bookwise'}
            </span>
          }
          accountMenu={accountMenu}
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          title={title}
          actions={role ? undefined : accountMenu}
        />
        <div className="flex flex-col gap-4 px-4 pt-4 pb-20 md:px-6 md:pt-6 md:pb-6">
          {showReadonlyNotice ? (
            <Alert variant="info">{READONLY_NOTICE}</Alert>
          ) : null}
          {children}
        </div>
      </div>
      {role ? (
        <BottomTabs
          role={role}
          destinations={destinations}
          activeHref={activeHref}
        />
      ) : null}
      <LiveRegion />
    </div>
  );
}
