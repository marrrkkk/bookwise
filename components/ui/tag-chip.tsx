import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Tag / Chip (05-components §1 row 3.4): removable and/or selectable.
// The selectable label is a DIRECT button child ({children}), so the
// accessible name comes from content and the found-10 lint sees text.
// Removable adds an X button whose accessible name needs the chip
// text — pass a string child or `removeLabel`. Selectable renders
// the label as a toggle button (aria-pressed); when both are set
// the chip is a styled span holding two sibling buttons (no nested
// interactives). Radius-xs per 04 §6 (badges, chips).

export interface TagChipProps {
  children: ReactNode;
  /** Selectable: the label is a toggle button. */
  selected?: boolean;
  onSelect?: () => void;
  /** Removable: shows the X button. */
  onRemove?: () => void;
  /** Accessible name stem for the remove button (defaults to string children). */
  removeLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function TagChip({
  children,
  selected,
  onSelect,
  onRemove,
  removeLabel,
  disabled,
  className,
}: TagChipProps) {
  const selectable = onSelect !== undefined;
  const labelText =
    removeLabel ?? (typeof children === 'string' ? children : 'item');

  const chipClasses = cn(
    'inline-flex items-center gap-1 rounded-xs border px-2 py-0.5 text-xs font-medium',
    selected
      ? 'border-border-selected bg-bg-selected text-text-primary'
      : 'border-border-subtle bg-bg-subtle text-text-secondary',
    disabled && 'cursor-not-allowed text-text-disabled',
    className,
  );

  const removeButton = onRemove ? (
    <button
      type="button"
      aria-label={`Remove ${labelText}`}
      disabled={disabled}
      onClick={onRemove}
      className={cn(
        '-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-xs text-text-secondary hover:text-text-primary disabled:cursor-not-allowed',
        focusRing,
      )}
    >
      <X aria-hidden="true" size={12} strokeWidth={1.75} className="h-3 w-3" />
    </button>
  ) : null;

  if (selectable) {
    return (
      <span className={cn(chipClasses, 'pr-1')}>
        <button
          type="button"
          aria-pressed={selected}
          disabled={disabled}
          onClick={onSelect}
          className={cn(
            'inline-flex min-w-0 items-center rounded-xs disabled:cursor-not-allowed',
            !disabled && `cursor-pointer hover:text-text-primary ${focusRing}`,
          )}
        >
          {children}
        </button>
        {removeButton}
      </span>
    );
  }

  return (
    <span className={chipClasses} aria-disabled={disabled || undefined}>
      <span className="min-w-0">{children}</span>
      {removeButton}
    </span>
  );
}
