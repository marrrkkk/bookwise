// Tiny .env.local loader for scripts (migrate/seed run under plain node,
// outside Next's env handling). Importing this module loads `.env.local`
// at the repo root (relative to this file, not the CWD) for side effect.
//
// Rules: KEY=VALUE lines only; blanks and `#` comments skipped; one layer
// of surrounding single/double quotes stripped from values; a variable
// already set in the real environment always wins (loader fills unset
// keys only), and empty values are skipped (`.env.example` placeholders
// are empty, so a fresh copy must not shadow the script defaults).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function loadEnvLocal() {
  const envPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '.env.local',
  );
  if (!existsSync(envPath)) {
    return;
  }
  for (const rawLine of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const line = trimmed.startsWith('export ')
      ? trimmed.slice('export '.length).trimStart()
      : trimmed;
    const separator = line.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (!key || value === '' || process.env[key] !== undefined) {
      continue;
    }
    process.env[key] = value;
  }
}

loadEnvLocal();
