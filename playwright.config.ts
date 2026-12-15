import { defineConfig } from '@playwright/test';

// Chromium only (devcontainer installs Chromium only). No env is
// required to load this config: hosted-login e2e legs are deferred
// (plan Ruling 5), so nothing here reads Supabase configuration.
// Two suites share this config: app e2e (tests/e2e against the dev
// server on :3000) and the Storybook harness (tests/storybook against
// the static build on :6007, served by tests/storybook/serve.mjs).
// testMatch pins collection to *.spec.ts so the vitest *.test.ts
// files under tests/ are never picked up here. A storybook-only run
// (path filter on the CLI) skips the app dev server it never calls.
const cliArgs = process.argv.slice(2).join(' ').replaceAll('\\', '/');
const storybookOnly =
  cliArgs.includes('tests/storybook') && !cliArgs.includes('tests/e2e');

const appServer = {
  command: 'npm run dev',
  url: 'http://127.0.0.1:3000',
  reuseExistingServer: !process.env.CI,
  timeout: 180_000,
};

const storybookServer = {
  command: 'node tests/storybook/serve.mjs',
  url: 'http://127.0.0.1:6007',
  reuseExistingServer: !process.env.CI,
  timeout: 30_000,
};

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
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
  webServer: storybookOnly
    ? [storybookServer]
    : [appServer, storybookServer],
});
