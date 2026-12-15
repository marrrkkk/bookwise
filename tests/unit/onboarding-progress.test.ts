import { describe, expect, it } from 'vitest';
import {
  deriveOnboardingProgress,
  parseOnboardingCookie,
  type OnboardingFacts,
} from '../../lib/domain/onboarding/progress';

const EMPTY: OnboardingFacts = {
  hasTenant: false,
  businessName: null,
  hasLocationWithHours: false,
  serviceCount: 0,
  memberCount: 0,
  pendingInvitationCount: 0,
};

describe('deriveOnboardingProgress', () => {
  it('tenantless: step 1 current, rest todo, not complete/bookable', () => {
    const progress = deriveOnboardingProgress(EMPTY, {});
    expect(progress.steps.map((s) => s.state)).toEqual([
      'current',
      'todo',
      'todo',
      'todo',
      'todo',
    ]);
    expect(progress.currentStep).toBe(1);
    expect(progress.complete).toBe(false);
    expect(progress.bookable).toBe(false);
  });

  it('tenant + hours + service: bookable, steps 4-5 current/skipped', () => {
    const facts: OnboardingFacts = {
      ...EMPTY,
      hasTenant: true,
      businessName: 'Acme',
      hasLocationWithHours: true,
      serviceCount: 3,
      memberCount: 1,
    };
    const progress = deriveOnboardingProgress(facts, {});
    expect(progress.bookable).toBe(true);
    expect(progress.complete).toBe(false);
    expect(progress.steps[3]?.state).toBe('current');
    expect(progress.currentStep).toBe(4);
  });

  it('skipped steps 4-5 complete the rail (S2)', () => {
    const facts: OnboardingFacts = {
      ...EMPTY,
      hasTenant: true,
      hasLocationWithHours: true,
      serviceCount: 1,
      memberCount: 1,
    };
    const progress = deriveOnboardingProgress(facts, {
      step4: 'skipped',
      step5: 'skipped',
    });
    expect(progress.steps.map((s) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'skipped',
      'skipped',
    ]);
    expect(progress.complete).toBe(true);
    expect(progress.currentStep).toBeNull();
  });

  it('pending invitation satisfies step 4; person payment satisfies step 5', () => {
    const facts: OnboardingFacts = {
      ...EMPTY,
      hasTenant: true,
      hasLocationWithHours: true,
      serviceCount: 2,
      memberCount: 1,
      pendingInvitationCount: 1,
    };
    const progress = deriveOnboardingProgress(facts, { step5: 'person' });
    expect(progress.steps[3]?.state).toBe('done');
    expect(progress.steps[4]?.state).toBe('done');
    expect(progress.complete).toBe(true);
  });

  it('extra member satisfies step 4; later counts as skipped step 5', () => {
    const facts: OnboardingFacts = {
      ...EMPTY,
      hasTenant: true,
      hasLocationWithHours: true,
      serviceCount: 1,
      memberCount: 2,
    };
    const progress = deriveOnboardingProgress(facts, { step5: 'later' });
    expect(progress.complete).toBe(true);
    expect(progress.steps[4]?.state).toBe('skipped');
  });

  it('cookie cannot fake bookable: skipped 4 weight with no service stays incomplete', () => {
    const progress = deriveOnboardingProgress(EMPTY, {
      step4: 'skipped',
      step5: 'person',
    });
    expect(progress.bookable).toBe(false);
    expect(progress.complete).toBe(false);
  });
});

describe('parseOnboardingCookie', () => {
  it('parses valid state', () => {
    expect(
      parseOnboardingCookie('{"step4":"skipped","step5":"later"}'),
    ).toEqual({
      step4: 'skipped',
      step5: 'later',
    });
  });

  it('tolerates garbage and wrong shapes', () => {
    expect(parseOnboardingCookie('not json')).toEqual({});
    expect(parseOnboardingCookie('[1,2]')).toEqual({});
    expect(parseOnboardingCookie('{"step4":"done","step5":"gold"}')).toEqual(
      {},
    );
    expect(parseOnboardingCookie(null)).toEqual({});
    expect(parseOnboardingCookie(undefined)).toEqual({});
  });
});
