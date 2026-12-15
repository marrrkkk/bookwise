// Shared focus ring (06-interaction-and-motion.md §6.4 rule 1 / 04 §7
// rule 4): 2px border-focus outline, 2px offset, :focus-visible only.
// Single source for primitives; exact string already used inline by
// Button/Alert, adopted by D3 primitives as they land.
export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus';
