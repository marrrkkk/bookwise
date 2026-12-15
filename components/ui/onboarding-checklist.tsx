import { Check, Circle, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Onboarding Checklist (05-components §12.1): persistent setup rail
// with per-step consequence lines. States: todo / current / done /
// skipped (steps 4–5 skippable with stated consequences — the
// consequence copy is the step's `description`). Dismissible via
// onDismiss; the rail returns on every /app visit until setup is
// complete (route-level concern, plan Phase 3). Data as props —
// completion is derived by the caller from real rows.

export type OnboardingStepState = 'todo' | 'current' | 'done' | 'skipped';

export interface OnboardingStep {
  id: string;
  label: ReactNode;
  /** Consequence line (what this step unlocks / what skipping means). */
  description?: ReactNode;
  state: OnboardingStepState;
  href?: string;
}

export interface OnboardingChecklistProps {
  steps: readonly OnboardingStep[];
  onDismiss?: () => void;
  className?: string;
}

const stateLabel: Record<OnboardingStepState, string> = {
  todo: 'Not started',
  current: 'Current step',
  done: 'Done',
  skipped: 'Skipped',
};

function StepMarker({ state }: { state: OnboardingStepState }) {
  if (state === 'done') {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-success-solid text-text-on-accent"
      >
        <Check size={14} strokeWidth={1.75} className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (state === 'current') {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-accent-solid bg-bg-surface"
      >
        <span className="h-2.5 w-2.5 rounded-full bg-accent-solid" />
      </span>
    );
  }
  if (state === 'skipped') {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-default bg-bg-subtle text-text-tertiary"
      >
        <Circle size={10} strokeWidth={1.75} className="h-2.5 w-2.5" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-default bg-bg-surface"
    />
  );
}

export function OnboardingChecklist({
  steps,
  onDismiss,
  className,
}: OnboardingChecklistProps) {
  const doneCount = steps.filter((s) => s.state === 'done').length;

  return (
    <nav
      aria-label="Setup progress"
      className={cn(
        'flex w-full flex-col gap-3 rounded-lg border border-border-subtle bg-bg-surface p-4',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-sm font-semibold text-text-primary">
            Finish setting up
          </h2>
          <p className="text-xs text-text-secondary">
            {doneCount} of {steps.length} done
          </p>
        </div>
        {onDismiss ? (
          <button
            type="button"
            aria-label="Dismiss setup checklist"
            onClick={onDismiss}
            className={cn(
              '-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary',
              focusRing,
            )}
          >
            <X
              aria-hidden="true"
              size={16}
              strokeWidth={1.75}
              className="h-4 w-4"
            />
          </button>
        ) : null}
      </div>

      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const inner = (
            <>
              <StepMarker state={step.state} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={cn(
                    'text-sm',
                    step.state === 'current'
                      ? 'font-medium text-text-primary'
                      : step.state === 'todo'
                        ? 'text-text-secondary'
                        : 'text-text-primary',
                  )}
                >
                  {step.label}
                </span>
                {step.description ? (
                  <span className="text-xs text-text-secondary">
                    {step.description}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-xs text-text-secondary">
                {stateLabel[step.state]}
              </span>
            </>
          );
          const classes = cn(
            'flex items-start gap-3 rounded-md px-2 py-2',
            step.href && `hover:bg-bg-hover ${focusRing}`,
            step.state === 'current' && 'bg-accent-subtle',
          );
          return (
            <li key={step.id}>
              {step.href ? (
                <a
                  href={step.href}
                  aria-current={step.state === 'current' ? 'step' : undefined}
                  className={classes}
                >
                  {inner}
                </a>
              ) : (
                <div
                  aria-current={step.state === 'current' ? 'step' : undefined}
                  className={classes}
                >
                  {inner}
                </div>
              )}
              <span className="sr-only">Step {index + 1}: </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
