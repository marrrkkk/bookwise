'use client';

import { ChevronUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Avatar } from './avatar';
import { cn } from './cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { focusRing } from './focus';

// Account Menu (05-components §5.2 pin): the account menu pinned to
// the bottom of the sidebar/rail in all forms, opening upward.
// Content is caller-supplied (children = menu items incl. sign-out)
// — this component imports no auth code; the shell composes it.
// `variant="rail"` renders the avatar-only trigger for the 64px
// rail, with an sr-only "Account menu for …" name. No aria-label on
// the trigger in either variant: the accessible name must contain
// all visible text (SC 2.5.3), so expanded takes its name from the
// visible name/email content instead.

export interface AccountMenuProps {
  name: string;
  email: string;
  variant?: 'expanded' | 'rail';
  /** Menu items (account settings, sign out, …) supplied by the shell. */
  children: ReactNode;
  className?: string;
}

export function AccountMenu({
  name,
  email,
  variant = 'expanded',
  children,
  className,
}: AccountMenuProps) {
  const rail = variant === 'rail';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            `flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors duration-120 ease-out hover:bg-bg-hover ${focusRing}`,
            rail && 'justify-center px-1',
            className,
          )}
        >
          {rail ? (
            <span className="sr-only">Account menu for {name}</span>
          ) : null}
          <Avatar name={name} size={32} />
          {rail ? null : (
            <>
              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="max-w-full truncate text-sm font-medium text-text-primary">
                  {name}
                </span>
                <span className="max-w-full truncate text-xs text-text-secondary">
                  {email}
                </span>
              </span>
              <ChevronUp
                aria-hidden="true"
                size={16}
                strokeWidth={1.75}
                className="h-4 w-4 shrink-0 text-text-tertiary"
              />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel>
          <span className="flex flex-col">
            <span className="text-sm font-medium text-text-primary">
              {name}
            </span>
            <span className="text-xs font-normal text-text-secondary">
              {email}
            </span>
          </span>
        </DropdownMenuLabel>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
