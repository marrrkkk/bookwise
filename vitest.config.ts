import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': root,
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Suites share one database; cleanups disable the ensure-owner
    // trigger globally (ALTER TABLE … DISABLE TRIGGER), which races
    // parallel suites (observed CI flake, Dec 2026). Sequential files.
    fileParallelism: false,
  },
});
