import { expect, test } from '@playwright/test';
import {
  gotoStory,
  readStoryEntries,
  representativeStory,
  sanitizeStoryId,
} from './stories';

// found-15 visual leg: one committed baseline per story (light,
// default density, 1280px wide) plus dark baselines for the
// representative Button/Input/Card/Avatar/Badge stories. Baselines
// live in visual.spec.ts-snapshots/ and are generated on the first
// run (codespace) — toHaveScreenshot creates them when absent.
// Tolerance: maxDiffPixels 3000 at threshold 0.2 absorbs codespace→CI
// font-raster variance (measured 655–729px on sidebar text frames
// 15 Dec 2026; 1285–2435px after the Sales nav row landed, 16 Dec CI)
// without hiding layout shifts (a nav-row change is ~8000px; plan
// Review Focus). animations:'disabled' plus reduced-motion emulation freeze
// the skeleton shimmer / spinner so animated stories baseline stably;
// fullPage captures below-the-fold variants at the 1280px width.
test.setTimeout(90_000);
test.use({ viewport: { width: 1280, height: 900 } });

const SCREENSHOT_OPTIONS = {
  animations: 'disabled',
  maxDiffPixels: 3000,
  threshold: 0.2,
  fullPage: true,
} as const;

const index = readStoryEntries();

if (index.error !== null) {
  test('storybook index present (found-15 visual)', () => {
    throw new Error(index.error);
  });
} else {
  const entries = index.entries;
  for (const entry of entries) {
    test(`visual light ${entry.id}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await gotoStory(page, entry, { theme: 'light', density: 'default' });
      await expect(page).toHaveScreenshot(
        `${sanitizeStoryId(entry.id)}.png`,
        SCREENSHOT_OPTIONS,
      );
    });
  }
  for (const title of [
    'UI/Button',
    'UI/Input',
    'UI/Card',
    'UI/Avatar',
    'UI/Badge',
  ]) {
    const entry = representativeStory(entries, title);
    if (!entry) {
      continue;
    }
    test(`visual dark ${entry.id}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await gotoStory(page, entry, { theme: 'dark', density: 'default' });
      await expect(page).toHaveScreenshot(
        `${sanitizeStoryId(entry.id)}-dark.png`,
        SCREENSHOT_OPTIONS,
      );
    });
  }
}
