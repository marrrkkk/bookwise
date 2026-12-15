import { forwardRef } from 'react';
import { Button, type ButtonProps } from './button';
import { cn } from './cn';

// Icon Button (05-components §1 row 1.2): the Button variants at the
// §2 fixed heights, square via the spacing scale (sm w-7, md w-8,
// lg w-10, touch w-11 match the Button size heights). `aria-label`
// is REQUIRED at the type level (the icon alone is never the
// accessible name, §2 rules) — the lint backstop covers raw buttons.
// The caller sizes the icon (16px for sm, 20px otherwise, §2 sizes).
export type IconButtonProps = Omit<ButtonProps, 'icon' | 'aria-label'> & {
  'aria-label': string;
};

const squareSizeClasses: Record<string, string> = {
  sm: 'h-7 w-7 px-0',
  md: 'h-8 w-8 px-0',
  lg: 'h-10 w-10 px-0',
  touch: 'h-11 w-11 px-0',
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ variant, size = 'md', className, ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      className={cn(squareSizeClasses[size ?? 'md'], className)}
      {...props}
    />
  ),
);
