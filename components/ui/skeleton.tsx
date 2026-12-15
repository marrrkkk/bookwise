import type { HTMLAttributes } from 'react';
import type { AvatarProps } from './avatar';
import { Card, CardBody } from './card';
import { cn } from './cn';

// Skeleton (05-components §1 row 3.8 / §10): loading shapes matching
// the final content's shape/size, shimmering via the animate-skeleton
// token (opacity 0.55 <-> 1, 1.4s; reduced-motion kills it in
// tokens.css). Every shape is aria-hidden — the PARENT owns the
// announcement (wrap in role="status" with sr-only "Loading" text),
// which keeps one live region per loading surface.
export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {}

export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      className={cn('animate-skeleton rounded-sm bg-bg-skeleton', className)}
      {...props}
      aria-hidden="true"
    />
  );
}

export interface SkeletonTextProps extends HTMLAttributes<HTMLDivElement> {
  lines?: number;
}

export function SkeletonText({
  lines = 3,
  className,
  ...props
}: SkeletonTextProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('flex w-full flex-col gap-2', className)}
      {...props}
    >
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton
          key={index}
          className={cn('h-4', index === lines - 1 && lines > 1 && 'w-2/3')}
        />
      ))}
    </div>
  );
}

export interface SkeletonAvatarProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'color'
> {
  size?: AvatarProps['size'];
}

const avatarSizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  24: 'h-6 w-6',
  32: 'h-8 w-8',
  40: 'h-10 w-10',
  56: 'h-14 w-14',
};

export function SkeletonAvatar({
  size = 32,
  className,
  ...props
}: SkeletonAvatarProps) {
  return (
    <Skeleton
      className={cn(
        'shrink-0 rounded-full',
        avatarSizeClasses[size],
        className,
      )}
      {...props}
    />
  );
}

export interface SkeletonRowProps extends HTMLAttributes<HTMLDivElement> {}

export function SkeletonRow({ className, ...props }: SkeletonRowProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('flex items-center gap-3', className)}
      {...props}
    >
      <SkeletonAvatar size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-3.5 w-1/3" />
      </div>
      <Skeleton className="h-4 w-12 shrink-0" />
    </div>
  );
}

export interface SkeletonCardProps extends HTMLAttributes<HTMLDivElement> {}

export function SkeletonCard({ className, ...props }: SkeletonCardProps) {
  return (
    <Card aria-hidden="true" className={className} {...props}>
      <CardBody>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-5 w-1/3" />
          <SkeletonText lines={3} />
        </div>
      </CardBody>
    </Card>
  );
}

export interface SkeletonTableProps extends HTMLAttributes<HTMLDivElement> {
  rows?: number;
  cols?: 2 | 3 | 4 | 5;
}

const tableColsClasses: Record<
  NonNullable<SkeletonTableProps['cols']>,
  string
> = {
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

export function SkeletonTable({
  rows = 5,
  cols = 4,
  className,
  ...props
}: SkeletonTableProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('flex flex-col', className)}
      {...props}
    >
      <div
        className={cn(
          'grid gap-4 border-b border-border-subtle pb-2',
          tableColsClasses[cols],
        )}
      >
        {Array.from({ length: cols }, (_, index) => (
          <Skeleton key={index} className="h-3.5" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, rowIndex) => (
        <div
          key={rowIndex}
          className={cn(
            'grid items-center gap-4 border-b border-border-subtle py-2',
            tableColsClasses[cols],
          )}
        >
          {Array.from({ length: cols }, (_, index) => (
            <Skeleton key={index} className="h-4" />
          ))}
        </div>
      ))}
    </div>
  );
}
