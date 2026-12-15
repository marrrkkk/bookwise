// Onboarding progress derivation (07-workflows/05 §1.1, screen spec
// S13): step states derive from REAL facts (tenant present, ≥1
// location with hours, ≥1 service, invited-or-joined extra member)
// plus the client's bw-onboarding cookie for the two skippable
// steps. The cookie is UX persistence only (rail dismissal), never a
// security boundary — completion also re-derives from rows on every
// load, so a tampered cookie cannot fake a bookable business.
// Framework-free for unit tests: the step-state union below mirrors
// components/ui/onboarding-checklist.tsx structurally (domain may
// not import components, even type-only, per the lint layering).

export type OnboardingStepState = 'todo' | 'current' | 'done' | 'skipped';

export interface OnboardingFacts {
  /** A tenant row exists with business fields set (step 1 done). */
  hasTenant: boolean;
  /** Business display name for the rail summary, when known. */
  businessName: string | null;
  /** At least one location carries non-empty opening hours. */
  hasLocationWithHours: boolean;
  /** Count of live services. */
  serviceCount: number;
  /** Active members including the owner (step 4 done when > 1). */
  memberCount: number;
  /** Pending (unaccepted, unexpired) invitations — step 4 done when > 0. */
  pendingInvitationCount: number;
}

export type PaymentChoice = 'person' | 'card' | 'later' | 'skipped';

export interface OnboardingCookieState {
  step4?: 'skipped';
  step5?: PaymentChoice;
}

export const ONBOARDING_COOKIE = 'bw-onboarding';

const PAYMENT_CHOICES: readonly string[] = [
  'person',
  'card',
  'later',
  'skipped',
];

// Tolerant parser: any malformed JSON / wrong shape yields {} (the
// rail simply re-derives from facts) — never throws.
export function parseOnboardingCookie(
  value: string | null | undefined,
): OnboardingCookieState {
  if (!value) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const record = parsed as Record<string, unknown>;
  const state: OnboardingCookieState = {};
  if (record.step4 === 'skipped') {
    state.step4 = 'skipped';
  }
  if (
    typeof record.step5 === 'string' &&
    PAYMENT_CHOICES.includes(record.step5)
  ) {
    state.step5 = record.step5 as PaymentChoice;
  }
  return state;
}

export interface DerivedOnboardingStep {
  id: string;
  step: number;
  label: string;
  /** S13 consequence line, verbatim. */
  description: string;
  state: OnboardingStepState;
  href: string;
}

export interface DerivedOnboardingProgress {
  steps: DerivedOnboardingStep[];
  /** First unresolved step (1-based), or null when complete. */
  currentStep: number | null;
  /** Steps 1–3 done and 4–5 done-or-skipped: the /app redirect gate. */
  complete: boolean;
  /** Bookable: tenant + hours + ≥1 service (steps 4–5 never block). */
  bookable: boolean;
}

const STEP_COPY: Array<{ label: string; description: string }> = [
  {
    label: 'Your business',
    description: 'This is the name on your booking page.',
  },
  {
    label: 'Where you work',
    description: 'Your hours here decide when you can be booked.',
  },
  {
    label: 'What you offer',
    description: "You'll be bookable as soon as one service is published.",
  },
  {
    label: 'Who works',
    description:
      "You can add colleagues later; it isn't needed to take a booking.",
  },
  {
    label: 'Get paid',
    description: 'Optional. You can take deposits later in Settings.',
  },
];

export function deriveOnboardingProgress(
  facts: OnboardingFacts,
  cookie: OnboardingCookieState,
): DerivedOnboardingProgress {
  const done: boolean[] = [
    facts.hasTenant,
    facts.hasLocationWithHours,
    facts.serviceCount > 0,
    facts.memberCount > 1 || facts.pendingInvitationCount > 0,
    cookie.step5 === 'person' || cookie.step5 === 'card',
  ];
  const skipped: boolean[] = [
    false,
    false,
    false,
    cookie.step4 === 'skipped',
    cookie.step5 === 'skipped' || cookie.step5 === 'later',
  ];

  let currentAssigned = false;
  const steps: DerivedOnboardingStep[] = STEP_COPY.map((copy, index) => {
    let state: OnboardingStepState;
    if (done[index]) {
      state = 'done';
    } else if (skipped[index]) {
      state = 'skipped';
    } else if (!currentAssigned) {
      state = 'current';
      currentAssigned = true;
    } else {
      state = 'todo';
    }
    return {
      id: `step-${index + 1}`,
      step: index + 1,
      label: copy.label,
      description: copy.description,
      state,
      href: `/app/onboarding?step=${index + 1}`,
    };
  });

  const current = steps.find((step) => step.state === 'current');
  const complete =
    done[0] === true &&
    done[1] === true &&
    done[2] === true &&
    (done[3] === true || skipped[3] === true) &&
    (done[4] === true || skipped[4] === true);
  const bookable = done[0] === true && done[1] === true && done[2] === true;

  return {
    steps,
    currentStep: complete ? null : (current?.step ?? 1),
    complete,
    bookable,
  };
}
