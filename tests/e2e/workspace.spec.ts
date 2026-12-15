// Phase 3 workspace-shell e2e legs that need no hosted Supabase
// (same deferral contract as tests/e2e/auth.spec.ts): every
// protected workspace route redirects an unauthenticated visitor
// to /login?next=<path>, and the redirected login page renders.
// AUTHENTICATED legs (role-filtered nav, readonly notice, nav
// guard 403-as-staff) are hosted-deferred — they activate with
// the hosted-auth milestone and are proven meanwhile by the
// nav-table unit matrix + handler integration guards.
import { expect, test } from '@playwright/test';

const PROTECTED_PATHS = [
  '/app',
  '/app/onboarding',
  '/app/team',
  '/app/settings/business',
  '/app/settings/locations',
  '/app/settings/account',
  '/app/settings/team/roles',
] as const;

test.describe('unauthenticated workspace redirects', () => {
  for (const path of PROTECTED_PATHS) {
    test(`${path} redirects to login with next preserved`, async ({ page }) => {
      await page.goto(path);
      const expectedNext = encodeURIComponent(path);
      await expect(page).toHaveURL(
        new RegExp(`/login\\?next=${expectedNext}$`),
      );
      await expect(
        page.getByRole('heading', { name: 'Sign in' }),
      ).toBeVisible();
    });
  }
});
