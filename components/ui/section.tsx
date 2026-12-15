import type { ReactNode } from 'react';
import { cn } from './cn';

// Section (05-components §5.6): heading (heading-section),
// description, actions, content. The flat alternative to nesting
// Cards (§4: never nest a card in a card — use Section + List Row).

export interface SectionProps {
  heading: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Section({
  heading,
  description,
  actions,
  children,
  className,
}: SectionProps) {
  return (
    <section className={cn('flex flex-col gap-4', className)}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-xl font-semibold text-text-primary">{heading}</h2>
          {description ? (
            <p className="text-sm text-text-secondary">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}
