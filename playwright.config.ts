import { defineConfig } from '@playwright/test';

// Chromium only (devcontainer installs Chromium only). No env is
// required to load this config: hosted-login e2e legs are deferred
// (plan Ruling 5), so nothing here reads Supabase configuration.
export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
  use: {
    baseURL: 'http://127.0.0.1:3000',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
