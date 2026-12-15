'use client';

import { useCallback, useEffect, useRef } from 'react';

// Live regions (07 SC 4.1.3 / 06 §4.2 rule 6 / 10-frontend-architecture
// §9): ONE polite <LiveRegion> per layout driven by useLiveRegion(); an
// assertive region exists only for errors that block — reserve it, never
// for routine status. Single-mount contract: at most one polite and one
// assertive region per page (the hook targets regions by id, so duplicate
// mounts would be ambiguous — first match wins). Shells mount these once
// in the layout; components only call the hook, from anywhere in the tree.
export type LiveRegionPriority = 'polite' | 'assertive';
export type Announce = (
  message: string,
  priority?: LiveRegionPriority,
) => void;

const POLITE_ID = 'bw-live-region';
const ASSERTIVE_ID = 'bw-live-region-assertive';
// Delay between clear and set so screen readers re-announce an identical
// message; a same-frame text swap is often coalesced and never spoken.
const ANNOUNCE_SWAP_MS = 50;

export function LiveRegion({ assertive = false }: { assertive?: boolean }) {
  return (
    <div
      id={assertive ? ASSERTIVE_ID : POLITE_ID}
      role={assertive ? 'alert' : 'status'}
      aria-live={assertive ? 'assertive' : 'polite'}
      aria-atomic="true"
      className="sr-only"
    />
  );
}

export function useLiveRegion(): Announce {
  const timers = useRef<
    Partial<Record<LiveRegionPriority, ReturnType<typeof setTimeout>>>
  >({});

  useEffect(
    () => () => {
      Object.values(timers.current).forEach((timer) => clearTimeout(timer));
    },
    [],
  );

  return useCallback<Announce>((message, priority = 'polite') => {
    if (typeof document === 'undefined') {
      return;
    }
    const region = document.getElementById(
      priority === 'assertive' ? ASSERTIVE_ID : POLITE_ID,
    );
    if (!region) {
      return;
    }
    const pending = timers.current[priority];
    if (pending) {
      clearTimeout(pending);
    }
    region.textContent = '';
    timers.current[priority] = setTimeout(() => {
      region.textContent = message;
    }, ANNOUNCE_SWAP_MS);
  }, []);
}
