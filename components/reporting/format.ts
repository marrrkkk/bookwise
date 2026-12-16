// Reporting display helpers (07-reporting §1.3: percent computed from
// integers in the loaders, rounded once; these only render the bps
// integer the loader returned). Pure + client-safe.

/** Basis points -> one-decimal percent string ("4.2%"). */
export function formatBps(bps: number): string {
  return `${(bps / 100).toFixed(1)}%`;
}

/** Grouped count string ("1,204"). */
export function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}
