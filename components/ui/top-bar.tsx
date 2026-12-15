import type { ReactNode } from 'react';
import { cn } from './cn';

// Top Bar (05-components §5.3, 04 §4.2): fixed 56px bar — page title
// (heading-page at ≥lg, heading-section below), filters slot, then
// ONE primary action slot (§2: exactly one per region). Sticky
// within the page scroll container so the shell layout owns the
// outer geometry. No breadcrumbs inside /app (§4.2) — the sidebar
// is the breadcrumb.

export interface TopBarProps {
  title: ReactNode;
  filters?: ReactNode;
  /** Single primary action for the screen. */
  actions?: ReactNode;
  className?: string;
}

export function TopBar({ title, filters, actions, className }: TopBarProps) {
  return (
    <header
      className={cn(
        'sticky top-0 z-10 flex h-14 shrink-0 items-center gap-4 border-b border-border-subtle bg-bg-canvas px-4 lg:px-6',
        className,
      )}
    >
      <h1 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight text-text-primary lg:text-2xl">
        {title}
      </h1>
      {filters ? (
        <div className="hidden items-center gap-2 sm:flex">{filters}</div>
      ) : null}
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
