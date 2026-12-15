// Phase 4 catalogue e2e legs that need no hosted Supabase (same
// deferral contract as tests/e2e/workspace.spec.ts): every
// catalogue route redirects an unauthenticated visitor to
// /login?next=<path>, and the redirected login page renders.
// AUTHENTICATED legs (grouped list render, drag/keyboard reorder,
// editor save + consequence preview, readonly absence of primary
// actions) are hosted-deferred — they activate with the
// hosted-auth milestone and are proven meanwhile by the nav-table
// unit matrix, the format unit tests, and handler integration
// tests on the C-A side.
import { expect, test } from '@playwright/test';

const PROTECTED_PATHS = [
  '/app/services',
  '/app/services/new',
  '/app/services/categories',
  '/app/services/addons',
  '/app/services/00000000-0000-0000-0000-000000000000',
  '/app/settings/booking',
] as const;

test.describe('unauthenticated catalogue redirects', () => {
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
