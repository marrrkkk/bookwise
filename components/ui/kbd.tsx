import type { HTMLAttributes } from 'react';
import { cn } from './cn';

// Kbd (05-components §1 row 3.10): inline key hint. Mono font,
// subtle fill, default border, radius-xs (04 §6). Decorative text —
// callers keep the real action labelled in prose (a kbd is never
// the sole carrier of an instruction).

export interface KbdProps extends HTMLAttributes<HTMLElement> {}

export function Kbd({ className, children, ...props }: KbdProps) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center rounded-xs border border-border-default bg-bg-subtle px-1.5 py-0.5 font-mono text-xs text-text-secondary',
        className,
      )}
      {...props}
    >
      {children}
    </kbd>
  );
}
