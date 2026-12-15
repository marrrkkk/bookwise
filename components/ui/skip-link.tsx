import { focusRing } from './focus';

// Skip link (07 SC 2.4.1 / 06 §6.4 rule 3): first focusable element on
// every page, visually hidden until focus. Server-safe (no hooks) —
// the root layout renders it as the first child of <body>, before the
// providers (which render no DOM of their own), so Tab order starts here.
export function SkipLink() {
  return (
    <a
      href="#content"
      className={`sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-text-primary focus:shadow-md ${focusRing}`}
    >
      Skip to content
    </a>
  );
}
