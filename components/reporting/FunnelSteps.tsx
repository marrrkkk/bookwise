import type { ReactNode } from 'react';
import { formatCount } from './format';

export interface FunnelStepView {
  label: string;
  count: number;
  /** Percent of the previous step (e.g. 50.8), null on the first step. */
  conversionFromPrevPct: number | null;
}

export interface FunnelStepsProps {
  steps: FunnelStepView[];
  interpretation?: ReactNode;
}

// Ordered funnel bars (07-reporting §3.4): counts and conversion are
// text next to every bar, never colour-only. The interpretation line
// is computed server-side from the same counts (loader-owned) and
// passed in here to render verbatim.
export function FunnelSteps({ steps, interpretation }: FunnelStepsProps) {
  const max = steps.reduce(
    (highest, step) => Math.max(highest, step.count),
    0,
  );

  if (steps.length === 0) {
    return (
      <p className="text-sm text-text-secondary">No data in this period.</p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-3">
        {steps.map((step) => {
          const pct = max > 0 ? Math.round((step.count / max) * 100) : 0;
          return (
            <li key={step.label} className="flex flex-col gap-1">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-text-primary">
                  {step.label}
                </span>
                <span className="font-numeric text-sm text-text-primary">
                  {formatCount(step.count)}
                  {step.conversionFromPrevPct !== null ? (
                    <span className="text-text-secondary">
                      {' '}
                      · {step.conversionFromPrevPct.toFixed(1)}% of previous
                    </span>
                  ) : null}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="block h-3 w-full rounded-sm bg-bg-subtle"
              >
                <span
                  className="block h-full rounded-sm bg-accent-solid"
                  style={{ width: `${pct}%` }}
                />
              </span>
            </li>
          );
        })}
      </ol>
      {interpretation ? (
        <p className="pt-1 text-sm text-text-secondary">{interpretation}</p>
      ) : null}
    </div>
  );
}
