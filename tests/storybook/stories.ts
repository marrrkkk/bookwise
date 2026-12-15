import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

// Shared loader for the Storybook harness specs (found-14/15). The
// specs drive the static build (storybook-static/, from
// `npx storybook build`) served on :6007 by serve.mjs through the
// playwright.config.ts webServer array. Theme/density go through
// Storybook's `globals` URL param — keys and values must match
// .storybook/preview.ts globalTypes (theme: light|dark; density:
// compact|default|touch|comfortable) — and gotoStory waits until the
// preview decorator has stamped both data attributes, so a dark-scheme
// check can never silently run light.
export const STORYBOOK_BASE_URL = 'http://127.0.0.1:6007';

// Playwright runs from the repo root in codespace and CI. Deliberately
// cwd-based (no import.meta): Playwright loads this helper through its
// CJS transform, where import.meta is a syntax error at runtime.
const STORYBOOK_INDEX_PATH = path.join(
  process.cwd(),
  'storybook-static',
  'index.json',
);

export interface StoryEntry {
  id: string;
  title: string;
  name: string;
  type?: string;
}

export type StoryIndexResult =
  | { entries: StoryEntry[]; error: null }
  | { entries: []; error: string };

export function readStoryEntries(): StoryIndexResult {
  if (!existsSync(STORYBOOK_INDEX_PATH)) {
    return {
      entries: [],
      error:
        'storybook-static/index.json not found — build Storybook first (`npx storybook build`) so the harness can enumerate stories.',
    };
  }
  const raw = JSON.parse(readFileSync(STORYBOOK_INDEX_PATH, 'utf8')) as {
    entries?: Record<string, StoryEntry>;
    stories?: Record<string, StoryEntry>;
  };
  const stories = Object.values(raw.entries ?? raw.stories ?? {})
    .filter((entry) => entry.type === 'story')
    .sort((a, b) => a.id.localeCompare(b.id));
  if (stories.length === 0) {
    return {
      entries: [],
      error: 'storybook-static/index.json contains no story entries.',
    };
  }
  return { entries: stories, error: null };
}

export function storyUrl(id: string, theme: string, density: string): string {
  // Storybook 11 separates multiple globals with ';' (a comma becomes
  // part of the first global's value and silently falls back to the
  // toolbar default — dark checks then time out or run light).
  return `${STORYBOOK_BASE_URL}/iframe.html?id=${id}&viewMode=story&globals=theme:${theme};density:${density}`;
}

export async function gotoStory(
  page: Page,
  entry: StoryEntry,
  globals: { theme: string; density: string },
): Promise<void> {
  await page.goto(storyUrl(entry.id, globals.theme, globals.density));
  await page.waitForSelector('#storybook-root > *', { timeout: 15_000 });
  await page.waitForFunction(
    (expected) =>
      document.documentElement.dataset.theme === expected.theme &&
      document.documentElement.dataset.density === expected.density,
    globals,
    { timeout: 10_000 },
  );
}

// First story for a title, preferring the variant-matrix / default
// story so representative subsets (dark visuals, density axe, edge
// viewports) screenshot the component's full state range, not an
// alphabetically-first edge case.
export function representativeStory(
  entries: StoryEntry[],
  title: string,
): StoryEntry | undefined {
  const matches = entries.filter((entry) => entry.title === title);
  return (
    matches.find((entry) => entry.name === 'Matrix') ??
    matches.find((entry) => entry.name === 'Default') ??
    matches[0]
  );
}

export function sanitizeStoryId(id: string): string {
  return id.replace(/[^a-zA-Z0-9-_]+/g, '-');
}

// Horizontal overflow in px measured on #storybook-root ONLY
// (scrollWidth vs clientWidth of the root; > 0 means content wider
// than its container at this viewport). Document/body are excluded
// on purpose: Storybook's own preview chrome adds padding around
// the root (16px per side in the iframe), so document-level
// scrollWidth reported a constant +32px "overflow" for stories
// whose content fits exactly — chrome, not component overflow.
// Reading scrollWidth forces layout, so callers need no settle sleep.
export async function maxHorizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.querySelector('#storybook-root');
    if (!root) {
      return 0;
    }
    return root.scrollWidth - root.clientWidth;
  });
}
