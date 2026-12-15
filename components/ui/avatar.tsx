import type { HTMLAttributes } from 'react';
import { cn } from './cn';

// Avatar (05-components §1 row 3.1): custom initials fallback (no
// Radix Avatar dependency — initials are simpler and always
// available), data-n background (bg-data-1..8 utilities from the
// @theme inline data colours in tokens.css), sizes 24/32/40/56, and
// an optional status dot. The data colour defaults deterministically
// from the name so a person keeps their colour everywhere. Rendered
// as role="img" with aria-label = name (initials are aria-hidden).
export type AvatarColor =
  | 'data-1'
  | 'data-2'
  | 'data-3'
  | 'data-4'
  | 'data-5'
  | 'data-6'
  | 'data-7'
  | 'data-8';

export type AvatarStatus = 'success' | 'warning' | 'danger' | 'neutral';

export interface AvatarProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'color'
> {
  name: string;
  color?: AvatarColor;
  size?: 24 | 32 | 40 | 56;
  status?: AvatarStatus;
}

const colorClasses: Record<AvatarColor, string> = {
  'data-1': 'bg-data-1',
  'data-2': 'bg-data-2',
  'data-3': 'bg-data-3',
  'data-4': 'bg-data-4',
  'data-5': 'bg-data-5',
  'data-6': 'bg-data-6',
  'data-7': 'bg-data-7',
  'data-8': 'bg-data-8',
};

const sizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  24: 'h-6 w-6 text-2xs',
  32: 'h-8 w-8 text-xs',
  40: 'h-10 w-10 text-sm',
  56: 'h-14 w-14 text-base',
};

const dotSizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  24: 'h-2 w-2',
  32: 'h-2.5 w-2.5',
  40: 'h-2.5 w-2.5',
  56: 'h-3 w-3',
};

const statusDotClasses: Record<AvatarStatus, string> = {
  success: 'bg-success-solid',
  warning: 'bg-warning-solid',
  danger: 'bg-danger-solid',
  neutral: 'bg-text-tertiary',
};

const allColors: AvatarColor[] = [
  'data-1',
  'data-2',
  'data-3',
  'data-4',
  'data-5',
  'data-6',
  'data-7',
  'data-8',
];

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  if (parts.length === 1) {
    return (parts[0] as string).charAt(0).toUpperCase();
  }
  return `${(parts[0] as string).charAt(0)}${(parts[parts.length - 1] as string).charAt(0)}`.toUpperCase();
}

function colorForName(name: string): AvatarColor {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return allColors[hash % allColors.length] as AvatarColor;
}

export function Avatar({
  name,
  color,
  size = 32,
  status,
  className,
  ...props
}: AvatarProps) {
  const resolvedColor = color ?? colorForName(name);
  return (
    <span
      role="img"
      aria-label={name}
      className={cn('relative inline-flex shrink-0', className)}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center rounded-full font-semibold select-none',
          sizeClasses[size],
          colorClasses[resolvedColor],
          'text-text-on-accent',
        )}
      >
        {initialsFor(name)}
      </span>
      {status ? (
        <span
          aria-hidden="true"
          className={cn(
            'absolute right-0 bottom-0 rounded-full ring-2 ring-bg-surface',
            dotSizeClasses[size],
            statusDotClasses[status],
          )}
        />
      ) : null}
    </span>
  );
}
