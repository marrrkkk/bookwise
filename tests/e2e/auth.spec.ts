// E2E legs that need no hosted Supabase (plan Ruling 5): public auth
// pages render, login/signup are axe-clean in both schemes, an
// unauthenticated /app visit redirects to /login?next=%2Fapp
// (auth-02/06 route legs), and an invalid invite token renders the
// unavailable state (DB-backed page, against the codespace/CI database
// after `npm run db:reset`).
//
// Deferred to the hosted-auth milestone: auth-02 full (signed-in
// workspace), auth-03 (readonly e2e leg, Phase 3) and the auth-06
// session legs — none of those can run without a hosted project, and
// none is silently dropped: they activate when hosted auth lands.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PUBLIC_PAGES = [
  { path: '/login', heading: 'Sign in' },
  { path: '/signup', heading: 'Create your account' },
  { path: '/forgot-password', heading: 'Reset your password' },
  { path: '/reset-password', heading: 'Choose a new password' },
  { path: '/verify-email', heading: 'Check your email' },
] as const;

async function expectAxeClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('public auth pages', () => {
  for (const { path, heading } of PUBLIC_PAGES) {
    test(`${path} renders its heading (200)`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: heading }),
      ).toBeVisible();
    });
  }

  test('unauthenticated /app redirects to /login?next=%2Fapp (auth-02/06 route leg)', async ({
    page,
  }) => {
    await page.goto('/app');
    await expect(page).toHaveURL(/\/login\?next=%2Fapp$/);
    await expect(
      page.getByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();
  });

  test('invalid invitation token renders "Invitation unavailable"', async ({
    page,
  }) => {
    const response = await page.goto('/invite/test-token');
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: 'Invitation unavailable' }),
    ).toBeVisible();
  });
});

test.describe('login + signup axe (light)', () => {
  test.use({ colorScheme: 'light' });

  test('login is axe-clean (light)', async ({ page }) => {
    await page.goto('/login');
    await expect(
      page.getByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();
    await expectAxeClean(page);
  });

  test('signup is axe-clean (light)', async ({ page }) => {
    await page.goto('/signup');
    await expect(
      page.getByRole('heading', { name: 'Create your account' }),
    ).toBeVisible();
    await expectAxeClean(page);
  });
});

test.describe('login + signup axe (dark)', () => {
  test.use({ colorScheme: 'dark' });

  // colorScheme flips prefers-color-scheme only; the app's dark tokens
  // key on [data-theme="dark"] (styles/tokens.css — the same attribute
  // the Storybook preview decorator sets), so set it per page.
  for (const { path, heading } of [
    { path: '/login', heading: 'Sign in' },
    { path: '/signup', heading: 'Create your account' },
  ] as const) {
    test(`${path} is axe-clean (dark)`, async ({ page }) => {
      await page.goto(path);
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
      });
      await expect(
        page.getByRole('heading', { name: heading }),
      ).toBeVisible();
      await expectAxeClean(page);
    });
  }
});
