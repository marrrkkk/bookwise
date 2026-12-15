'use client';

import { ChevronRight } from 'lucide-react';
import {
  forwardRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// List Row (05-components §5): leading (w 32/40/56, caller sizes),
// primary text-base text-primary, secondary text-xs text-secondary,
// trailing slot, optional chevron. Density via vars (--row-h /
// --row-py inline styles, mirroring Card's pad approach — className
// arbitrary values are lint-banned). The entire row is the hit
// target; a trailing action button must stopPropagation itself
// (§5 rule). Renders <a> for href (native link semantics), a
// role=button div for onClick only (announced as a button only when
// it is one, §5), else a plain div. Keyboard-focusable only when
// interactive.

export interface ListRowProps {
  leading?: ReactNode;
  primary: ReactNode;
  secondary?: ReactNode;
  trailing?: ReactNode;
  /** Show the trailing chevron (defaults to true when interactive). */
  chevron?: boolean;
  href?: string;
  onClick?: () => void;
  className?: string;
}

const rowStyle = {
  minHeight: 'var(--row-h, var(--space-8))',
  paddingTop: 'var(--row-py, var(--space-2))',
  paddingBottom: 'var(--row-py, var(--space-2))',
} as const;

export const ListRow = forwardRef<HTMLElement, ListRowProps>(
  function ListRow(
    { leading, primary, secondary, trailing, chevron, href, onClick, className },
    ref,
  ) {
    const interactive = Boolean(href || onClick);
    const showChevron = chevron ?? interactive;

    const classes = cn(
      'flex items-center gap-3 border-b border-border-subtle px-4 text-left',
      interactive &&
        `cursor-pointer hover:bg-bg-hover ${focusRing}`,
      className,
    );

    const content = (
      <>
        {leading ? <span className="flex shrink-0 items-center">{leading}</span> : null}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base text-text-primary">{primary}</span>
          {secondary ? (
            <span className="truncate text-xs text-text-secondary">{secondary}</span>
          ) : null}
        </span>
        {trailing ? (
          <span className="flex shrink-0 items-center gap-2">{trailing}</span>
        ) : null}
        {showChevron ? (
          <ChevronRight
            aria-hidden="true"
            size={16}
            strokeWidth={1.75}
            className="h-4 w-4 shrink-0 text-text-tertiary"
          />
        ) : null}
      </>
    );

    if (href) {
      return (
        <a
          ref={ref as React.Ref<HTMLAnchorElement>}
          href={href}
          style={rowStyle}
          className={classes}
          onClick={onClick}
        >
          {content}
        </a>
      );
    }

    if (onClick) {
      function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick?.();
        }
      }
      return (
        <div
          ref={ref as React.Ref<HTMLDivElement>}
          role="button"
          tabIndex={0}
          style={rowStyle}
          className={classes}
          onClick={onClick}
          onKeyDown={handleKeyDown}
        >
          {content}
        </div>
      );
    }

    return (
      <div ref={ref as React.Ref<HTMLDivElement>} style={rowStyle} className={classes}>
        {content}
      </div>
    );
  },
);
